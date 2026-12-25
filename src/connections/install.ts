import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { run } from '../engine/process.ts';
import { executable, installFolder, toolEnv } from './detect.ts';
import type { Places } from './detect.ts';
import type { ToolAdapter } from './tools/adapter.ts';

const TIMEOUT_MS = 5 * 60_000;
const ERROR_LINES = 15;
const VERSION_TIMEOUT_MS = 60_000;

/** Installs the pinned version into our own folder. Returns null, or the last lines of the failure. */
export async function install(tool: ToolAdapter, npm: string, places: Places): Promise<string | null> {
  if (!tool.install) throw new Error(`${tool.name} is not installed by us`);
  const { package: name, version, bin } = tool.install;
  const folder = installFolder(places, tool);
  const tools = dirname(folder);
  // Built beside its place and moved there only when it works: what is in place is never half an install.
  let temporary: string | undefined;
  try {
    mkdirSync(tools, { recursive: true });
    for (const name of readdirSync(tools)) {
      if (name.startsWith(`${tool.id}.tmp-`)) rmSync(join(tools, name), { recursive: true, force: true });
    }
    temporary = mkdtempSync(join(tools, `${tool.id}.tmp-`));
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    // No adapter needs an install script.
    const command = [npm, 'install', '--prefix', temporary, '--ignore-scripts', '--no-audit', '--no-fund', `${name}@${version}`];
    const env = toolEnv(places);
    let { exitCode, log } = await run(command, { cwd: temporary, replaceEnv: env, signal: timeout });
    const program = join(temporary, bin);
    // A package that expects its install script to set the mode arrives without it.
    if (exitCode === 0 && existsSync(program)) chmodSync(program, 0o755);
    let reason = timeout.aborted ? 'npm took more than 5 minutes' : '';
    if (exitCode === 0 && !executable(program)) reason = `npm did not produce ${bin}`;
    else if (exitCode === 0) {
      // A new program's first start is slow on macOS.
      const signal = AbortSignal.timeout(VERSION_TIMEOUT_MS);
      const works = await run([program, '--version'], { cwd: temporary, replaceEnv: env, signal });
      if (works.exitCode === 0) {
        rmSync(folder, { recursive: true, force: true });
        renameSync(temporary, folder);
        return null;
      }
      log = works.log;
      reason = `${tool.name} was installed but does not start`;
    }
    return [...log.trim().split('\n').slice(-ERROR_LINES), reason].join('\n').trim() || 'npm could not be run';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  } finally {
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  }
}
