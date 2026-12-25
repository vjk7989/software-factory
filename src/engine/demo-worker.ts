import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Worker } from '../contract.ts';

export function demoWorker(): Worker {
  return {
    async build({ run, worktreePath }, signal) {
      signal.throwIfAborted();
      const folder = join(worktreePath, 'factory-demo');
      await mkdir(folder, { recursive: true });
      const text = `# ${run.title}\n\n${run.description}\n\nAttempt: ${run.attempt}\n\nFeedback: ${run.feedback ?? 'none'}\n`;
      await writeFile(join(folder, `${run.id}.md`), text);
      return { exitCode: 0, log: `wrote factory-demo/${run.id}.md` };
    },
    async review() {
      return { exitCode: 0, output: JSON.stringify({ summary: 'Demo review: nothing to report.', findings: [] }) };
    },
  };
}
