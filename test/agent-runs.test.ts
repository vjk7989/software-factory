// Whole stages and runs of an agent tool: its key stays out of sight, and a run that cannot go on says why.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { openStore } from '../src/store/store.ts';
import { makeFactory } from './factory.ts';
import { eventually, goodReview, marker, processes, sh, withMarker } from './helpers.ts';
import { clean, contents, KEY, keyed, ready, workshop, type Shop } from './tools.ts';

describe('a saved key', () => {
  for (const [tool] of keyed) test(`${tool}: is taken out of everything the tool prints, also in pieces and in an error`, async (t) => {
    const w = await ready(t, tool as 'pi', 'key');
    for (const text of [undefined, 'x'.repeat(7990)]) {
      w.behave({ leak: true, ...(text ? { text } : {}) });
      const [built, reviewed] = [await w.build(), await w.review()];
      assert.deepEqual([built.exitCode, reviewed.exitCode], [0, 0]);
      clean('the build', built);
      clean('the review', reviewed);
      assert.match(reviewed.output, /\[key removed\]/);
    }
    w.behave({ leak: true, error: 'denied' });
    const failed = await w.build();
    assert.notEqual(failed.exitCode, 0, 'an error reported with exit code 0 is a failure');
    assert.match(failed.log, /denied \[key removed\]/);
    clean('the error', failed);
    assert.ok(failed.log.length <= 8000);
    for (const n of [5, 9, 12, 20]) assert.ok(!failed.log.includes(KEY.slice(0, n)) && !failed.log.includes(KEY.slice(-n)), `a piece of ${n} characters is left`);
  });

  test('is in no argument list, file, event, reply or listing during a whole run', async (t) => {
    const w = workshop(t, { keychain: true });
    const replies: unknown[] = [await w.connections.saveKey('anthropic', 'sk-old-0123456789'), await w.connections.saveKey('anthropic', KEY), await w.withKey('pi', 'anthropic')];
    w.behave({ leak: true, make: { 'made.txt': 'made' }, hold: true });
    const store = openStore(join(w.dataDir, 'factory.db'));
    const f = makeFactory(t, { root: w.home, dataDir: w.dataDir, store, worker: w.connections.worker(), config: { checks: [sh('check', 'env; cat made.txt')] } });
    await f.engine.start();
    const { id } = f.engine.createRun({ title: 'x', description: '' });
    const copy = await copyThatIsReady(w, id);
    const list = processes().map((p) => p.command).join('\n');
    assert.ok(list.includes(join(w.bin, 'pi')), 'the agent is in the list');
    clean('an argument list', list);
    clean('the data folder while the agent runs', contents(w.dataDir));
    writeFileSync(join(copy, 'go'), '');
    await f.engine.idle();
    const events = f.store.events(id);
    const exit = events.map((e) => e.event).find((e) => e.type === 'worker_exit')!;
    assert.deepEqual([exit.exitCode, exit.use!.tool, exit.use!.billing, exit.use!.provider, exit.use!.usage!.costUsd], [0, 'pi', 'key', 'anthropic', 0.5]);
    const review = events.map((e) => e.event).find((e) => e.type === 'review_done')!;
    assert.deepEqual([review.use!.tool, review.use!.billing], ['pi', 'key']);
    clean('the events', events);
    clean('the run', f.get(id));
    clean('the diff', await f.engine.diff(id));
    replies.push(await w.connections.list());
    clean('a reply', replies);
    clean('the data folder', contents(w.dataDir));
    clean('the arguments of `security`', w.log('security.log'));
    assert.match(w.log('security.log'), /^-i$/m);
  });
});

/** The agent of this run waits in it (`hold`). */
function copyThatIsReady(w: Shop, id: string): Promise<string> {
  const folder = join(w.dataDir, 'worktrees', id);
  return eventually('the agent runs', 60_000, () => (existsSync(folder) ? readdirSync(folder).map((name) => join(folder, name)).find((path) => existsSync(join(path, 'ready'))) : undefined));
}

