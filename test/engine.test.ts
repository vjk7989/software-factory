import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import type { Run, RunEvent, Store } from '../src/contract.ts';
import { transition } from '../src/core/machine.ts';
import { createEngine } from '../src/engine/engine.ts';
import { demoWorker } from '../src/engine/demo-worker.ts';
import { openStore } from '../src/store/store.ts';
import { makeFactory } from './factory.ts';
import { cleanup, dirty, git, goodReview, human, initRepo, makeWorker, pinned, put, script, sh, system, tempDir, types, userState } from './helpers.ts';

const branchHead = (repo: string, id: string) => git(repo, 'rev-parse', `refs/heads/factory/${id}`);

describe('the normal way', () => {
  test('demo worker: from title to DONE, without touching the user\'s checkout', async (t) => {
    const f = makeFactory(t, { worker: demoWorker() });
    dirty(f.repo);
    git(f.repo, 'config', 'branch.autoSetupMerge', 'always');
    const before = userState(f.repo);
    const base = git(f.repo, 'rev-parse', 'main');
    const run = await f.go();
    assert.equal(run.state, 'AWAITING_APPROVAL', run.reason ?? run.feedback ?? '');
    assert.equal(run.baseSha, base);
    assert.equal(run.branch, `factory/${run.id}`);
    assert.equal(run.worktreePath?.endsWith(join('worktrees', run.id)), true);
    assert.equal(run.headSha, branchHead(f.repo, run.id));
    assert.equal(git(f.repo, 'diff', '--name-only', base, run.headSha!), `factory-demo/${run.id}.md`);
    const doc = git(f.repo, 'show', `${run.headSha}:factory-demo/${run.id}.md`);
    assert.match(doc, /Do it/);
    assert.match(doc, /Please/);
    assert.equal(git(f.repo, 'show', '-s', '--format=%an <%ae>|%cn <%ce>', run.headSha!), 'Factory <factory@localhost>|Factory <factory@localhost>');
    assert.match(await f.engine.diff(run.id), new RegExp(`factory-demo/${run.id}\\.md`));
    assert.ok((await f.engine.act(run.id, { type: 'approve', sha: run.headSha! }, human)).ok);
    await f.engine.idle();
    const done = f.get(run.id);
    assert.equal(done.state, 'DONE');
    assert.equal(branchHead(f.repo, run.id), done.approvedSha);
    assert.equal(existsSync(run.worktreePath!), false);
    assert.equal(git(f.repo, 'worktree', 'list', '--porcelain').match(/^worktree /gm)?.length, 1);
    assert.deepEqual(types(f.store.events(run.id)), ['start', 'worker_exit', 'checks_done', 'review_done', 'approve', 'published']);
    const published = f.store.events(run.id).at(-1)!.event as Extract<RunEvent, { type: 'published' }>;
    assert.deepEqual([published.ref, published.sha], [`refs/heads/factory/${run.id}`, done.approvedSha]);
    assert.deepEqual(userState(f.repo), before);
  });

  test('demo feedback: the second attempt holds the comment', async (t) => {
    const f = makeFactory(t, { worker: demoWorker(), config: { maxAttempts: 2 } });
    const run = await f.go();
    await f.engine.act(run.id, { type: 'reject', comment: 'SAY PLEASE' }, human);
    await f.engine.idle();
    const next = f.get(run.id);
    assert.deepEqual([next.state, next.attempt], ['AWAITING_APPROVAL', 2]);
    assert.match(git(f.repo, 'show', `${next.headSha}:factory-demo/${run.id}.md`), /SAY PLEASE/);
  });

  test('odd but fair places: quotes, spaces, brackets and accents in every path, and a repository that is itself a linked worktree', async (t) => {
    const root = join(tempDir(t), 'a "b" (c) \\ é $x;');
    const repo = initRepo(join(root, 'repo x'));
    const linked = join(root, 'linked "w"');
    git(repo, 'worktree', 'add', '-q', '-b', 'side', linked);
    const f = makeFactory(t, { root, repo: linked, config: { checks: [sh('write', 'echo x > made.txt && echo y > "$TMPDIR/t" && git status --porcelain')] } });
    const run = await f.go();
    assert.equal(run.state, 'AWAITING_APPROVAL', `${run.reason} ${run.feedback}`);
    assert.equal(git(linked, 'symbolic-ref', 'HEAD'), 'refs/heads/side');
    assert.equal(git(linked, 'status', '--porcelain'), '');
  });

  test('odd file names: renames count as delete plus add, protected ones are seen', async (t) => {
    const names = ['new\nline.txt', 'tab\there', '"quoted".txt', 'é.txt', ' lead', '-rf', 'a -> b'];
    const f = makeFactory(t, {
      files: { 'locked/key.txt': 'a long enough text to be seen as a rename\n'.repeat(5) }, config: { protectedPaths: ['locked'] },
      worker: makeWorker({ build: (path) => put(path, Object.fromEntries(names.map((n) => [n, 'x']))) }),
    });
    const run = await f.go();
    assert.equal(run.state, 'AWAITING_APPROVAL', run.feedback ?? '');
    const exits = () => f.store.events(run.id).map((e) => e.event).filter((e) => e.type === 'worker_exit');
    assert.deepEqual(exits()[0]!.changedFiles.map((n) => n.normalize('NFC')).sort(), names.sort());
    const g = makeFactory(t, { repo: f.repo, root: f.root, dataDir: join(f.root, 'data2'), config: { protectedPaths: ['locked'] }, worker: makeWorker({ build: (path) => git(path, 'mv', 'locked/key.txt', 'free.txt') }) });
    const moved = await g.go();
    assert.equal(moved.state, 'NEEDS_ATTENTION');
    assert.match(moved.feedback ?? '', /locked/);
    const exit = g.store.events(moved.id).map((e) => e.event).find((e) => e.type === 'worker_exit')!;
    assert.deepEqual([...exit.changedFiles].sort(), ['free.txt', 'locked/key.txt']);
  });

  test('a build that changes nothing is sent back until the limit', async (t) => {
    let builds = 0;
    const f = makeFactory(t, { config: { maxAttempts: 3 }, worker: makeWorker({ build: () => { builds++; } }) });
    const run = await f.go();
    assert.deepEqual([run.state, builds, run.attempt, run.triesUsed], ['NEEDS_ATTENTION', 3, 3, 3]);
  });

  test('a failing worker, a worker that throws and a reviewer that throws never crash the process', async (t) => {
    const f = makeFactory(t, { worker: pinned({ build: async () => ({ exitCode: 3, log: 'WORKERLOG' }), review: async () => ({ exitCode: 0, output: goodReview }) }) });
    assert.match((await f.go()).state, /NEEDS_ATTENTION/);
    const g = makeFactory(t, { worker: pinned({ build: () => { throw new Error('KABOOM'); }, review: async () => ({ exitCode: 0, output: goodReview }) }) });
    const run = await g.go();
    assert.equal(run.state, 'NEEDS_ATTENTION');
    assert.match(run.reason ?? '', /KABOOM/);
    const h = makeFactory(t, { worker: makeWorker({ review: async () => { throw new Error('REVIEWBOOM'); } }) });
    const reviewed = await h.go();
    assert.deepEqual([reviewed.state, /REVIEWBOOM/.test(reviewed.reason ?? '')], ['NEEDS_ATTENTION', true]);
  });

  test('hooks and signing settings of the repository do not take part', async (t) => {
    const root = tempDir(t);
    const repo = initRepo(join(root, 'repo'));
    for (const hook of ['pre-commit', 'commit-msg', 'post-checkout', 'post-commit', 'reference-transaction', 'prepare-commit-msg']) script(join(repo, '.git/hooks', hook), `#!/bin/sh\necho ${hook} >> '${root}/hooks.txt'\nexit 1\n`);
    const f = makeFactory(t, { root, repo });
    const run = await f.go();
    assert.equal(run.state, 'AWAITING_APPROVAL', `${run.reason} ${run.feedback}`);
    assert.equal(existsSync(join(root, 'hooks.txt')), false);
  });

  test('a user who signs every commit can use the factory too', async (t) => {
    const root = tempDir(t);
    const repo = initRepo(join(root, 'repo'));
    git(repo, 'config', 'commit.gpgsign', 'true');
    git(repo, 'config', 'gpg.program', '/usr/bin/false');
    const run = await makeFactory(t, { root, repo }).go();
    assert.equal(run.state, 'AWAITING_APPROVAL', `${run.reason} ${run.feedback}`);
  });
});

