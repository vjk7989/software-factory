import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { basename, join, sep } from 'node:path';
import { run } from './process.ts';

/** Characters of diff that are reviewed or shown. */
export const DIFF_LIMIT = 1_000_000;
const TIMEOUT_MS = 120_000;

const identity = {
  GIT_AUTHOR_NAME: 'Factory',
  GIT_AUTHOR_EMAIL: 'factory@localhost',
  GIT_COMMITTER_NAME: 'Factory',
  GIT_COMMITTER_EMAIL: 'factory@localhost',
  GIT_TERMINAL_PROMPT: '0',
};

function exec(cwd: string, args: string[], signal?: AbortSignal, maxStdout?: number) {
  // fsmonitor is a program named in config; git must not start one for the factory.
  const command = ['git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'commit.gpgsign=false', ...args];
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const either = signal ? AbortSignal.any([signal, timeout]) : timeout;
  return run(command, { cwd, env: identity, keepStdout: true, maxStdout, signal: either });
}

async function must(cwd: string, args: string[], signal?: AbortSignal): Promise<string> {
  const result = await exec(cwd, args, signal);
  if (result.exitCode !== 0) {
    const name = args.find((arg) => !arg.startsWith('--git-dir=') && !arg.startsWith('--work-tree='));
    throw new Error(`git ${name} failed: ${result.log.trim()}`);
  }
  return result.stdout;
}

export function git(cwd: string, ...args: string[]): Promise<string> {
  return must(cwd, args);
}

export async function revParse(cwd: string, ref: string, signal?: AbortSignal): Promise<string> {
  return (await must(cwd, ['rev-parse', '--verify', `${ref}^{commit}`], signal)).trim();
}

/** `cut`: the diff was longer than DIFF_LIMIT and `text` is only its start. */
export async function diff(repo: string, from: string, to: string, signal?: AbortSignal): Promise<{ text: string; cut: boolean }> {
  const args = ['diff', '--text', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames'];
  args.push('--ignore-submodules=none', '--submodule=short', from, to, '--');
  const result = await exec(repo, args, signal, DIFF_LIMIT);
  if (result.exitCode !== 0 && !result.overflow) throw new Error(`git diff failed: ${result.log.trim()}`);
  return { text: result.stdout, cut: result.overflow };
}

export async function changedFiles(repo: string, from: string, to: string, signal?: AbortSignal): Promise<string[]> {
  const args = ['diff', '--name-only', '-z', '--no-renames', '--ignore-submodules=none', from, to, '--'];
  return (await must(repo, args, signal)).split('\0').filter(Boolean);
}

function assertFolderOrMissing(path: string): void {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new Error(`worktree path is not a real folder: ${path}`);
}

/**
 * Options for git in a worktree. The worktree is untrusted, its `.git` file included,
 * so git is told where everything is and never discovers it.
 */
async function inWorktree(repo: string, path: string, signal?: AbortSignal): Promise<string[]> {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`worktree path is not a real folder: ${path}`);
  }
  const common = (await must(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'], signal)).replace(/\n$/, '');
  return [`--git-dir=${join(common, 'worktrees', basename(path))}`, `--work-tree=${path}`];
}

export async function headSha(repo: string, path: string, signal?: AbortSignal): Promise<string> {
  const at = await inWorktree(repo, path, signal);
  return (await must(path, [...at, 'rev-parse', '--verify', 'HEAD^{commit}'], signal)).trim();
}

/**
 * Commits what the build left. The copy must still be on `branch`, and nothing since `baseSha`
 * may have added a nested repository.
 */
export async function commitAll(
  repo: string,
  path: string,
  message: string,
  { branch, baseSha }: { branch: string; baseSha: string },
  signal?: AbortSignal,
): Promise<void> {
  const at = await inWorktree(repo, path, signal);
  // Fails with no output when HEAD is detached.
  const head = await exec(path, [...at, 'symbolic-ref', '-q', 'HEAD'], signal);
  if (head.stdout.trim() !== `refs/heads/${branch}`) throw new Error(`the build left the branch ${branch}`);
  await must(path, [...at, 'add', '-A'], signal);
  // Against baseSha, not HEAD: a worker may have committed by itself.
  const raw = await must(path, [...at, 'diff', '--cached', '--raw', '-z', '--no-renames', '--ignore-submodules=none', baseSha, '--'], signal);
  // Pairs of ":oldmode newmode oldsha newsha status" and path.
  const fields = raw.split('\0');
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (fields[i]?.split(' ')[1] === '160000') {
      throw new Error(`the build added a nested git repository: ${fields[i + 1]}`);
    }
  }
  const staged = await exec(path, [...at, 'diff', '--cached', '--quiet', '--ignore-submodules=none', 'HEAD', '--'], signal);
  if (staged.exitCode !== 0) await must(path, [...at, 'commit', '-q', '-m', message], signal);
}

/** Removes a folder and what is in it. Symlinks are removed, never followed. */
export async function deleteFolder(path: string): Promise<void> {
  try {
    await rm(path, { recursive: true, force: true });
  } catch {
    // A check can leave behind file flags, ACLs or folders without write permission.
    await run(['/usr/bin/chflags', '-R', '-P', '0', path], { cwd: '/' });
    await run(['/bin/chmod', '-R', '-P', '-N', path], { cwd: '/' });
    await run(['/bin/chmod', '-R', '-P', 'u+rwX', path], { cwd: '/' });
    await rm(path, { recursive: true, force: true });
  }
}

/** Fails when nothing is registered at the path, which is fine. */
async function unregister(repo: string, path: string): Promise<void> {
  await exec(repo, ['worktree', 'remove', '-f', '-f', path]);
}

/**
 * A new copy at a random path inside the run's folder, never used again; the name is also git's
 * name for the worktree. With `branch` it is on that branch, created from `baseSha` the first
 * time; with `sha` it is detached there.
 */
export async function addCopy(
  repo: string,
  runFolder: string,
  at: { branch: string; baseSha: string } | { sha: string },
  signal?: AbortSignal,
): Promise<string> {
  assertFolderOrMissing(runFolder);
  mkdirSync(runFolder, { recursive: true });
  const path = join(runFolder, randomUUID());
  let target: string[];
  if ('sha' in at) {
    target = ['--detach', path, at.sha];
  } else {
    const known = await exec(repo, ['show-ref', '--verify', '--quiet', `refs/heads/${at.branch}`], signal);
    // -f: an earlier copy that could not be deleted may still hold the branch.
    target = known.exitCode === 0 ? ['-f', path, at.branch] : ['-b', at.branch, path, at.baseSha];
  }
  await must(repo, ['worktree', 'add', '-q', ...target], signal);
  return path;
}

/** Deletes one copy. Never fails a stage: what stays is tried again when the run ends. */
export async function removeCopy(repo: string, path: string): Promise<void> {
  try {
    await deleteFolder(path);
    await unregister(repo, path);
  } catch (error) {
    console.error(`factory: could not delete ${path}:`, error);
  }
}

/** Deletes the run's folder and whatever copies are left in it. Does nothing when it is not there. */
export async function removeRunFolder(repo: string, path: string): Promise<void> {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return;
  const copies = stat.isDirectory() ? readdirSync(path) : [];
  await deleteFolder(path);
  for (const name of copies) await unregister(repo, join(path, name));
}

/** Unregisters copies below `folder` that are gone, after a crash. Not `worktree prune`: that would also drop the user's own. */
export async function forgetLostCopies(repo: string, folder: string): Promise<void> {
  const root = realpathSync(folder) + sep;
  for (const line of (await must(repo, ['worktree', 'list', '--porcelain', '-z'])).split('\0')) {
    if (!line.startsWith('worktree ')) continue;
    const path = line.slice('worktree '.length);
    if ((path.startsWith(root) || path.startsWith(folder + sep)) && !existsSync(path)) await unregister(repo, path);
  }
}
