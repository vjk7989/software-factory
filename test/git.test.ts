import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { addCopy, forgetLostCopies } from '../src/engine/git.ts';
import { git, initRepo, tempDir } from './helpers.ts';

test('after a crash, copies of ours that are gone are unregistered; live ones and the user\'s own stay', async (t) => {
  const root = tempDir(t);
  const repo = initRepo(join(root, 'repo'));
  const folder = join(root, 'worktrees');
  mkdirSync(folder);
  const baseSha = String(git(repo, 'rev-parse', 'HEAD')).trim();
  const lost = await addCopy(repo, join(folder, 'one'), { branch: 'factory/one', baseSha });
  const live = await addCopy(repo, join(folder, 'two'), { sha: baseSha });
  const users = join(root, 'unplugged');
  git(repo, 'worktree', 'add', '-q', '-b', 'users', users);
  rmSync(lost, { recursive: true });
  rmSync(users, { recursive: true });
  await forgetLostCopies(repo, folder);
  const list = String(git(repo, 'worktree', 'list', '--porcelain'));
  assert.ok(!list.includes(lost), list);
  assert.ok(list.includes(live) && list.includes(users), list);
  git(repo, 'branch', '-D', 'factory/one');
});