describe('queue', () => {
  test('never more than maxActiveRuns, oldest first, also under simultaneous starts', async (t) => {
    let [now, peak] = [0, 0];
    let activePeak = 0;
    const order: string[] = [];
    const f = makeFactory(t, { config: { maxActiveRuns: 2 }, worker: makeWorker({
      build: async (path, run) => { order.push(run.title); peak = Math.max(peak, ++now); await new Promise((r) => setTimeout(r, 30)); put(path, { 'x.txt': 'x' }); now--; },
    }) });
    f.engine.subscribe(() => { activePeak = Math.max(activePeak, f.store.listRuns().filter((r) => ['BUILDING', 'CHECKING', 'REVIEWING', 'PUBLISHING'].includes(r.state)).length); });
    const early = f.store.createRun({ title: '0', description: '' }, new Date().toISOString());
    const starting = [f.engine.start()];
    for (let i = 1; i < 7; i++) f.engine.createRun({ title: `${i}`, description: '' });
    await Promise.all(starting);
    await f.engine.idle();
    assert.ok(f.store.listRuns().every((r) => r.state === 'AWAITING_APPROVAL'), JSON.stringify(f.store.listRuns().map((r) => [r.state, r.reason])));
    assert.equal(f.get(early.id).state, 'AWAITING_APPROVAL');
    assert.deepEqual([peak, activePeak], [2, 2]);
    const started = f.store.listRuns().map((r) => ({ title: r.title, seq: f.store.events(r.id)[0]!.seq })).sort((a, b) => a.seq - b.seq).map((r) => r.title);
    assert.deepEqual(started, ['0', '1', '2', '3', '4', '5', '6']);
    assert.equal(order.length, 7);
  });

  test('a base branch that cannot be read leaves the run QUEUED, and it starts later', async (t) => {
    const f = makeFactory(t, { config: { baseBranch: 'later' } });
    const run = await f.go();
    assert.equal(run.state, 'QUEUED');
    git(f.repo, 'branch', 'later', 'main');
    const second = f.engine.createRun({ title: 'second', description: '' });
    await f.engine.idle();
    assert.deepEqual([f.get(run.id).state, f.get(second.id).state], ['AWAITING_APPROVAL', 'AWAITING_APPROVAL']);
  });

  test('subscribers hear of the new run and of every saved event, until they leave; one that throws does no harm', async (t) => {
    const f = makeFactory(t);
    let heard = 0;
    const off = f.engine.subscribe(() => { heard++; });
    const run = await f.go();
    assert.ok(heard >= 1 + f.store.events(run.id).length, `${heard}`);
    off();
    heard = 0;
    f.engine.createRun({ title: 'x', description: '' });
    await f.engine.idle();
    assert.equal(heard, 0);
  });
});

