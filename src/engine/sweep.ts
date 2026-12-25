/**
 * Ends what a stage's processes left running outside their process group (SPEC.md, "Known limits of
 * codex"). A process is the stage's if it carries the stage's marker in its environment, or works in one
 * of the stage's own folders: macOS does not show the environment of its own programs (`sleep`, `sh`).
 * Best effort: one that does neither is not found. Pids are killed straight after they are listed, so
 * there is next to no time for one to be given to another process.
 */
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { sep } from 'node:path';
import { run } from './process.ts';
import type { ProcessOptions, ProcessResult } from './process.ts';

export const MARKER = 'FACTORY_STAGE';
export const newMarker = (): string => randomUUID();

const ROUNDS = 3;

async function list(command: string[]): Promise<string> {
  const options = { cwd: '/', replaceEnv: {}, keepStdout: true, signal: AbortSignal.timeout(10_000) };
  return (await run(command, options)).stdout;
}

async function leftovers(marker: string, folders: string[]): Promise<number[]> {
  const [environments, directories] = await Promise.all([
    list(['/bin/ps', '-axEww', '-o', 'pid=,command=']),
    list(['/usr/sbin/lsof', '-a', '-n', '-P', '-w', '-u', String(process.getuid?.()), '-d', 'cwd', '-Fpn']),
  ]);
  const found = new Set<number>();
  for (const line of environments.split('\n')) {
    if (line.includes(` ${MARKER}=${marker}`)) found.add(parseInt(line, 10));
  }
  let pid = 0;
  for (const line of directories.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n') && folders.some((folder) => `${line.slice(1)}${sep}`.startsWith(folder + sep))) {
      found.add(pid);
    }
  }
  found.delete(process.pid);
  return [...found].filter((id) => id > 1);
}

/** `run`, then nothing of it left. `folders` are the stage's alone and must exist. */
export async function runStage(
  command: string[],
  options: ProcessOptions & { replaceEnv: Record<string, string> },
  stage: { marker: string; folders: string[] },
): Promise<ProcessResult> {
  const folders = stage.folders.map((folder) => realpathSync.native(folder));
  const result = await run(command, { ...options, replaceEnv: { ...options.replaceEnv, [MARKER]: stage.marker } });
  for (let round = 0; round < ROUNDS; round++) {
    const found = await leftovers(stage.marker, folders);
    if (found.length === 0) break;
    for (const pid of found) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }
  }
  return result;
}
