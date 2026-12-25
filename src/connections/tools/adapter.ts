import type { Billing, ProviderId, ToolId, ToolStatus, Usage } from '../../contract.ts';

export interface StageOptions {
  mode: 'build' | 'review';
  model: string | null;
  provider: ProviderId | null;
  /** Null: the tool's own sign-in. */
  key: string | null;
  /** A new, empty folder that belongs to this stage alone. */
  stateDir: string;
  home: string;
  worktree: string;
  /** The stage's marker (engine/sweep.ts), for a tool that does not hand its environment on. */
  marker: string;
  /** The tool, as found. */
  program: string;
  /** A free port on this computer when `loopback`, else null. */
  port: number | null;
}

export interface Invocation {
  command: string[];
  /** Added to the environment the worker built. */
  env: Record<string, string>;
  /** Written below `stateDir` before the start. */
  files: Record<string, string>;
  /** Files of the tool's own sign-in: linked at `at` below `stateDir`, the only thing of the user's it gets. */
  signInFiles: { at: string; file: string }[];
}

export interface Output {
  text: string;
  error: string | null;
  usage: Usage | null;
  /** The model the tool says it used. */
  model: string | null;
}

export interface Sign {
  signIn: ToolStatus['signIn'];
  billing: Billing;
  /** For `unsupported`: one plain text that says which way and why. */
  reason?: string;
}

/** Runs the tool with `args` and gives back what it printed. */
export type Ask = (args: string[]) => Promise<{ exitCode: number | null; stdout: string; log: string }>;

export interface ToolAdapter {
  id: Exclude<ToolId, 'demo'>;
  name: string;
  program: string;
  /** Providers it can use with a saved key. */
  providers: ProviderId[];
  /** `bin`: where the program lands below the install folder. Null: we do not install it. */
  install: { package: string; version: string; bin: string } | null;
  /** Null: it has no sign-in of its own here, only API keys. */
  signInArgs: string[] | null;
  /** Null: there is no sign-in to ask about. */
  status: {
    args: string[];
    read(exitCode: number | null, stdout: string, all: string): Sign;
    /** For an answer that `read` cannot settle from the one reply. */
    confirm?(sign: Sign, stdout: string, ask: Ask): Promise<Sign>;
  } | null;
  /** Said when signed out: a way to sign in that the sign-in button does not take. */
  signedOutHint?: string;
  /** Always shown with the tool: a limit the user should know. */
  note: string | null;
  /** True: it has a shell (SPEC.md, "Limits on agents"). */
  runsCommands: boolean;
  /** True: run it inside our sandbox. */
  wrap: boolean;
  /** True: it talks to a server of its own on this computer, and the sandbox opens that one port. */
  loopback: boolean;
  prepare(options: StageOptions): Invocation;
  read(output: string): Output;
}

export type Json = Record<string, unknown>;

export const object = (value: unknown): Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {};
export const string = (value: unknown): string => (typeof value === 'string' ? value : '');
export const number = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/** Every line that holds a JSON object; anything else (warnings on stderr) is skipped. */
export function jsonLines(output: string): Json[] {
  return output.split('\n').flatMap((line) => {
    const start = line.indexOf('{');
    if (start < 0) return [];
    try {
      return [object(JSON.parse(line.slice(start)))];
    } catch {
      return [];
    }
  });
}

/** For opencode and pi, which name a model as `provider/model` (OpenRouter's ids contain a slash of their own). */
export function qualified(provider: ProviderId | null, model: string): string {
  return provider === null || model.startsWith(`${provider}/`) ? model : `${provider}/${model}`;
}

export const KEY_VARIABLES: Record<ProviderId, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};
