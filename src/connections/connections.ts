import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import type { Connections, ProviderId, ToolId, ToolStatus, Worker } from '../contract.ts';
import { findProgram, findTool, installFolder, signInStatus, version } from './detect.ts';
import type { Places } from './detect.ts';
import { install as runInstall } from './install.ts';
import { openKeychain } from './keychain.ts';
import { parseSelection, readSelection, writeSelection } from './selection.ts';
import { signIn as openSignIn } from './signin.ts';
import type { Sign, ToolAdapter } from './tools/adapter.ts';
import { claude } from './tools/claude.ts';
import { codex } from './tools/codex.ts';
import { opencode } from './tools/opencode.ts';
import { pi } from './tools/pi.ts';
import { connectedWorker } from './worker.ts';

const TOOLS: ToolAdapter[] = [claude, codex, opencode, pi];
const PROVIDERS: { id: ProviderId; name: string }[] = [
  { id: 'anthropic', name: 'Anthropic' },
  { id: 'openai', name: 'OpenAI' },
  { id: 'openrouter', name: 'OpenRouter' },
];
const KEY = /^[\x21-\x7e]{8,512}$/;

/** A refusal the server can answer with: its status and a message that is safe to show. */
export class ConnectionsError extends Error {
  status: 400 | 409;
  constructor(status: 400 | 409, message: string) {
    super(message);
    this.status = status;
  }
}

export interface ConnectionsOptions {
  dataDir: string;
  home?: string;
  path?: string;
  /** A keychain file instead of the login Keychain. */
  keychain?: string;
  programs?: { security?: string; open?: string; npm?: string };
}

export interface ConnectionsService {
  list(): Promise<Connections>;
  select(selection: unknown): Promise<Connections>;
  saveKey(provider: unknown, key: unknown): Promise<Connections>;
  deleteKey(provider: unknown): Promise<Connections>;
  /** Returns at once; subscribers hear when it ends. */
  install(tool: unknown): Promise<Connections>;
  signIn(tool: unknown): Promise<Connections>;
  /** Called when an install ends or the selection changes. Returns unsubscribe. */
  subscribe(listener: () => void): () => void;
  worker(): Worker;
}

export function createConnections(options: ConnectionsOptions): ConnectionsService {
  const places: Places = {
    dataDir: resolve(options.dataDir),
    home: options.home ?? homedir(),
    path: options.path ?? process.env.PATH ?? '',
  };
  mkdirSync(places.dataDir, { recursive: true });
  const programs = options.programs ?? {};
  const keychain = openKeychain({
    security: programs.security ?? '/usr/bin/security',
    file: options.keychain,
    cwd: places.dataDir,
  });
  const installs = new Map<ToolId, { running: boolean; error: string | null }>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };

  function adapter(id: unknown): ToolAdapter {
    const tool = TOOLS.find((t) => t.id === id);
    if (!tool) throw new ConnectionsError(400, 'unknown tool');
    return tool;
  }

  function providerId(value: unknown): ProviderId {
    const provider = PROVIDERS.find((p) => p.id === value);
    if (!provider) throw new ConnectionsError(400, 'unknown provider');
    return provider.id;
  }

  async function status(tool: ToolAdapter): Promise<ToolStatus> {
    const path = findTool(tool, places);
    const state = installs.get(tool.id);
    const [found, sign] = path
      ? await Promise.all([version(tool, path, places), signInStatus(tool, path, places)])
      : [null, { signIn: tool.status ? 'unknown' : 'not-needed', billing: 'unknown' } satisfies Sign];
    const missing = tool.install ? 'Not installed.' : `Not installed. Get ${tool.name} from its maker.`;
    return {
      id: tool.id,
      name: tool.name,
      path,
      version: found,
      signIn: sign.signIn,
      billing: sign.billing,
      detail: [path ? null : missing, sign.reason, sign.signIn === 'out' ? tool.signedOutHint : null, tool.note].filter(Boolean).join(' ') || null,
      install: tool.install
        ? {
            package: tool.install.package,
            version: tool.install.version,
            folder: installFolder(places, tool),
            running: state?.running ?? false,
            error: state?.error ?? null,
          }
        : null,
      providers: tool.providers,
    };
  }

  async function list(): Promise<Connections> {
    const demo: ToolStatus = {
      id: 'demo', name: 'Demo (no AI)', path: null, version: null, signIn: 'not-needed',
      billing: 'none', detail: null, install: null, providers: [],
    };
    const [tools, providers] = await Promise.all([
      Promise.all(TOOLS.map(status)),
      Promise.all(PROVIDERS.map(async (p) => ({ ...p, hasKey: await keychain.has(p.id) }))),
    ]);
    return { tools: [demo, ...tools], providers, selected: readSelection(places.dataDir) };
  }

  return {
    list,
    async select(value) {
      const selection = parseSelection(value);
      if (typeof selection === 'string') throw new ConnectionsError(400, selection);
      writeSelection(places.dataDir, selection);
      notify();
      return list();
    },
    async saveKey(provider, key) {
      const id = providerId(provider);
      if (typeof key !== 'string' || !KEY.test(key)) {
        throw new ConnectionsError(400, 'a key is 8 to 512 printable characters without spaces');
      }
      await keychain.save(id, key);
      return list();
    },
    async deleteKey(provider) {
      await keychain.remove(providerId(provider));
      return list();
    },
    async install(id) {
      const tool = adapter(id);
      if (!tool.install) throw new ConnectionsError(400, `${tool.name} is not installed by us`);
      // No await before the flag is set, so two requests cannot both start.
      if (installs.get(tool.id)?.running) throw new ConnectionsError(409, 'already being installed');
      if (findTool(tool, places)) throw new ConnectionsError(409, 'already installed');
      const npm = programs.npm ?? findProgram('npm', places);
      if (!npm) throw new ConnectionsError(409, 'npm was not found');
      installs.set(tool.id, { running: true, error: null });
      void runInstall(tool, npm, places).then((error) => {
        installs.set(tool.id, { running: false, error });
        notify();
      });
      return list();
    },
    async signIn(id) {
      const tool = adapter(id);
      if (!tool.signInArgs) throw new ConnectionsError(400, `${tool.name} has no sign-in of its own here`);
      const path = findTool(tool, places);
      if (!path) throw new ConnectionsError(409, `${tool.name} was not found`);
      await openSignIn(tool, path, programs.open ?? '/usr/bin/open', places);
      return list();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    worker: () => connectedWorker({ places, tools: TOOLS, keychain }),
  };
}
