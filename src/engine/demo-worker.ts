import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PinnedWorker, ToolUse, Worker } from '../contract.ts';

const USE: ToolUse = { tool: 'demo', version: null, billing: 'none', provider: null, model: null, usage: null };

export function demoWorker(): Worker {
  const pinned: PinnedWorker = {
    usesKey: false,
    runsCommands: false,
    async build({ run, worktreePath }, signal) {
      signal.throwIfAborted();
      const folder = join(worktreePath, 'factory-demo');
      await mkdir(folder, { recursive: true });
      const text = `# ${run.title}\n\n${run.description}\n\nAttempt: ${run.attempt}\n\nFeedback: ${run.feedback ?? 'none'}\n`;
      await writeFile(join(folder, `${run.id}.md`), text);
      return { exitCode: 0, log: `wrote factory-demo/${run.id}.md`, use: USE };
    },
    async review() {
      return { exitCode: 0, output: JSON.stringify({ summary: 'Demo review: nothing to report.', findings: [] }), use: USE };
    },
  };
  return { pin: () => pinned };
}
