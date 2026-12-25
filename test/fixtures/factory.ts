// A factory in its own process, for the tests that kill it. Argument: JSON { config, dataDir, claude? }.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createConnections } from '../../src/connections/connections.ts';
import { writeSelection } from '../../src/connections/selection.ts';
import { createEngine } from '../../src/engine/engine.ts';
import { demoWorker } from '../../src/engine/demo-worker.ts';
import { openStore } from '../../src/store/store.ts';

const { config, dataDir, claude } = JSON.parse(process.argv[2]!);

/** The Connections worker with `claude` chosen, the program at `claude` standing in for the CLI. */
function standIn(claude: string) {
  const bin = join(dataDir, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    join(bin, 'claude'),
    `#!/bin/sh\ncase "$1" in --version) echo 1;; auth) echo '{"loggedIn":true}';; *) exec '${claude}' "$@";; esac\n`,
    { mode: 0o755 },
  );
  const connections = createConnections({ dataDir, home: dataDir, path: `${bin}:/usr/bin:/bin` });
  writeSelection(dataDir, { tool: 'claude', auth: 'own', provider: null, model: null });
  return connections.worker();
}

const engine = createEngine({ store: openStore(':memory:'), config, dataDir, worker: claude ? standIn(claude) : demoWorker() });
await engine.start();
engine.createRun({ title: 'one', description: '' });
engine.createRun({ title: 'two', description: '' });
setInterval(() => {}, 1000);
