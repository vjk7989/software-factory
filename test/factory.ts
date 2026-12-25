// For tests that need a whole factory.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { Engine, FactoryConfig, Run, RunEvent, RunState, Store, Worker } from '../src/contract.ts';
import { createConnections } from '../src/connections/connections.ts';
import { createEngine } from '../src/engine/engine.ts';
import { openStore } from '../src/store/store.ts';
import { cleanup, initRepo, makeConfig, makeWorker, tempDir } from './helpers.ts';

export interface Factory {
  root: string; repo: string; dataDir: string; store: Store; engine: Engine; config: FactoryConfig;
  /** Creates a run and waits until nothing more happens. */
  go(): Promise<Run>;
  get(id: string): Run;
  until(id: string, ...states: RunState[]): Promise<Run>;
  results(id: string): Extract<RunEvent, { type: 'checks_done' }>['results'];
  log(id: string, name?: string): string;
}

export function makeFactory(t: TestContext, options: {
  worker?: Worker; config?: Partial<FactoryConfig>; files?: Record<string, string | Buffer>; dataDir?: string; repo?: string; root?: string; store?: Store;
} = {}): Factory {
  const root = options.root ?? tempDir(t);
  const repo = options.repo ?? initRepo(join(root, 'repo'), options.files);
  const dataDir = options.dataDir ?? join(root, 'data');
  mkdirSync(dataDir, { recursive: true });
  const store = options.store ?? openStore(':memory:');
  const config = makeConfig(repo, options.config);
  const engine = createEngine({ store, config, worker: options.worker ?? makeWorker(), dataDir });
  cleanup(t, async () => { await engine.stop(); try { store.close(); } catch { /* closed by the test */ } });
  const get = (id: string) => store.getRun(id)!;
  const results = (id: string) => {
    const last = store.events(id).map((e) => e.event).findLast((e) => e.type === 'checks_done');
    if (!last) throw new Error(`no checks_done; ${JSON.stringify(get(id))}`);
    return last.results;
  };
  return {
    root, repo, dataDir, store, engine, config, get, results,
    async go() {
      await engine.start();
      const run = engine.createRun({ title: 'Do it', description: 'Please' });
      await engine.idle();
      return get(run.id);
    },
    until(id, ...states) {
      return new Promise((resolve, reject) => {
        const check = () => {
          if (!states.includes(get(id).state)) return;
          clearTimeout(timer);
          off();
          resolve(get(id));
        };
        const off = engine.subscribe(check);
        const timer = setTimeout(() => { off(); reject(new Error(`still ${get(id).state}, wanted ${states}: ${get(id).reason ?? get(id).feedback}`)); }, 60_000);
        check();
      });
    },
    log: (id, name) => (name ? results(id).filter((r) => r.name === name) : results(id)).map((r) => r.log).join('\n'),
  };
}

/** Connections that find no tool and no key, for tests of other things. */
export function noConnections(t: TestContext) {
  const dataDir = tempDir(t);
  return createConnections({ dataDir, home: dataDir, path: '', keychain: join(dataDir, 'none.keychain-db'), programs: { open: '/usr/bin/false', npm: '/usr/bin/false' } });
}
