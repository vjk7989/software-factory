import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { FactoryConfig } from '../src/contract.ts';
import { makeFactory } from './factory.ts';
import { eventually, goodReview, human, js, marker, pinned, put, withMarker } from './helpers.ts';

/** Runs for `ms` and prints when it began and ended. */
const timed = (name: string, ms: number, word = '') => js(name, `const from = Date.now(); setTimeout(() => console.log(JSON.stringify([from, Date.now()])), ${ms});`, word);
const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => { const timer = setTimeout(resolve, ms); signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }); });

function keyed(t: TestContext, config: Partial<FactoryConfig>, agentMs: number) {
  const agents: { who: string; from: number; to: number }[] = [];
  const state = { usesKey: true, runsCommands: false };
  const agent = async (who: string, signal: AbortSignal) => { const entry = { who, from: Date.now(), to: Infinity }; agents.push(entry); await wait(agentMs, signal); entry.to = Date.now(); };
  const f = makeFactory(t, { config, worker: pinned({
    build: async ({ run, worktreePath }, signal) => { await agent(`build ${run.title}`, signal); put(worktreePath, { 'x.txt': run.title }); return { exitCode: 0, log: '' }; },
    review: async ({ run }, signal) => { await agent(`review ${run.title}`, signal); return { exitCode: 0, output: goodReview }; },
  }, () => ({ ...state })) });
  const checks = () => f.store.listRuns().flatMap((run) => f.store.events(run.id)).flatMap(({ event }) => (event.type === 'checks_done' ? event.results.map((r) => JSON.parse(r.log) as [number, number]) : []));
  const create = (title: string) => f.engine.createRun({ title, description: '' }).id;
  return { f, agents, state, checks, create };
}

test('checks and agents with a key never overlap, over many runs, and all of them finish', async (t) => {
  const { f, agents, checks, create } = keyed(t, { maxActiveRuns: 4, checks: [timed('one', 60), timed('two', 60)] }, 80);
  await f.engine.start();
  for (const title of ['a', 'b', 'c', 'd', 'e', 'f']) create(title);
  await f.engine.idle();
  assert.deepEqual(f.store.listRuns().map((r) => r.state), Array(6).fill('AWAITING_APPROVAL'));
  assert.equal(agents.length, 12);
  assert.equal(checks().length, 12);
  for (const [from, to] of checks()) for (const agent of agents) assert.ok(to <= agent.from || agent.to <= from, `check ${from}-${to} beside ${agent.who} ${agent.from}-${agent.to}`);
});

test('agents without a key do not wait for a check, and checks do not wait for them', async (t) => {
  const word = marker(t);
  const { f, agents, state, create } = keyed(t, { checks: [js('long', 'setInterval(() => {}, 1000)', word)] }, 0);
  state.usesKey = false;
  await f.engine.start();
  const first = create('first');
  await eventually('its check runs', 60_000, () => withMarker(word).length > 0);
  const second = create('second');
  await f.until(second, 'CHECKING');
  assert.ok(agents.some((a) => a.who === 'build second'));
  for (const id of [first, second]) await f.engine.act(id, { type: 'cancel' }, human);
});

test('waiting counts towards no time limit, for an agent and for a check', async (t) => {
  const word = marker(t);
  // Each part fits in the limit alone; with the waiting it would not.
  const { f, agents, state, checks, create } = keyed(t, { stageTimeoutMs: 6000, checks: [timed('check', 3800, word)] }, 3800);
  await f.engine.start();
  state.usesKey = false;
  const first = create('first');
  await eventually('the first check runs', 60_000, () => withMarker(word).length > 0);
  state.usesKey = true;
  const second = create('second');
  await f.engine.idle();
  for (const id of [first, second]) assert.equal(f.get(id).state, 'AWAITING_APPROVAL', f.get(id).reason ?? f.get(id).feedback ?? '');
  const build = agents.find((a) => a.who === 'build second')!;
  assert.ok(checks().some(([, to]) => to <= build.from && to > build.from - 3800), 'it did wait');
});

test('cancel and stop act at once on a run that waits; it never starts its agent', async (t) => {
  const word = marker(t);
  const { f, agents, state, create } = keyed(t, { maxActiveRuns: 3, checks: [js('long', 'setInterval(() => {}, 1000)', word)] }, 0);
  await f.engine.start();
  state.usesKey = false;
  const first = create('first');
  await eventually('its check runs', 60_000, () => withMarker(word).length > 0);
  state.usesKey = true;
  const waiting = [create('second'), create('third')];
  for (const id of waiting) await f.until(id, 'BUILDING');
  assert.ok((await f.engine.act(waiting[0]!, { type: 'cancel' }, human)).ok);
  assert.equal(f.get(waiting[0]!).state, 'CANCELLED');
  assert.equal(f.get(first).state, 'CHECKING', 'the check goes on');
  await f.engine.stop();
  assert.deepEqual(agents.filter((a) => !a.who.endsWith(' first')), []);
  assert.deepEqual(withMarker(word), []);
  assert.ok(['BUILDING', 'NEEDS_ATTENTION'].includes(f.get(waiting[1]!).state));
});

