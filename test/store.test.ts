import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { test } from 'node:test';
import type { RunEvent, Transition } from '../src/contract.ts';
import { transition } from '../src/core/machine.ts';
import { openStore } from '../src/store/store.ts';
import { cleanup, human, makeConfig, system, tempDir } from './helpers.ts';

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-01-01T00:00:01.000Z';
const config = makeConfig('/repo');
const start: RunEvent = { type: 'start', actor: system, baseSha: 'b', branch: 'factory/x', worktreePath: '/w' };
const memory = (t: import('node:test').TestContext) => { const store = openStore(':memory:'); cleanup(t, () => store.close()); return store; };

test('a new run', (t) => {
  const store = memory(t);
  const run = store.createRun({ title: 'T', description: 'D' }, T0);
  assert.match(run.id, /^[A-Za-z0-9_-]+$/); // used in a folder and a branch name
  assert.deepEqual(run, {
    id: run.id, title: 'T', description: 'D', state: 'QUEUED', attempt: 0, triesUsed: 0, baseSha: null, branch: null, worktreePath: null, headSha: null,
    checkedSha: null, reviewedSha: null, approvedSha: null, feedback: null, reason: null, createdAt: T0, updatedAt: T0,
  });
  assert.deepEqual(store.getRun(run.id), run);
  assert.deepEqual(store.events(run.id), []);
  assert.equal(store.getRun('nope'), null);
  assert.deepEqual(store.events('nope'), []);
});

test('runs are listed newest first, also within one millisecond', (t) => {
  const store = memory(t);
  const ids = Array.from({ length: 30 }, (_, i) => store.createRun({ title: `${i}`, description: '' }, i < 20 ? T0 : T1).id);
  assert.equal(new Set(ids).size, 30);
  assert.deepEqual(store.listRuns().map((r) => r.id), ids.toReversed());
});

test('text comes back unchanged', (t) => {
  const store = memory(t);
  for (const text of ["'; DROP TABLE runs; --", 'é \u{1f600} e\u0301', 'a\r\n\tb', '%s ${x} ?', '__proto__', '']) {
    const run = store.createRun({ title: text, description: text }, T0);
    assert.deepEqual([store.getRun(run.id)!.title, store.getRun(run.id)!.description], [text, text]);
  }
});

test('accepted and refused events are both saved; only accepted ones change the run', (t) => {
  const store = memory(t);
  const other = store.createRun({ title: 'other', description: '' }, T0);
  const { id } = store.createRun({ title: 'T', description: 'D' }, T0);
  const first = store.apply(id, start, transition, config, T1);
  assert.ok(first.ok);
  assert.deepEqual(store.getRun(id), first.run);
  const approve: RunEvent = { type: 'approve', actor: human, sha: 'x' };
  const second = store.apply(id, approve, transition, config, T1);
  assert.ok(!second.ok);
  assert.deepEqual(store.getRun(id), first.run);
  const events = store.events(id);
  assert.deepEqual(events.map(({ seq: _, ...e }) => e), [
    { runId: id, at: T1, event: start, accepted: true, refusal: null, from: 'QUEUED', to: 'BUILDING' },
    { runId: id, at: T1, event: approve, accepted: false, refusal: second.reason, from: 'BUILDING', to: 'BUILDING' },
  ]);
  assert.ok(events[0]!.seq < events[1]!.seq);
  assert.deepEqual(store.getRun(other.id), other);
  assert.deepEqual(store.events(other.id), []);
});

test('a transition that throws saves nothing, and the store still works', (t) => {
  const store = memory(t);
  const run = store.createRun({ title: 'T', description: 'D' }, T0);
  const boom: Transition = () => { throw new Error('boom'); };
  assert.throws(() => store.apply(run.id, start, boom, config, T1), /boom/);
  assert.deepEqual(store.getRun(run.id), run);
  assert.deepEqual(store.events(run.id), []);
  assert.ok(store.apply(run.id, start, transition, config, T1).ok);
});

test('an event that cannot be saved does not change the run (one transaction)', (t) => {
  const store = memory(t);
  const run = store.createRun({ title: 'T', description: 'D' }, T0);
  const loop: Record<string, unknown> = { ...start };
  loop['self'] = loop; // no JSON for this
  assert.throws(() => store.apply(run.id, loop as unknown as RunEvent, transition, config, T1));
  assert.deepEqual(store.getRun(run.id), run);
  assert.deepEqual(store.events(run.id), []);
});

test('an event for an unknown run is never accepted', (t) => {
  const store = memory(t);
  let ok = false;
  try { ok = store.apply('nope', start, transition, config, T1).ok; } catch { /* also fine */ }
  assert.equal(ok, false);
  assert.deepEqual(store.listRuns(), []);
});

test('changing a returned object does not change the store', (t) => {
  const store = memory(t);
  const run = store.createRun({ title: 'T', description: 'D' }, T0);
  run.state = 'DONE';
  store.getRun(run.id)!.title = 'x';
  store.listRuns()[0]!.title = 'x';
  assert.deepEqual([store.getRun(run.id)!.state, store.getRun(run.id)!.title], ['QUEUED', 'T']);
});

test('everything is there after opening the file again', (t) => {
  const file = join(tempDir(t), 'factory.db');
  const first = openStore(file);
  const a = first.createRun({ title: 'a', description: '' }, T0);
  const b = first.createRun({ title: 'b', description: '' }, T0);
  first.apply(a.id, start, transition, config, T1);
  const [runs, events] = [first.listRuns(), first.events(a.id)];
  first.close();
  const second = openStore(file);
  cleanup(t, () => second.close());
  assert.deepEqual(second.listRuns(), runs);
  assert.deepEqual(second.events(a.id), events);
  const c = second.createRun({ title: 'c', description: '' }, T0);
  assert.deepEqual(second.listRuns().map((r) => r.id), [c.id, b.id, a.id]);
});

test('only one at a time may have a file open; closing gives it back', (t) => {
  const file = join(tempDir(t), 'factory.db');
  const first = openStore(file);
  const run = first.createRun({ title: 'a', description: '' }, T0);
  assert.throws(() => openStore(file).close(), (error: Error) => error.message.length > 0 && error.message.length < 300);
  assert.ok(first.apply(run.id, start, transition, config, T1).ok, 'the first one goes on');
  first.close();
  const second = openStore(file);
  cleanup(t, () => second.close());
  assert.equal(second.getRun(run.id)!.state, 'BUILDING');
  openStore(':memory:').close();
});

test('another process cannot open it either, until this one is killed', async (t) => {
  const file = join(tempDir(t), 'factory.db');
  const module = new URL('../src/store/store.ts', import.meta.url).href;
  const child = spawn(process.execPath, ['--input-type=module', '-e', `import { openStore } from ${JSON.stringify(module)}; globalThis.s = openStore(${JSON.stringify(file)}); s.createRun({ title: 'a', description: '' }, ''); console.log('open'); setInterval(() => {}, 1000);`], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = once(child, 'exit');
  cleanup(t, async () => { child.kill('SIGKILL'); await ended; });
  await once(child.stdout, 'data');
  assert.throws(() => openStore(file).close());
  child.kill('SIGKILL');
  await ended;
  const store = openStore(file);
  cleanup(t, () => store.close());
  assert.equal(store.listRuns().length, 1);
});
