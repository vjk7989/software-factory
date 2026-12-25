import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claudeEnvNames } from './connections/claude-env.ts';
import { createConnections } from './connections/connections.ts';
import { parseConfig } from './core/guards.ts';
import { createEngine } from './engine/engine.ts';
import { git, revParse } from './engine/git.ts';
import { createServer } from './server/server.ts';
import { openStore } from './store/store.ts';

// Checks can read this process's environment, and the sandbox cannot stop that (SPEC.md, "No secret
// in a process a check can look at"). So start again, in place, with only these.
const KEEP = [
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TERM', 'TMPDIR',
  'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'PORT',
];
const claudeNames = claudeEnvNames(process.env);
if (claudeNames.length > 0) process.env.FACTORY_CLAUDE_ENV = claudeNames.join(',');
else delete process.env.FACTORY_CLAUDE_ENV;
const extra = Object.keys(process.env).filter((name) => !KEEP.includes(name) && !name.startsWith('FACTORY_') && name !== '__CF_USER_TEXT_ENCODING');
if (extra.length > 0 && process.execve) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !extra.includes(name)));
  process.execve(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], clean);
}

function fail(message: string): never {
  console.error(`factory: ${message}`);
  process.exit(1);
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Checks run only inside the macOS sandbox.
if (process.platform !== 'darwin') fail(`this factory runs on macOS only, not ${process.platform}`);

const configFile = process.env.FACTORY_CONFIG;
if (!configFile) fail('set FACTORY_CONFIG to the path of a JSON config file');

let raw: unknown;
try {
  raw = JSON.parse(readFileSync(configFile, 'utf8'));
} catch (error) {
  fail(`cannot read config ${configFile}: ${message(error)}`);
}
const parsed = parseConfig(raw);
if (!parsed.ok) fail(`bad config ${configFile}: ${parsed.error}`);
const config = parsed.config;

const port = Number(process.env.PORT || 4300);
if (!Number.isInteger(port) || port < 0 || port > 65535) fail(`bad PORT: ${process.env.PORT}`);

// Without a readable base branch every run would sit in QUEUED.
if (!statSync(config.repoPath, { throwIfNoEntry: false })?.isDirectory()) {
  fail(`repoPath is not a folder: ${config.repoPath}`);
}
const where = await git(
  config.repoPath, 'rev-parse', '--is-inside-work-tree', '--is-bare-repository', '--absolute-git-dir', '--show-prefix',
).catch((error) => fail(`repoPath is not a git repository: ${config.repoPath} (${message(error)})`));
// git names files from the top folder, so protected paths would silently miss from below it.
const [inWorkTree, bare, gitDir = '', prefix] = where.split('\n');
const atTop =
  inWorkTree === 'true' ? prefix === ''
  : bare === 'true' && realpathSync.native(gitDir) === realpathSync.native(config.repoPath);
if (!atTop) fail(`repoPath must be the top folder of its repository: ${config.repoPath}`);
await revParse(config.repoPath, `refs/heads/${config.baseBranch}`).catch(() =>
  fail(`baseBranch "${config.baseBranch}" is not a branch with a commit in ${config.repoPath}`),
);

try {
  const dataDir = resolve(process.env.FACTORY_DATA || '.data');
  mkdirSync(dataDir, { recursive: true });
  const store = openStore(join(dataDir, 'factory.db'));
  const connections = createConnections({ dataDir });
  const engine = createEngine({ store, config, worker: connections.worker(), dataDir });
  const webDir = fileURLToPath(new URL('../web/dist', import.meta.url));
  // Kept in memory only: whoever started the service reads it from the line printed below.
  const token = randomBytes(32).toString('hex');
  const server = createServer({ engine, store, config, connections, webDir, token });

  // Listen before starting the engine: a taken port usually means another factory owns these runs.
  await new Promise<void>((done, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', done);
  });

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    server.close();
    server.closeAllConnections();
    try {
      await engine.stop();
      store.close();
      process.exit(0);
    } catch (error) {
      fail(`error while stopping: ${message(error)}`);
    }
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  // The app that started us holds our stdin open, so we never outlive it.
  if (process.env.FACTORY_PARENT === '1') process.stdin.on('error', stop).on('close', stop).resume();

  await engine.start();
  const address = server.address();
  const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : port}`;
  process.stdout.write(`${JSON.stringify({ factory: 1, url, token })}\n`);
} catch (error) {
  fail(message(error));
}