describe('a run that cannot go on says why', () => {
  async function plain(w: Shop, what: RegExp) {
    const built = await w.build();
    assert.equal(built.exitCode, null);
    assert.match(built.log, /Connections screen/);
    assert.match(built.log, what);
    assert.ok(built.log.length < 300, built.log);
    assert.equal((await w.review()).exitCode, null);
  }
  test('nothing selected, or a broken selection file', async (t) => {
    const w = workshop(t);
    await plain(w, /select/i);
    for (const text of ['', '{', '{"tool":"evil"}', 'null', '{"tool":"pi","auth":"key","provider":"openai","model":null}', '{"tool":"opencode","auth":"own","provider":null,"model":null}']) {
      writeFileSync(join(w.dataDir, 'connections.json'), text);
      assert.equal((await w.connections.list()).selected, null, text);
      await plain(w, /select/i);
    }
  });
  test('tool missing', async (t) => {
    const w = workshop(t, { tools: ['claude'] });
    await w.choose('codex');
    await plain(w, /not found/i);
    for (const tool of ['codex', 'opencode', 'pi'] as const) { await w.withKey(tool, 'openai'); await plain(w, /not found/i); }
  });
  test('signed out', async (t) => {
    const w = workshop(t);
    w.behave({ signedOut: true });
    for (const tool of ['claude', 'codex'] as const) { await w.choose(tool); await plain(w, /signed out/i); }
  });
  test('key missing', async (t) => {
    const w = workshop(t, { keychain: true });
    await w.connections.saveKey('anthropic', KEY);
    for (const tool of ['codex', 'opencode', 'pi'] as const) { await w.withKey(tool, 'openai'); await plain(w, /openai key/i); }
  });
  test('the reason of a build is on the run', async (t) => {
    const w = workshop(t);
    const f = makeFactory(t, { root: w.home, dataDir: w.dataDir, worker: w.connections.worker() });
    const run = await f.go();
    assert.equal(run.state, 'NEEDS_ATTENTION');
    assert.match(`${run.reason} ${run.feedback}`, /Connections screen/);
  });
  for (const [name, change, what] of [
    ['signed out meanwhile', { signedOut: true }, /signed out/i],
    ['an error of the provider', { reviewError: 'Credit balance is too low' }, /Credit balance is too low/],
  ] as const) test(`the reason of a review is on the run: ${name}`, async (t) => {
    const w = workshop(t);
    await w.choose('claude');
    w.behave({ make: { 'made.txt': 'x' }, hold: true });
    const f = makeFactory(t, { root: w.home, dataDir: w.dataDir, worker: w.connections.worker(), config: { maxAttempts: 3 } });
    await f.engine.start();
    const { id } = f.engine.createRun({ title: 'x', description: '' });
    const copy = await copyThatIsReady(w, id);
    w.behave({ make: { 'made.txt': 'x' }, reviewText: goodReview, ...change });
    writeFileSync(join(copy, 'go'), '');
    await f.engine.idle();
    const run = f.get(id);
    assert.equal(run.state, 'NEEDS_ATTENTION');
    assert.match(run.reason ?? '', what);
    assert.doesNotMatch(run.reason ?? '', /not valid|invalid/i);
  });
});

test('what was pinned is what runs, whatever is selected meanwhile; the next pin takes the new one', async (t) => {
  const w = await ready(t, 'pi', 'key');
  const pinned = w.worker.pin();
  await w.choose('claude');
  const got = await pinned.build({ run: w.run, worktreePath: w.work }, new AbortController().signal);
  assert.deepEqual([got.use!.tool, got.use!.billing], ['pi', 'key']);
  assert.equal((await w.build()).use!.tool, 'claude');
});

test('which agents hold a key, and which run commands', async (t) => {
  const w = workshop(t);
  const flags = () => { const { usesKey, runsCommands } = w.worker.pin(); return [usesKey, runsCommands]; };
  assert.deepEqual(flags(), [false, false], 'nothing selected');
  await w.choose('demo', { auth: 'none' });
  assert.deepEqual(flags(), [false, false], 'demo');
  for (const tool of ['claude', 'codex'] as const) { await w.choose(tool); assert.deepEqual(flags(), [false, tool === 'codex'], tool); }
  for (const tool of ['codex', 'opencode', 'pi'] as const) { await w.withKey(tool, 'openai'); assert.deepEqual(flags(), [true, tool === 'codex'], `${tool} with a key`); }
});

for (const tool of ['pi', 'opencode'] as const) test(`${tool}: abort ends it, its server too, and leaves no folder of the stage`, async (t) => {
  const word = marker(t);
  const w = workshop(t, { folder: word, keychain: true });
  await w.connections.saveKey('openai', KEY);
  await w.withKey(tool, 'openai');
  w.behave({ hold: true });
  const stop = new AbortController();
  const building = w.build(stop.signal).then((got) => got.exitCode, () => null);
  await eventually('it runs', 60_000, () => existsSync(join(w.work, 'ready')));
  stop.abort();
  assert.notEqual(await building, 0);
  await eventually('all gone', 6000, () => withMarker(word).length === 0);
  assert.deepEqual(readdirSync(join(w.dataDir, 'state', tool)), []);
});
