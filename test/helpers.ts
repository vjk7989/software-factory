// For every test. Loads no module of the factory (types only), so that tests of the pure parts depend on nothing else.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { Actor, CheckConfig, FactoryConfig, PinnedWorker, Run, StoredEvent, Worker, WorkerInput } from '../src/contract.ts';

export const human: Actor = { kind: 'human', name: 'tester' };
export const system: Actor = { kind: 'system', name: 'factory' };
export const node = process.execPath;

/** Runs `undo` after the test, newest first, also when an earlier one throws. */
const undos = new WeakMap<TestContext, (() => unknown)[]>();
export function cleanup(t: TestContext, undo: () => unknown): void {
  let list = undos.get(t);
  if (!list) {
    list = [];
    undos.set(t, list);
    t.after(async () => {
      const errors: unknown[] = [];
      for (const step of list!.reverse()) {
        try { await step(); } catch (error) { errors.push(error); }
      }
      if (errors.length) throw errors[0];
    });
  }
  list.push(undo);
}

/** A temporary folder. Not resolved: on macOS it lies behind the /var symlink, as a user's could. */
export function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'factory-test-'));
  cleanup(t, () => {
    try { rmSync(dir, { recursive: true }); } catch {
      spawnSync('/usr/bin/chflags', ['-RP', '0', dir]);
      spawnSync('/bin/chmod', ['-RP', 'u+rwx', dir]);
      rmSync(dir, { recursive: true, force: true });
    }
  });
  return dir;
}

const gitEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[name];
  return env;
};
/** git as the user, or as a hostile worker, would call it. */
export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1e8 }).trim();
}

export function put(root: string, files: Record<string, string | Buffer>): void {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
}

export function initRepo(path: string, files: Record<string, string | Buffer> = {}): string {
  mkdirSync(path, { recursive: true });
  git(path, 'init', '-q', '-b', 'main');
  git(path, 'config', 'user.name', 'User');
  git(path, 'config', 'user.email', 'user@example.com');
  put(path, { 'README.md': 'hello\n', 'src/a.ts': 'export const a = 1;\n', ...files });
  git(path, 'add', '-A');
  git(path, 'commit', '-q', '-m', 'first');
  return path;
}

/** Leaves the user's checkout as a user would: one staged, one unstaged and one untracked change. */
export function dirty(repo: string): void {
  put(repo, { 'staged.txt': 'staged\n' });
  git(repo, 'add', 'staged.txt');
  put(repo, { 'README.md': 'hello, edited by the user\n', 'untracked.txt': 'mine\n' });
}

export function tree(root: string, skip: string[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    for (const name of readdirSync(join(root, rel)).sort()) {
      const path = rel ? `${rel}/${name}` : name;
      if (skip.includes(path)) continue;
      const stat = lstatSync(join(root, path));
      if (stat.isSymbolicLink()) out[path] = `-> ${readlinkSync(join(root, path))}`;
      else if (stat.isDirectory()) { out[path] = 'dir'; walk(path); }
      else if (stat.isFile()) out[path] = createHash('sha256').update(readFileSync(join(root, path))).digest('hex');
      else out[path] = 'special';
    }
  };
  walk('');
  return out;
}

/** Everything of the user's that the factory must not change. */
export function userState(repo: string) {
  const file = (name: string) => (existsSync(join(repo, '.git', name)) ? readFileSync(join(repo, '.git', name)).toString('base64') : null);
  return {
    head: file('HEAD'),
    index: git(repo, 'ls-files', '--stage'),
    config: file('config'),
    refs: git(repo, 'for-each-ref', '--format=%(refname) %(objectname)').split('\n').filter((line) => !line.startsWith('refs/heads/factory/')),
    status: git(repo, '--no-optional-locks', 'status', '--porcelain'),
    files: tree(repo, ['.git']),
  };
}

export const passing: CheckConfig = { name: 'pass', command: [node, '-e', '0'] };
export const js = (name: string, code: string, ...args: string[]): CheckConfig => ({ name, command: [node, '-e', code, ...args] });
export const sh = (name: string, code: string, ...args: string[]): CheckConfig => ({ name, command: ['sh', '-c', code, 'sh', ...args] });

