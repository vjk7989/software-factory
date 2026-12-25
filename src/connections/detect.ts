import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { run } from '../engine/process.ts';
import { claudeEnvNames } from './claude-env.ts';
import type { Ask, Sign, ToolAdapter } from './tools/adapter.ts';
import { unsupported } from './tools/claude.ts';

const VERSION_TIMEOUT_MS = 5000;
const STATUS_TIMEOUT_MS = 10_000;
const SHORT_ENV = [
  'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TERM',
  // Where a tool keeps its own sign-in, when the user moved it.
  'CLAUDE_CONFIG_DIR', 'CODEX_HOME',
];

export interface Places {
  dataDir: string;
  home: string;
  path: string;
}

export const installFolder = (places: Places, tool: ToolAdapter) => join(places.dataDir, 'tools', tool.id);

/** PATH without relative entries: those would be looked up inside the untrusted worktree. */
const searchPath = (path: string) => path.split(delimiter).filter(isAbsolute);

export function executable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

export function findProgram(name: string, places: Places): string | null {
  const folders = [
    ...searchPath(places.path),
    join(places.home, '.local/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(places.home, '.opencode/bin'),
  ];
  return folders.map((folder) => join(folder, name)).find(executable) ?? null;
}

export function findTool(tool: ToolAdapter, places: Places): string | null {
  const found = findProgram(tool.program, places);
  if (found || !tool.install) return found;
  const own = join(installFolder(places, tool), tool.install.bin);
  return executable(own) ? own : null;
}

/** The environment a tool is started with, before the adapter adds its own. It never holds a provider key. */
export function toolEnv(places: Places): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of SHORT_ENV) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  // Our own node last: codex and pi are node scripts.
  env.PATH = [...searchPath(places.path), dirname(process.execPath)].join(delimiter);
  env.HOME = places.home;
  return env;
}

/** First line of --version; null when it is slow or fails. */
export async function version(tool: ToolAdapter, path: string, places: Places, signal?: AbortSignal): Promise<string | null> {
  const timeout = AbortSignal.timeout(VERSION_TIMEOUT_MS);
  const result = await run([path, '--version'], {
    cwd: places.dataDir,
    replaceEnv: toolEnv(places),
    keepStdout: true,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  return result.exitCode === 0 ? result.stdout.trim().split('\n')[0]?.slice(0, 200) || null : null;
}

/** What the tool itself says. Only `Sign` leaves this function: the tool's output may name the account. */
export async function signInStatus(tool: ToolAdapter, path: string, places: Places, signal?: AbortSignal): Promise<Sign> {
  if (!tool.status) return { signIn: 'not-needed', billing: 'unknown' };
  // A way set by a variable would not reach the agent, and the tool would report the next one.
  const [variable] = tool.id === 'claude' ? claudeEnvNames(process.env) : [];
  if (variable) return unsupported(variable);
  const ask: Ask = (args) => {
    const timeout = AbortSignal.timeout(STATUS_TIMEOUT_MS);
    return run([path, ...args], {
      cwd: places.dataDir,
      replaceEnv: toolEnv(places),
      keepStdout: true,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  };
  const result = await ask(tool.status.args);
  const sign = tool.status.read(result.exitCode, result.stdout, result.log);
  return tool.status.confirm ? tool.status.confirm(sign, result.stdout, ask) : sign;
}