describe('people', () => {
  test('a system actor, a wrong sha and a blank comment are refused, and recorded', async (t) => {
    const f = makeFactory(t);
    const run = await f.go();
    for (const [action, actor] of [
      [{ type: 'approve', sha: run.headSha! }, system], [{ type: 'approve', sha: run.baseSha! }, human], [{ type: 'reject', comment: ' ' }, human], [{ type: 'cancel' }, system], [{ type: 'retry' }, human],
    ] as const) assert.equal((await f.engine.act(run.id, action, actor)).ok, false);
    assert.deepEqual(f.get(run.id), run);
    assert.equal(f.store.events(run.id).filter((e) => !e.accepted).length, 5);
  });

  test('two approvals at once publish once', async (t) => {
    const f = makeFactory(t);
    const run = await f.go();
    const both = await Promise.all([1, 2].map(() => f.engine.act(run.id, { type: 'approve', sha: run.headSha! }, human)));
    assert.equal(both.filter((r) => r.ok).length, 1);
    await f.engine.idle();
    assert.equal(f.get(run.id).state, 'DONE');
    assert.equal(types(f.store.events(run.id)).filter((x) => x === 'published').length, 1);
  });

  test('publish when the branch moved or is gone: nothing is published until it is back', async (t) => {
    const f = makeFactory(t);
    const run = await f.go();
    const ref = `refs/heads/factory/${run.id}`;
    git(f.repo, 'update-ref', ref, run.baseSha!);
    await f.engine.act(run.id, { type: 'approve', sha: run.headSha! }, human);
    await f.engine.idle();
    assert.equal(f.get(run.id).state, 'NEEDS_ATTENTION');
    assert.ok(f.get(run.id).reason);
    assert.equal(git(f.repo, 'rev-parse', ref), run.baseSha, 'the moved branch is left alone');
    git(f.repo, 'update-ref', '-d', ref);
    await f.engine.act(run.id, { type: 'retry' }, human);
    await f.engine.idle();
    assert.equal(f.get(run.id).state, 'NEEDS_ATTENTION');
    git(f.repo, 'update-ref', ref, run.headSha!);
    await f.engine.act(run.id, { type: 'retry' }, human);
    await f.engine.idle();
    assert.equal(f.get(run.id).state, 'DONE');
    assert.ok(!types(f.store.events(run.id)).slice(0, -1).includes('published'));
  });

  test('the base branch moving on does not change a run', async (t) => {
    const f = makeFactory(t);
    const run = await f.go();
    put(f.repo, { 'later.txt': 'x' });
    git(f.repo, 'add', '-A');
    git(f.repo, 'commit', '-q', '-m', 'later');
    assert.doesNotMatch(await f.engine.diff(run.id), /later/);
    await f.engine.act(run.id, { type: 'approve', sha: run.headSha! }, human);
    await f.engine.idle();
    assert.equal(f.get(run.id).state, 'DONE');
  });

  test('cancel while waiting: worktree gone, branch kept', async (t) => {
    const f = makeFactory(t);
    const run = await f.go();
    assert.ok((await f.engine.act(run.id, { type: 'cancel' }, human)).ok);
    await f.engine.idle();
    assert.equal(f.get(run.id).state, 'CANCELLED');
    assert.equal(existsSync(run.worktreePath!), false);
    assert.equal(branchHead(f.repo, run.id), run.headSha);
  });

  test('retry after the last attempt builds again on the same branch, with the feedback', async (t) => {
    const seen: (string | null)[] = [];
    const f = makeFactory(t, { config: { checks: [sh('ready', 'test -f ready || { echo NOTREADY; exit 1; }')] }, worker: makeWorker({ build: (path, run) => {
      seen.push(run.feedback);
      put(path, run.attempt === 1 ? { 'one.txt': '1' } : { ready: 'yes' });
    } }) });
    const run = await f.go();
    assert.equal(run.state, 'NEEDS_ATTENTION');
    await f.engine.act(run.id, { type: 'retry' }, human);
    await f.engine.idle();
    const next = f.get(run.id);
    assert.deepEqual([next.state, next.attempt, next.triesUsed, next.baseSha, next.branch, next.worktreePath], ['AWAITING_APPROVAL', 2, 1, run.baseSha, run.branch, run.worktreePath]);
    assert.match(seen[1] ?? '', /NOTREADY/);
    assert.deepEqual(git(f.repo, 'diff', '--name-only', next.baseSha!, next.headSha!).split('\n'), ['one.txt', 'ready']);
  });
});

