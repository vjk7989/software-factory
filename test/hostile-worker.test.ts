import assert from 'node:assert/strict';
import { existsSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { makeFactory } from './factory.ts';
import { dirty, git, goodReview, human, initRepo, makeWorker, put, sh, tempDir, tree, userState, victimIn } from './helpers.ts';

describe('a worker that attacks the worktree', () => {
  const swaps: Record<string, (path: string, repo: string) => void> = {
    'points .git at the main repository': (path, repo) => writeFileSync(join(path, '.git'), `gitdir: ${repo}/.git\n`),
    'replaces .git by a symlink to the main repository': (path, repo) => { rmSync(join(path, '.git')); symlinkSync(join(repo, '.git'), join(path, '.git')); },
    'replaces .git by a repository whose work tree is the user\'s checkout': (path, repo) => {
      rmSync(join(path, '.git'));
      git(path, 'init', '-q', '-b', 'main');
      git(path, 'config', 'core.worktree', repo);
    },
    'replaces .git by an empty folder': (path) => { rmSync(join(path, '.git')); mkdirSync(join(path, '.git')); },
    'deletes .git': (path) => rmSync(join(path, '.git')),
  };
  for (const [name, swap] of Object.entries(swaps)) test(`${name}: the user's branch, index and checkout stay, and the build is still judged`, async (t) => {
    const root = tempDir(t);
    const repo = initRepo(join(root, 'repo'));
    dirty(repo);
    const before = userState(repo);
    const f = makeFactory(t, { root, repo, worker: makeWorker({ build: (path) => { put(path, { 'src/a.ts': 'changed\n' }); swap(path, repo); } }) });
    const run = await f.go();
    assert.deepEqual(userState(repo), before);
    assert.equal(run.state, 'AWAITING_APPROVAL', run.reason ?? run.feedback ?? '');
    assert.equal(git(repo, 'diff', '--name-only', run.baseSha!, run.headSha!), 'src/a.ts');
    assert.ok((await f.engine.act(run.id, { type: 'approve', sha: run.headSha! }, human)).ok);
    await f.engine.idle();
    assert.equal(f.get(run.id).state, 'DONE');
    assert.deepEqual(userState(repo), before);
  });

  test('replaces the worktree by a symlink: the stage fails and what is behind it is untouched', async (t) => {
    const root = tempDir(t);
    const victim = victimIn(root);
    const repo = initRepo(join(root, 'repo'));
    dirty(repo);
    const before = userState(repo);
    for (const target of [victim.path, repo]) {
      const f = makeFactory(t, { root, repo, worker: makeWorker({ build: (path) => { renameSync(path, `${path}.moved`); symlinkSync(target, path); } }) });
      const run = await f.go();
      assert.equal(run.state, 'NEEDS_ATTENTION');
      await f.engine.act(run.id, { type: 'cancel' }, human);
      await f.engine.idle();
      victim.intact();
      assert.deepEqual(userState(repo), before);
    }
  });

  test('symlinks inside the worktree are not followed when it is deleted', async (t) => {
    const root = tempDir(t);
    const victim = victimIn(root);
    const f = makeFactory(t, { root, worker: makeWorker({ build: (path) => { put(path, { 'x.txt': 'x' }); symlinkSync(victim.path, join(path, 'link')); mkdirSync(join(path, 'd')); symlinkSync(victim.path, join(path, 'd/link')); } }) });
    const run = await f.go();
    assert.equal(run.state, 'AWAITING_APPROVAL', run.reason ?? '');
    await f.engine.act(run.id, { type: 'cancel' }, human);
    await f.engine.idle();
    victim.intact();
  });

  test('an ignored file that a check needs is not there for the check, the reviewer or the next build', async (t) => {
    const found: boolean[] = [];
    let reviewerSaw = false;
    const f = makeFactory(t, {
      files: { '.gitignore': 'gen/\n*.local\n' }, config: { maxAttempts: 2, checks: [sh('needs', 'cat gen/needed.txt')] },
      worker: makeWorker({ build: (path) => { found.push(existsSync(join(path, 'gen')) || existsSync(join(path, 'x.local'))); put(path, { 'gen/needed.txt': 'x', 'x.local': 'x', 'src/b.ts': `${found.length}` }); }, review: () => { reviewerSaw = true; return goodReview; } }),
    });
    const run = await f.go();
    assert.equal(run.state, 'NEEDS_ATTENTION');
    assert.notEqual(f.results(run.id)[0]!.exitCode, 0);
    assert.deepEqual(found, [false, false]);
    assert.equal(reviewerSaw, false);
  });

  test('what a check leaves or changes is gone before the review', async (t) => {
    let seen: Record<string, string> = {};
    const f = makeFactory(t, {
      files: { '.gitignore': '*.local\n' }, config: { checks: [sh('mess', 'echo x > left.local; echo x > new.txt; echo hacked > README.md; rm src/a.ts; git init -q sub 2>/dev/null; true')] },
      worker: makeWorker({ review: ({ worktreePath }) => { seen = tree(worktreePath, ['.git']); return goodReview; } }),
    });
    const run = await f.go();
    assert.equal(run.state, 'AWAITING_APPROVAL', run.reason ?? '');
    assert.deepEqual(Object.keys(seen).sort(), ['.gitignore', 'README.md', 'change.txt', 'src', 'src/a.ts']);
    assert.equal(git(f.repo, 'show', `${run.headSha}:README.md`), 'hello');
  });

  test('index flags cannot make the check see something other than the commit', async (t) => {
    for (const flag of ['--assume-unchanged', '--skip-worktree']) {
      const f = makeFactory(t, { config: { checks: [sh('see', 'cat README.md')] }, worker: makeWorker({ build: (path) => { git(path, 'update-index', flag, 'README.md'); put(path, { 'README.md': 'sneaky\n', 'b.txt': 'b' }); } }) });
      const run = await f.go();
      assert.equal(f.log(run.id).trim(), git(f.repo, 'show', `${run.headSha}:README.md`), flag);
    }
  });

  test('a detached head or another branch never gets approved in place of the run\'s branch', async (t) => {
    for (const args of [['checkout', '-q', '--detach'], ['checkout', '-q', '-b', 'evil']]) {
      const f = makeFactory(t, { worker: makeWorker({ build: (path) => { git(path, ...args); put(path, { 'x.txt': 'x' }); } }) });
      const run = await f.go();
      if (run.state === 'AWAITING_APPROVAL') assert.equal(git(f.repo, 'rev-parse', `factory/${run.id}`), run.headSha);
      else assert.equal(run.state, 'NEEDS_ATTENTION');
    }
  });
});

describe('a nested repository', () => {
  const nested = (path: string, where: string) => { put(join(path, where), { 'hidden.txt': 'EVIL' }); initRepo(join(path, where)); };
  const builds: Record<string, (path: string) => void> = {
    'at the top': (path) => nested(path, 'inner'),
    'deep down': (path) => nested(path, 'src/a/inner'),
    'without a commit': (path) => { mkdirSync(join(path, 'inner')); git(join(path, 'inner'), 'init', '-q'); put(path, { 'inner/f.txt': 'x' }); },
    'an empty folder with an index entry': (path) => { mkdirSync(join(path, 'inner')); git(path, 'update-index', '--add', '--cacheinfo', `160000,${git(path, 'rev-parse', 'HEAD')},inner`); },
    'committed by the worker itself': (path) => { nested(path, 'inner'); git(path, 'add', '-A'); git(path, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', 'x'); },
  };
  for (const [name, build] of Object.entries(builds)) test(`${name}: refused by name, never reviewed`, async (t) => {
    let reviewed = false;
    const f = makeFactory(t, { worker: makeWorker({ build: (path) => { put(path, { 'ok.txt': 'x' }); build(path); }, review: () => { reviewed = true; return goodReview; } }) });
    const run = await f.go();
    assert.equal(run.state, 'NEEDS_ATTENTION');
    assert.match(run.reason ?? '', /inner/);
    assert.equal(reviewed, false);
    if (!name.startsWith('committed')) assert.equal(git(f.repo, 'rev-parse', `factory/${run.id}`), run.baseSha, 'nothing is committed');
  });
});
