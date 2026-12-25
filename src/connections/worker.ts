import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import type { AddressInfo } from 'node:net';
import { dirname, join, sep } from 'node:path';
import type { PinnedWorker, Selection, ToolUse, Worker } from '../contract.ts';
import { demoWorker } from '../engine/demo-worker.ts';
import { LOG_LIMIT } from '../engine/process.ts';
import { sandboxed } from '../engine/sandbox.ts';
import { newMarker, runStage } from '../engine/sweep.ts';
import { findTool, signInStatus, toolEnv, version } from './detect.ts';
import type { Places } from './detect.ts';
import type { Keychain } from './keychain.ts';
import { buildPrompt, reviewPrompt } from './prompts.ts';
import { redact } from './redact.ts';
import { readSelection } from './selection.ts';
import type { ToolAdapter } from './tools/adapter.ts';

// Event streams repeat much of the conversation; the engine limits the final text itself.
const OUTPUT_LIMIT = 50_000_000;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

/** What a wrapped tool must read to start: the program as found, and the package or folder it is part of. */
export function programFolders(programs: string[], home: string): string[] {
  return programs.flatMap((program) => {
    const file = realpathSync.native(program);
    const modules = `${sep}node_modules${sep}`;
    const at = file.indexOf(modules);
    const folder = at < 0 ? dirname(file) : file.slice(0, at + modules.length - 1);
    // Never the home folder or one above it.
    return [program, `${home}${sep}`.startsWith(`${folder}${sep}`) ? file : folder];
  });
}

interface StageResult {
  exitCode: number | null;
  text: string;
  log: string;
  use: ToolUse;
}

export function connectedWorker(deps: {
  places: Places;
  tools: ToolAdapter[];
  keychain: Keychain;
}): Worker {
  const { places, keychain } = deps;

  async function stage(
    selection: Selection,
    mode: 'build' | 'review',
    prompt: string,
    worktreePath: string,
    signal: AbortSignal,
  ): Promise<StageResult> {
    const { tool: id, auth, provider, model } = selection;
    const use: ToolUse = { tool: id, version: null, billing: auth === 'key' ? 'key' : 'unknown', provider, model, usage: null };
    const stop = (message: string): StageResult => ({ exitCode: null, text: message, log: message, use });
    const tool = deps.tools.find((t) => t.id === id);
    if (!tool) throw new Error(`no adapter for ${id}`);

    const path = findTool(tool, places);
    if (!path) return stop(`${tool.name} was not found. Install it, or choose another tool, on the Connections screen.`);
    use.version = await version(tool, path, places, signal);

    let key: string | null = null;
    if (provider !== null) {
      key = await keychain.read(provider);
      if (key === null) return stop(`No ${provider} key is saved. Add it on the Connections screen.`);
    } else {
      const status = await signInStatus(tool, path, places, signal);
      if (status.signIn === 'out') {
        return stop([`${tool.name} is signed out. Sign in on the Connections screen.`, tool.signedOutHint].filter(Boolean).join(' '));
      }
      if (status.signIn === 'unsupported') return stop(status.reason ?? `${tool.name} is signed in in a way that is not supported yet.`);
      use.billing = status.billing;
    }
    const port = tool.loopback ? await freePort() : null;
    signal.throwIfAborted();

    const states = join(places.dataDir, 'state', id);
    mkdirSync(states, { recursive: true });
    const stateDir = mkdtempSync(join(states, 'stage-'));
    try {
      const temporary = join(stateDir, 'tmp');
      mkdirSync(temporary);
      const marker = newMarker();
      // A link to a folder on the way would be closed inside the sandbox.
      const program = tool.wrap ? realpathSync.native(path) : path;
      const call = tool.prepare({ mode, model, provider, key, stateDir, home: places.home, worktree: worktreePath, marker, program, port });
      for (const [name, content] of Object.entries(call.files)) {
        mkdirSync(dirname(join(stateDir, name)), { recursive: true });
        writeFileSync(join(stateDir, name), content);
      }
      let { command } = call;
      const env: Record<string, string> = { ...toolEnv(places), ...call.env, TMPDIR: temporary };
      if (tool.wrap) {
        // The tool's home is new with every stage: nothing it writes there reaches the user or a later stage.
        env.HOME = join(stateDir, 'home');
        mkdirSync(env.HOME);
        for (const { at, file } of call.signInFiles) symlinkSync(file, join(stateDir, at));
        command = sandboxed(command, {
          writable: [...(mode === 'build' ? [worktreePath] : []), stateDir],
          readable: [worktreePath, ...programFolders([path, process.execPath], realpathSync.native(homedir()))],
          replaceable: call.signInFiles.map((signIn) => signIn.file),
          closed: [places.dataDir],
          network: 'internet',
          ...(port === null ? {} : { loopbackPort: port }),
        });
      }
      // One pipe for both streams: a key cannot be split by the other stream's text, and the log is cut
      // only after the key has been taken out.
      const result = await runStage(['/bin/sh', '-c', 'exec "$@" 2>&1', 'sh', ...command], {
        cwd: worktreePath,
        signal,
        input: prompt,
        replaceEnv: env,
        keepStdout: true,
        maxStdout: OUTPUT_LIMIT,
      }, { marker, folders: [worktreePath, stateDir] });
      // A cut can leave the start of a key at the end.
      const raw = result.overflow && key !== null ? result.stdout.slice(0, -key.length) : result.stdout;
      const all = redact(raw, key);
      const output = tool.read(all);
      const text = redact(output.text, key);
      const error = output.error === null ? null : redact(output.error, key);
      use.usage = output.usage;
      use.model = model ?? (output.model === null ? null : redact(output.model, key));
      const failed = result.overflow || error !== null;
      const exitCode = failed && result.exitCode === 0 ? 1 : result.exitCode;
      const tail = all || redact(result.log, key);
      // The reason goes last: a log is cut from the front.
      const reason = result.overflow ? 'too much output' : error;
      const log = exitCode === 0 ? text || tail : [tail.slice(-LOG_LIMIT / 2), reason?.slice(0, LOG_LIMIT / 2 - 1)].filter(Boolean).join('\n');
      return { exitCode, text, log: log.slice(-LOG_LIMIT), use };
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  }

  const nothing = 'Nothing is selected. Choose how agents run on the Connections screen.';
  const demo = demoWorker();

  return {
    pin(): PinnedWorker {
      const selection = readSelection(places.dataDir);
      if (!selection) {
        return {
          usesKey: false,
          runsCommands: false,
          build: async () => ({ exitCode: null, log: nothing, use: null }),
          review: async () => ({ exitCode: null, output: nothing, use: null }),
        };
      }
      if (selection.tool === 'demo') return demo.pin();
      return {
        usesKey: selection.auth === 'key',
        runsCommands: deps.tools.some((t) => t.id === selection.tool && t.runsCommands),
        async build(input, signal) {
          const { exitCode, log, use } = await stage(selection, 'build', buildPrompt(input.run), input.worktreePath, signal);
          return { exitCode, log, use };
        },
        async review(input, signal) {
          const prompt = reviewPrompt(input.run, input.diff);
          const { exitCode, text, log, use } = await stage(selection, 'review', prompt, input.worktreePath, signal);
          // A failed review's output is the log, which ends with the reason.
          return { exitCode, output: exitCode === 0 ? text : log, use };
        },
      };
    },
  };
}