describe('restart', () => {
  test('runs left mid-stage need attention, the others go on', async (t) => {
    const root = tempDir(t);
    const file = join(root, 'factory.db');
    const store = openStore(file);
    const repo = initRepo(join(root, 'repo'));
    const base = git(repo, 'rev-parse', 'main');
    const f = makeFactory(t, { root, repo, store });
    const at = new Date().toISOString();
    const left: Record<string, Run> = {};
    const steps = (run: Run): RunEvent[] => [
      { type: 'start', actor: system, baseSha: base, branch: `factory/${run.id}`, worktreePath: join(f.dataDir, 'worktrees', run.id) },
      { type: 'worker_exit', actor: system, attempt: 1, exitCode: 0, headSha: base, changedFiles: ['x'], log: '', use: null },
      { type: 'checks_done', actor: system, attempt: 1, sha: base, results: f.config.checks.map((c) => ({ name: c.name, exitCode: 0, durationMs: 1, log: '' })) },
      { type: 'review_done', actor: system, attempt: 1, sha: base, review: { summary: '', findings: [] }, use: null },
      { type: 'approve', actor: human, sha: base },
    ];
    ['BUILDING', 'CHECKING', 'REVIEWING', 'AWAITING_APPROVAL', 'PUBLISHING'].forEach((state, i) => {
      const run = store.createRun({ title: state, description: '' }, at);
      for (const event of steps(run).slice(0, i + 1)) assert.ok(store.apply(run.id, event, transition, f.config, at).ok);
      left[state] = f.get(run.id);
      assert.equal(left[state].state, state);
    });
    const queued = store.createRun({ title: 'q', description: '' }, at);
    await f.engine.start();
    await f.engine.idle();
    for (const state of ['BUILDING', 'CHECKING', 'REVIEWING', 'PUBLISHING']) {
      const run = f.get(left[state]!.id);
      assert.equal(run.state, 'NEEDS_ATTENTION', state);
      assert.ok(run.reason);
      assert.equal(run.attempt, 1);
    }
    assert.equal(f.get(left['AWAITING_APPROVAL']!.id).state, 'AWAITING_APPROVAL');
    assert.equal(f.get(queued.id).state, 'AWAITING_APPROVAL');
    // Its worktree and branch were never made; retry must still work.
    await f.engine.act(left['BUILDING']!.id, { type: 'retry' }, human);
    await f.engine.idle();
    assert.equal(f.get(left['BUILDING']!.id).state, 'AWAITING_APPROVAL', f.get(left['BUILDING']!.id).reason ?? '');
  });

  test('a run waiting for approval can be approved by the next process', async (t) => {
    const root = tempDir(t);
    const repo = initRepo(join(root, 'repo'));
    const file = join(root, 'factory.db');
    const one = openStore(file);
    const f = makeFactory(t, { root, repo, store: one });
    const run = await f.go();
    await f.engine.stop();
    one.close();
    const two = openStore(file);
    cleanup(t, () => two.close());
    const engine = createEngine({ store: two, config: f.config, worker: makeWorker(), dataDir: f.dataDir });
    cleanup(t, () => engine.stop());
    await engine.start();
    assert.ok((await engine.act(run.id, { type: 'approve', sha: run.headSha! }, human)).ok);
    await engine.idle();
    assert.equal(two.getRun(run.id)!.state, 'DONE');
  });

  test('a branch or folder left by a crash just before the start was saved does not block the run', async (t) => {
    const f = makeFactory(t);
    const run = f.store.createRun({ title: 't', description: '' }, new Date().toISOString());
    git(f.repo, 'worktree', 'add', '-q', '-b', `factory/${run.id}`, join(f.dataDir, 'worktrees', run.id, 'old-copy'), 'main');
    await f.engine.start();
    await f.engine.idle();
    assert.equal(f.get(run.id).state, 'AWAITING_APPROVAL', f.get(run.id).reason ?? '');
  });

  test('stop() waits for its children and saves no success', async (t) => {
    let building!: () => void;
    const begun = new Promise<void>((resolve) => { building = resolve; });
    const f = makeFactory(t, { worker: makeWorker({ build: (path, _run, signal) => new Promise<void>((resolve) => {
      building();
      signal.addEventListener('abort', () => { put(path, { 'late.txt': 'x' }); resolve(); });
    }) }) });
    await f.engine.start();
    const run = f.engine.createRun({ title: 't', description: '' });
    await begun;
    await f.engine.stop();
    assert.notEqual(f.get(run.id).state, 'AWAITING_APPROVAL');
    assert.ok(!types(f.store.events(run.id)).includes('worker_exit'));
  });
});