export function makeConfig(repoPath: string, overrides: Partial<FactoryConfig> = {}): FactoryConfig {
  return {
    repoPath, baseBranch: 'main', checks: [passing], protectedPaths: [], maxAttempts: 1,
    maxActiveRuns: 2, stageTimeoutMs: 120_000, ...overrides,
  };
}

export const goodReview = JSON.stringify({ summary: 'fine', findings: [] });
export function makeWorker(parts: {
  build?: (path: string, run: Run, signal: AbortSignal) => unknown;
  review?: (input: { run: Run; worktreePath: string; diff: string }, signal: AbortSignal) => string | Promise<string>;
} = {}): Worker {
  return pinned({
    async build({ run, worktreePath }, signal) {
      if (parts.build) await parts.build(worktreePath, run, signal);
      else put(worktreePath, { 'change.txt': `attempt ${run.attempt}\n` });
      return { exitCode: 0, log: '' };
    },
    async review(input, signal) {
      return { exitCode: 0, output: parts.review ? await parts.review(input, signal) : goodReview };
    },
  });
}

type Build = Omit<Awaited<ReturnType<PinnedWorker['build']>>, 'use'>;
type Reviewed = Omit<Awaited<ReturnType<PinnedWorker['review']>>, 'use'>;
/** A worker that always pins the same thing. `flags` is asked at each pin. */
export function pinned(parts: {
  build: (input: WorkerInput, signal: AbortSignal) => Promise<Build>;
  review: (input: WorkerInput & { diff: string }, signal: AbortSignal) => Promise<Reviewed>;
}, flags: () => { usesKey: boolean; runsCommands?: boolean } = () => ({ usesKey: false })): Worker {
  return { pin: () => ({
    runsCommands: false,
    ...flags(),
    build: async (input, signal) => ({ ...(await parts.build(input, signal)), use: null }),
    review: async (input, signal) => ({ ...(await parts.review(input, signal)), use: null }),
  }) };
}

export const types = (events: StoredEvent[]) => events.filter((e) => e.accepted).map((e) => e.event.type);

/** Polls: only for things that give no event, such as another process ending. */
export async function eventually<T>(what: string, ms: number, probe: () => T | Promise<T>): Promise<NonNullable<T>> {
  const end = performance.now() + ms;
  for (;;) {
    const value = await probe();
    if (value) return value as NonNullable<T>;
    if (performance.now() > end) throw new Error(`not within ${ms} ms: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

let markers = 0;
/** A word to pass as an argument, so that the process can be found from outside. Kills what is left after the test. */
export function marker(t: TestContext): string {
  const word = `factorytest${process.pid}x${markers++}x`;
  cleanup(t, () => { for (const pid of withMarker(word)) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } });
  return word;
}
export function processes(): { pid: number; ppid: number; command: string }[] {
  return execFileSync('/bin/ps', ['-axww', '-o', 'pid=,ppid=,stat=,command='], { encoding: 'utf8', maxBuffer: 1e8 }).split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    return m && !m[3]!.startsWith('Z') ? [{ pid: Number(m[1]), ppid: Number(m[2]), command: m[4]! }] : [];
  });
}
export const withMarker = (word: string) => processes().filter((p) => p.command.includes(word) && p.pid !== process.pid).map((p) => p.pid);
export function descendants(root: number): number[] {
  const all = processes();
  const found = [root];
  for (const pid of found) for (const p of all) if (p.ppid === pid && !found.includes(p.pid)) found.push(p.pid);
  return found.slice(1);
}
export const alive = (pid: number) => processes().some((p) => p.pid === pid);

export async function freePort(): Promise<number> {
  const server = createNetServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export function script(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  chmodSync(path, 0o755);
  return path;
}

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value); }
  return value;
}

/** A folder outside the worktree that must come through unharmed. */
export function victimIn(root: string) {
  const path = join(root, 'victim');
  put(path, { 'keep.txt': 'precious\n', 'deep/keep.txt': 'precious too\n' });
  const before = tree(path);
  return { path, intact: () => assert.deepEqual(tree(path), before) };
}
