import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { run } from '../engine/process.ts';
import type { Places } from './detect.ts';
import type { ToolAdapter } from './tools/adapter.ts';

const quote = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/** Opens the maker's own sign-in command in a Terminal window. We see nothing of what happens there. */
export async function signIn(tool: ToolAdapter, path: string, open: string, places: Places): Promise<void> {
  const folder = join(places.dataDir, 'sign-in');
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${tool.id}.command`);
  const script = `#!/bin/sh
cd ${quote(places.home)}
PATH="$PATH":${quote(dirname(process.execPath))} exec ${[path, ...(tool.signInArgs ?? [])].map(quote).join(' ')}
`;
  writeFileSync(file, script);
  chmodSync(file, 0o700);
  const { exitCode } = await run([open, file], { cwd: folder, signal: AbortSignal.timeout(10_000) });
  if (exitCode !== 0) throw new Error('could not open a Terminal window');
}