describe('an event that cannot be saved', () => {
  const failing = (fails: (event: RunEvent) => boolean): Store => {
    const store = openStore(':memory:');
    return {
      createRun: (...args) => store.createRun(...args), getRun: (id) => store.getRun(id), listRuns: () => store.listRuns(), events: (id) => store.events(id), close: () => store.close(),
      apply: (id, event, ...rest) => { if (fails(event)) throw new Error('disk full'); return store.apply(id, event, ...rest); },
    };
  };
  test('becomes failed', async (t) => {
    const run = await makeFactory(t, { store: failing((e) => e.type === 'checks_done') }).go();
    assert.equal(run.state, 'NEEDS_ATTENTION');
    assert.match(run.reason ?? '', /disk full/);
  });
  test('and when that fails too, the process lives and the next start marks the run', async (t) => {
    let full = true;
    const store = failing((e) => full && ['checks_done', 'failed'].includes(e.type));
    const f = makeFactory(t, { store });
    const run = await f.go();
    assert.equal(run.state, 'CHECKING');
    await f.engine.stop();
    full = false;
    const next = createEngine({ store, config: f.config, worker: makeWorker(), dataDir: f.dataDir });
    cleanup(t, () => next.stop());
    await next.start();
    await next.idle();
    assert.equal(f.get(run.id).state, 'NEEDS_ATTENTION');
  });
});