test('a check that waits can be cancelled, and the line moves on', async (t) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let holding!: () => void;
  const begun = new Promise<void>((resolve) => { holding = resolve; });
  let usesKey = false;
  const f = makeFactory(t, { config: { maxActiveRuns: 3 }, worker: pinned({
    build: async ({ run, worktreePath }) => { if (run.title === 'holder') { holding(); await held; } put(worktreePath, { 'x.txt': run.title }); return { exitCode: 0, log: '' }; },
    review: async () => ({ exitCode: 0, output: goodReview }),
  }, () => ({ usesKey })) });
  await f.engine.start();
  usesKey = true;
  const holder = f.engine.createRun({ title: 'holder', description: '' }).id;
  await begun;
  usesKey = false;
  const checking = f.engine.createRun({ title: 'checking', description: '' }).id;
  await f.until(checking, 'CHECKING');
  await f.engine.act(checking, { type: 'cancel' }, human);
  assert.equal(f.get(checking).state, 'CANCELLED');
  release();
  await f.engine.idle();
  assert.equal(f.get(holder).state, 'AWAITING_APPROVAL');
  assert.ok(!f.store.events(checking).some((e) => e.event.type === 'checks_done'));
});

/** Holds every build until all that may run together are there, so that who overlaps does not depend on time. */
function crowd(t: TestContext, kinds: Record<string, { usesKey: boolean; runsCommands: boolean }>) {
  const inside = new Set<string>(), together = new Set<string>(), release: Record<string, () => void> = {};
  let flags = { usesKey: false, runsCommands: false };
  const f = makeFactory(t, { config: { maxActiveRuns: 9 }, worker: pinned({
    build: async ({ run, worktreePath }) => {
      for (const other of inside) together.add([other, run.title].sort().join('+'));
      inside.add(run.title);
      await new Promise<void>((resolve) => { release[run.title] = resolve; });
      inside.delete(run.title);
      put(worktreePath, { 'x.txt': 'x' });
      return { exitCode: 0, log: '' };
    },
    review: async () => ({ exitCode: 0, output: goodReview }),
  }, () => flags) });
  /** The next one is asked for only when this one has been pinned, so each gets its own flags. */
  const begin = async (name: string) => { flags = kinds[name]!; const { id } = f.engine.createRun({ title: name, description: '' }); await f.until(id, 'BUILDING'); await new Promise((resolve) => setTimeout(resolve, 400)); };
  return { f, inside, together, release, begin };
}
const ownCodex = { usesKey: false, runsCommands: true }, keyCodex = { usesKey: true, runsCommands: true }, keyAgent = { usesKey: true, runsCommands: false }, plain = { usesKey: false, runsCommands: false };

test('codex with its own sign-in waits for an agent with a key, and the other way round; others do not wait', async (t) => {
  const c = crowd(t, { key1: keyAgent, key2: keyAgent, codex1: ownCodex, codex2: ownCodex, plain });
  await c.f.engine.start();
  for (const name of ['key1', 'key2', 'codex1', 'plain']) await c.begin(name);
  assert.deepEqual([...c.inside].sort(), ['key1', 'key2', 'plain']);
  c.release['key1']!();
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.ok(!c.inside.has('codex1'), 'one with a key is still there');
  c.release['key2']!();
  await eventually('codex goes on', 60_000, () => c.inside.has('codex1'));
  await c.begin('codex2');
  assert.ok(c.inside.has('codex2'), 'two without a key may run together');
  for (const name of ['codex1', 'codex2', 'plain']) c.release[name]!();
  await c.f.engine.idle();
  assert.ok(![...c.together].some((pair) => /codex/.test(pair) && /key/.test(pair)), [...c.together].join());
});

test('codex with a key runs alone: not beside an agent with a key, codex, or another like it', async (t) => {
  const c = crowd(t, { key: keyAgent, alone1: keyCodex, alone2: keyCodex, codex: ownCodex });
  await c.f.engine.start();
  for (const name of ['key', 'alone1', 'alone2', 'codex']) await c.begin(name);
  for (const name of ['key', 'alone1', 'alone2', 'codex']) {
    await eventually(`${name} is in`, 60_000, () => c.inside.has(name));
    assert.deepEqual([...c.inside], [name]);
    c.release[name]!();
  }
  await c.f.engine.idle();
  assert.deepEqual([...c.together], []);
  assert.ok(c.f.store.listRuns().every((run) => run.state === 'AWAITING_APPROVAL'));
});

test('a codex with a key and checks never overlap', async (t) => {
  const { f, agents, state, checks, create } = keyed(t, { maxActiveRuns: 3, checks: [timed('one', 60)] }, 60);
  state.runsCommands = true;
  await f.engine.start();
  for (const title of ['a', 'b', 'c']) create(title);
  await f.engine.idle();
  const spans = [...agents.map((a) => ({ who: a.who, from: a.from, to: a.to })), ...checks().map(([from, to]) => ({ who: 'check', from, to }))].sort((a, b) => a.from - b.from);
  assert.equal(spans.length, 9);
  spans.forEach((span, i) => { const next = spans[i + 1]; if (next && !(span.who === 'check' && next.who === 'check')) assert.ok(span.to <= next.from, `${span.who} beside ${next.who}`); });
});
