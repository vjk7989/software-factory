// A factory in its own process, for the tests that kill it. Argument: JSON { config, dataDir, claude? }.
import { createEngine } from '../../src/engine/engine.ts';
import { claudeWorker } from '../../src/engine/claude-worker.ts';
import { demoWorker } from '../../src/engine/demo-worker.ts';
import { openStore } from '../../src/store/store.ts';

const { config, dataDir, claude } = JSON.parse(process.argv[2]!);
const engine = createEngine({ store: openStore(':memory:'), config, dataDir, worker: claude ? claudeWorker(claude) : demoWorker() });
await engine.start();
engine.createRun({ title: 'one', description: '' });
engine.createRun({ title: 'two', description: '' });
setInterval(() => {}, 1000);
