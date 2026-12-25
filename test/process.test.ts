import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import type { FactoryConfig } from '../src/contract.ts';
import { makeFactory } from './factory.ts';
import { cleanup, descendants, eventually, git, goodReview, human, initRepo, js, makeConfig, makeWorker, marker, node, processes, put, script, sh, tempDir, types, withMarker } from './helpers.ts';

/** Ignores SIGTERM, and so does its child in the same group. */
const stubborn = (word: string) => js('stubborn', `
  process.on('SIGTERM', () => {}); if (!process.argv[2]) require('node:child_process').spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)", process.argv[1], 'child'], { stdio: 'inherit' });
  setInterval(() => {}, 1000);`, word);
const gone = (word: string, ms: number) => eventually(`processes with ${word} are gone`, ms, () => withMarker(word).length === 0);

describe('time limit and cancel', () => {
  test('a check over the time limit is killed with its children, although they ignore SIGTERM', async (t) => {
    const word = marker(t);
    const f = makeFactory(t, { config: { stageTimeoutMs: 1000, checks: [stubborn(word)] } });
    const run = await f.go();
    assert.equal(run.state, 'NEEDS_ATTENTION');
    assert.match(run.reason ?? '', /time|long|1000/i);
    assert.equal(types(f.store.events(run.id)).at(-1), 'failed');
    assert.deepEqual(withMarker(word), []);
  });

  test('the time limit is for the whole stage, not for each check', async (t) => {
    const f = makeFactory(t, { config: { stageTimeoutMs: 2000, checks: [1, 2, 3, 4].map((i) => js(`c${i}`, 'setTimeout(() => {}, 900)')) } });
    assert.equal((await f.go()).state, 'NEEDS_ATTENTION');
  });

  test('a worker over the time limit gets the abort signal; its late answer changes nothing', async (t) => {
    let aborted = false;
    const f = makeFactory(t, { config: { stageTimeoutMs: 3000 }, worker: makeWorker({ build: (path, _run, signal) => new Promise<void>((resolve) => signal.addEventListener('abort', () => { aborted = true; put(path, { 'late.txt': 'x' }); resolve(); })) }) });
    const run = await f.go();
    assert.deepEqual([aborted, run.state, run.headSha], [true, 'NEEDS_ATTENTION', null], run.reason ?? '');
    assert.equal(git(f.repo, 'rev-parse', `factory/${run.id}`), run.baseSha);
  });

  test('a reviewer over the time limit', async (t) => {
    const f = makeFactory(t, { config: { stageTimeoutMs: 3000 }, worker: makeWorker({ review: (_input, signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve(goodReview))) }) });
    const run = await f.go();
    assert.deepEqual([run.state, run.reviewedSha], ['NEEDS_ATTENTION', null]);
  });

  test('cancel during a check: CANCELLED at once, children dead, worktree gone, branch kept', async (t) => {
    const word = marker(t);
    const f = makeFactory(t, { config: { checks: [stubborn(word)] } });
    await f.engine.start();
    const run = f.engine.createRun({ title: 'x', description: '' });
    await eventually('check and its child run', 60_000, () => withMarker(word).length >= 2);
    assert.ok((await f.engine.act(run.id, { type: 'cancel' }, human)).ok);
    assert.equal(f.get(run.id).state, 'CANCELLED');
    await f.engine.idle();
    await gone(word, 1000);
    const after = f.get(run.id);
    assert.equal(after.state, 'CANCELLED');
    assert.equal(existsSync(after.worktreePath!), false);
    assert.equal(git(f.repo, 'rev-parse', after.branch!), after.headSha);
  });

  test('cancel during a build frees the place for the next run', async (t) => {
    const f = makeFactory(t, { config: { maxActiveRuns: 1 }, worker: makeWorker({ build: (path, run, signal) => (run.title === 'slow' ? new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve())) : put(path, { 'x.txt': 'x' })) }) });
    await f.engine.start();
    const slow = f.engine.createRun({ title: 'slow', description: '' });
    const next = f.engine.createRun({ title: 'next', description: '' });
    await f.until(slow.id, 'BUILDING');
    assert.equal(f.get(next.id).state, 'QUEUED');
    await f.engine.act(slow.id, { type: 'cancel' }, human);
    await f.engine.idle();
    assert.deepEqual([f.get(slow.id).state, f.get(next.id).state], ['CANCELLED', 'AWAITING_APPROVAL']);
  });

  test('stop() kills a running check', async (t) => {
    const word = marker(t);
    const f = makeFactory(t, { config: { checks: [stubborn(word)] } });
    await f.engine.start();
    f.engine.createRun({ title: 'x', description: '' });
    await eventually('check runs', 60_000, () => withMarker(word).length >= 2);
    await f.engine.stop();
    assert.deepEqual(withMarker(word), []);
  });
});

describe('children left in the background', () => {
  test('one that holds the output open does not hold up the run, and does not live on', async (t) => {
    const word = marker(t);
    const f = makeFactory(t, { config: { checks: [sh('leave', '"$1" -e "setTimeout(() => {}, 60000)" "$2" & echo started', node, word)] } });
    const run = await f.go(); // the stage limit would make this NEEDS_ATTENTION
    assert.equal(run.state, 'AWAITING_APPROVAL', run.reason ?? run.feedback ?? '');
    assert.match(f.log(run.id), /started/);
    await gone(word, 3000);
  });
  test('one that closed its output does not live on', async (t) => {
    const word = marker(t);
    const f = makeFactory(t, { config: { checks: [sh('leave', '"$1" -e "setTimeout(() => {}, 60000)" "$2" > /dev/null 2>&1 < /dev/null &', node, word)] } });
    assert.equal((await f.go()).state, 'AWAITING_APPROVAL');
    await gone(word, 3000);
  });
});

function startFactory(t: TestContext, options: { config: Partial<FactoryConfig>; claude?: string }) {
  const root = tempDir(t);
  const config = makeConfig(initRepo(join(root, 'repo')), options.config);
  const child = spawn(node, [join(import.meta.dirname, 'fixtures/factory.ts'), JSON.stringify({ config, dataDir: join(root, 'data'), claude: options.claude })], { stdio: 'ignore' });
  cleanup(t, async () => { if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await once(child, 'exit'); } });
  return child;
}
/** Two seconds by the spec; the rest is for a loaded machine, where one look at the process list can take seconds. */
const DEATH_MS = 6000;

describe('SIGKILL of the factory', () => {
  async function killed(t: TestContext, child: ReturnType<typeof startFactory>, word: string, count: number) {
    await eventually(`${count} processes run`, 60_000, () => withMarker(word).length >= count);
    const below = descendants(child.pid!);
    assert.ok(below.length > count, 'the children and a helper');
    child.kill('SIGKILL');
    await once(child, 'exit');
    await eventually('everything it started is dead, the helper too', DEATH_MS, () => { const now = new Set(processes().map((p) => p.pid)); return below.every((pid) => !now.has(pid)) && withMarker(word).length === 0; });
  }
  test('while two checks run', async (t) => {
    const word = marker(t);
    await killed(t, startFactory(t, { config: { checks: [stubborn(word)] } }), word, 4);
  });
  test('while two workers run', async (t) => {
    const word = marker(t);
    const claude = script(join(tempDir(t), `claude-${word}`), '#!/bin/sh\ntrap "" TERM\nwhile :; do /bin/sleep 1; done\n');
    await killed(t, startFactory(t, { config: {}, claude }), word, 2);
  });
});
