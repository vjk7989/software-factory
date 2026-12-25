/**
 * FROZEN CONTRACT. Only the orchestrator changes this file.
 * Every state change is plain code over recorded evidence. No model decides a transition.
 */

export type RunState =
  | 'QUEUED'
  | 'BUILDING'
  | 'CHECKING'
  | 'REVIEWING'
  | 'AWAITING_APPROVAL'
  | 'PUBLISHING'
  | 'DONE'
  | 'NEEDS_ATTENTION'
  | 'CANCELLED';

export const TERMINAL_STATES: readonly RunState[] = ['DONE', 'CANCELLED'];
/** States that hold a slot of `maxActiveRuns`. */
export const ACTIVE_STATES: readonly RunState[] = ['BUILDING', 'CHECKING', 'REVIEWING', 'PUBLISHING'];

export interface Run {
  id: string;
  title: string;
  description: string;
  state: RunState;
  /** Grows by one each time BUILDING is entered; never reset. Stage results carry it, so late results are spotted. */
  attempt: number;
  /** Builds since the run was last queued. Limited by `maxAttempts`. */
  triesUsed: number;
  baseSha: string | null;
  branch: string | null;
  worktreePath: string | null;
  headSha: string | null;
  checkedSha: string | null;
  reviewedSha: string | null;
  approvedSha: string | null;
  /** What the next build must fix: failing check log, review findings or the human's comment. */
  feedback: string | null;
  /** Why the run is in NEEDS_ATTENTION. */
  reason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Actor {
  kind: 'human' | 'system';
  name: string;
}

export interface CheckResult {
  name: string;
  /** null: it could not be started, or was killed. */
  exitCode: number | null;
  durationMs: number;
  /** Last 8000 characters of stdout and stderr. */
  log: string;
}

export interface Finding {
  severity: 'blocking' | 'advice';
  file: string | null;
  message: string;
}
export interface Review {
  summary: string;
  findings: Finding[];
}

export type RunEvent =
  | { type: 'start'; actor: Actor; baseSha: string; branch: string; worktreePath: string }
  | { type: 'worker_exit'; actor: Actor; attempt: number; exitCode: number | null; headSha: string | null; changedFiles: string[]; log: string; use: ToolUse | null }
  | { type: 'checks_done'; actor: Actor; attempt: number; sha: string; results: CheckResult[] }
  /** `review` is null when the reviewer's output was not valid. `use`: evidence only, null when no tool ran. */
  | { type: 'review_done'; actor: Actor; attempt: number; sha: string; review: Review | null; use: ToolUse | null }
  | { type: 'approve'; actor: Actor; sha: string }
  | { type: 'reject'; actor: Actor; comment: string }
  | { type: 'published'; actor: Actor; sha: string; ref: string }
  /** Timeout, crash, restart or publish failure. */
  | { type: 'failed'; actor: Actor; attempt: number; reason: string }
  | { type: 'retry'; actor: Actor }
  | { type: 'cancel'; actor: Actor };

export interface CheckConfig {
  name: string;
  /** Program and arguments. Never passed to a shell. */
  command: string[];
}

export interface FactoryConfig {
  repoPath: string;
  baseBranch: string;
  /** At least one is required. */
  checks: CheckConfig[];
  /** Files or folders, relative to the repository. A build that changes one, or anything below it, is sent back. */
  protectedPaths: string[];
  maxAttempts: number;
  maxActiveRuns: number;
  stageTimeoutMs: number;
}

export type TransitionResult = { ok: true; run: Run } | { ok: false; reason: string };
/** Implemented by src/core/machine.ts. Pure: no clock, no I/O, never mutates `run`. `now` is an ISO time. */
export type Transition = (run: Run, event: RunEvent, config: FactoryConfig, now: string) => TransitionResult;

export interface StoredEvent {
  seq: number;
  runId: string;
  at: string;
  event: RunEvent;
  accepted: boolean;
  /** Set when refused. */
  refusal: string | null;
  from: RunState;
  to: RunState;
}

/** Implemented by src/store/store.ts: `openStore(file: string): Store` (":memory:" allowed). */
export interface Store {
  createRun(input: { title: string; description: string }, now: string): Run;
  getRun(id: string): Run | null;
  /** Newest first. */
  listRuns(): Run[];
  /**
   * Reads the run, calls `transition`, and saves the new run and the event in ONE database transaction.
   * Refused events are saved too, with the run unchanged.
   */
  apply(runId: string, event: RunEvent, transition: Transition, config: FactoryConfig, now: string): TransitionResult;
  /** Oldest first. */
  events(runId: string): StoredEvent[];
  close(): void;
}

export interface WorkerInput {
  run: Run;
  worktreePath: string;
}
export interface Worker {
  /** The tool chosen on the Connections screen at this moment. Called once per build or review. */
  pin(): PinnedWorker;
}
/** Does the open-ended work. Its output is only ever evidence. */
export interface PinnedWorker {
  /** True: the agent is given an API key, so no check may run at the same time (SPEC.md, Engine). */
  usesKey: boolean;
  /** True: the agent has a shell, so no agent given an API key may run at the same time. */
  runsCommands: boolean;
  build(input: WorkerInput, signal: AbortSignal): Promise<{ exitCode: number | null; log: string; use: ToolUse | null }>;
  /** `output` is raw text; the engine validates it with `parseReview`. */
  review(input: WorkerInput & { diff: string }, signal: AbortSignal): Promise<{ exitCode: number | null; output: string; use: ToolUse | null }>;
}

export type HumanAction =
  | { type: 'approve'; sha: string }
  | { type: 'reject'; comment: string }
  | { type: 'retry' }
  | { type: 'cancel' };

/** Implemented by src/engine/engine.ts: `createEngine({ store, config, worker, dataDir }): Engine`. */
export interface Engine {
  /** Moves runs left mid-stage by a restart to NEEDS_ATTENTION, then starts queued runs. */
  start(): Promise<void>;
  /** Aborts children and waits for them. */
  stop(): Promise<void>;
  createRun(input: { title: string; description: string }): Run;
  act(runId: string, action: HumanAction, actor: Actor): Promise<TransitionResult>;
  /** Diff from baseSha to headSha; empty before the first build. */
  diff(runId: string): Promise<string>;
  /** Called after every saved event or new run. Returns unsubscribe. */
  subscribe(listener: (runId: string) => void): () => void;
  /** Resolves when nothing is running and nothing can start. For tests. */
  idle(): Promise<void>;
}

// ---- Connections: how agents run. Behaviour: SPEC.md, "Connections". ----

export type ToolId = 'demo' | 'claude' | 'codex' | 'opencode' | 'pi';
export type ProviderId = 'anthropic' | 'openai' | 'openrouter';
export type Billing = 'none' | 'plan' | 'key' | 'unknown';

export interface Selection {
  tool: ToolId;
  /** own: the tool's own sign-in. key: a key saved here. none: demo only. */
  auth: 'none' | 'own' | 'key';
  provider: ProviderId | null;
  model: string | null;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  /** As the tool reports it. On a plan it is an estimate, not a charge. */
  costUsd: number | null;
}

/** What did the work. Evidence for people; no transition reads it. Never holds a key, email or account id. */
export interface ToolUse {
  tool: ToolId;
  version: string | null;
  billing: Billing;
  provider: ProviderId | null;
  model: string | null;
  usage: Usage | null;
}

export interface ToolStatus {
  id: ToolId;
  name: string;
  path: string | null;
  version: string | null;
  /** unsupported: signed in in a way we cannot use yet; `detail` says which and why. */
  signIn: 'in' | 'out' | 'unknown' | 'not-needed' | 'unsupported';
  billing: Billing;
  /** One plain sentence, or null. */
  detail: string | null;
  /** Null when we do not install this tool. */
  install: { package: string; version: string; folder: string; running: boolean; error: string | null } | null;
  /** Providers it can use with a saved key. */
  providers: ProviderId[];
}

export interface Connections {
  tools: ToolStatus[];
  providers: { id: ProviderId; name: string; hasKey: boolean }[];
  selected: Selection | null;
}
