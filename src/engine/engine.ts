import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseReview } from '../core/guards.ts';
import { transition } from '../core/machine.ts';
import { ACTIVE_STATES, TERMINAL_STATES } from '../contract.ts';
import type { Actor, CheckResult, Engine, FactoryConfig, HumanAction, PinnedWorker, Run, RunEvent, Store, TransitionResult, Worker } from '../contract.ts';
import { createGate } from './gate.ts';
import { addCopy, changedFiles, commitAll, deleteFolder, DIFF_LIMIT, diff, forgetLostCopies, headSha as readHead, removeCopy, removeRunFolder, revParse } from './git.ts';
import { LOG_LIMIT } from './process.ts';
import { sandboxed } from './sandbox.ts';
import { newMarker, runStage } from './sweep.ts';

const SYSTEM: Actor = { kind: 'system', name: 'engine' };
/** How long an aborted stage may take to return before it is abandoned. */
const ABORT_GRACE_MS = 5000;
const REVIEW_OUTPUT_LIMIT = 1_000_000;
const REASON_LIMIT = 2000;
/** All that a check sees of the factory's environment, so no key reaches it. */
const CHECK_ENV = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TERM'];

interface Job {
  /** The running stage's controller. */
  abort: AbortController;
}

export function createEngine(options: { store: Store; config: FactoryConfig; worker: Worker; dataDir: string }): Engine {
  const { store, config, worker } = options;
  const worktrees = join(resolve(options.dataDir), 'worktrees');
  const temps = join(resolve(options.dataDir), 'tmp');
  const repo = config.repoPath;
  const jobs = new Map<string, Job>();
  const pending = new Set<Promise<unknown>>();
  const listeners = new Set<(runId: string) => void>();
  let running = false;
  let pumping = false;
  let pumpAgain = false;
  const enter = createGate();

  const now = () => new Date().toISOString();

  function track(promise: Promise<unknown>): void {
    const tracked = promise.catch((error) => console.error('factory engine:', error));
    pending.add(tracked);
    void tracked.then(() => pending.delete(tracked));
  }

  function notify(runId: string): void {
    for (const listener of listeners) {
      try {
        listener(runId);
      } catch (error) {
        console.error('factory engine: listener failed:', error);
      }
    }
  }

  function apply(runId: string, event: RunEvent): TransitionResult {
    const result = store.apply(runId, event, transition, config, now());
    notify(runId);
    return result;
  }

  /** At the end of a run: whatever its stages could not delete. */
  async function cleanup(run: Run): Promise<void> {
    if (!TERMINAL_STATES.includes(run.state) || !run.worktreePath) return;
    try {
      await removeRunFolder(repo, run.worktreePath);
      await deleteFolder(join(temps, run.id));
    } catch (error) {
      console.error('factory engine:', error);
    }
  }

  /** Starts queued runs while there are free slots. Only one fill runs at a time. */
  function pump(): void {
    if (!running) return;
    if (pumping) {
      pumpAgain = true;
      return;
    }
    pumping = true;
    track(
      (async () => {
        try {
          do {
            pumpAgain = false;
            await fill();
          } while (pumpAgain);
        } finally {
          pumping = false;
        }
      })(),
    );
  }

  async function fill(): Promise<void> {
    while (running && store.listRuns().some((r) => r.state === 'QUEUED')) {
      const baseSha = await revParse(repo, `refs/heads/${config.baseBranch}`);
      // No await from here to apply, so the slot count cannot go stale.
      const runs = store.listRuns();
      if (!running || runs.filter((r) => ACTIVE_STATES.includes(r.state)).length >= config.maxActiveRuns) return;
      const next = runs.findLast((r) => r.state === 'QUEUED');
      if (!next) return;
      const started = apply(next.id, {
        type: 'start',
        actor: SYSTEM,
        baseSha,
        branch: `factory/${next.id}`,
        worktreePath: join(worktrees, next.id),
      });
      if (!started.ok) return;
      drive(next.id);
    }
  }

  /** Runs stages one after another for as long as the run's state asks for one. */
  function drive(runId: string): void {
    if (!running || jobs.has(runId)) return;
    const job: Job = { abort: new AbortController() };
    jobs.set(runId, job);
    track(
      (async () => {
        await null;
        try {
          while (running) {
            const run = store.getRun(runId);
            if (!run || !ACTIVE_STATES.includes(run.state)) break;
            if (!(await step(job, run))) break;
            pump(); // the stage may have freed a slot
          }
        } finally {
          jobs.delete(runId);
          const run = store.getRun(runId);
          if (run) await cleanup(run);
          pump();
        }
      })(),
    );
  }

  /** Runs one stage and sends at most one event. False: stop driving. */
  async function step(job: Job, run: Run): Promise<boolean> {
    const controller = (job.abort = new AbortController());
    const { signal } = controller;
    let timer: NodeJS.Timeout | undefined;
    const done = new AbortController();
    let event: RunEvent | undefined;
    let failure: string | undefined;
    try {
      // Taken once: what is waited for is what runs.
      const pinned = run.state === 'BUILDING' || run.state === 'REVIEWING' ? worker.pin() : undefined;
      const commands = run.state === 'CHECKING' || pinned?.runsCommands;
      const kind = pinned?.usesKey ? (commands ? 'alone' : 'key') : commands ? 'commands' : undefined;
      const leave = kind && (await enter(kind, signal));
      // Waiting does not count in the stage's time.
      timer = setTimeout(() => controller.abort('timeout'), config.stageTimeoutMs);
      const abandoned = new Promise<never>((_, reject) => {
        signal.addEventListener(
          'abort',
          () => void sleep(ABORT_GRACE_MS, undefined, { signal: done.signal }).then(() => reject(new Error('stage did not stop')), () => {}),
          { once: true },
        );
      });
      // Given back when the stage has really ended, also one that was abandoned: its agent may still be running.
      event = await Promise.race([stage(run, pinned, signal).finally(() => leave?.()), abandoned]);
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      clearTimeout(timer);
      done.abort();
    }
    // Cancelled or stopping: the result is void. A restart marks the run.
    if (!running || signal.reason === 'cancel' || signal.reason === 'stop') return false;
    if (signal.aborted) failure = `${run.state.toLowerCase()} timed out after ${config.stageTimeoutMs} ms`;
    if (failure !== undefined || !event) {
      event = { type: 'failed', actor: SYSTEM, attempt: run.attempt, reason: failure ?? 'stage gave no result' };
    }
    try {
      return apply(run.id, event).ok;
    } catch (error) {
      console.error(`factory engine: could not save ${event.type}:`, error);
      const reason = `could not save ${event.type}: ${error instanceof Error ? error.message : String(error)}`;
      // If this fails too, the next start marks the run.
      try {
        return apply(run.id, { type: 'failed', actor: SYSTEM, attempt: run.attempt, reason }).ok;
      } catch (again) {
        console.error(`factory engine: could not save that either:`, again);
        return false;
      }
    }
  }

  async function stage(run: Run, pinned: PinnedWorker | undefined, signal: AbortSignal): Promise<RunEvent> {
    const { state, attempt, baseSha, branch, worktreePath } = run;
    if (!baseSha || !branch || !worktreePath) throw new Error('run has no worktree');

    if (state === 'PUBLISHING') {
      const sha = await revParse(repo, `refs/heads/${branch}`, signal);
      if (sha !== run.approvedSha) throw new Error(`${branch} no longer points at the approved commit`);
      return { type: 'published', actor: SYSTEM, sha, ref: `refs/heads/${branch}` };
    }

    if (state === 'BUILDING') {
      const copy = await addCopy(repo, worktreePath, { branch, baseSha }, signal);
      try {
        signal.throwIfAborted();
        const result = await pinned!.build({ run, worktreePath: copy }, signal);
        signal.throwIfAborted();
        await commitAll(repo, copy, `factory: ${run.title} (attempt ${attempt})`, { branch, baseSha }, signal);
        const headSha = await readHead(repo, copy, signal);
        return {
          type: 'worker_exit',
          actor: SYSTEM,
          attempt,
          exitCode: result.exitCode,
          headSha,
          changedFiles: await changedFiles(repo, baseSha, headSha, signal),
          log: result.log.slice(-LOG_LIMIT),
          use: result.use,
        };
      } finally {
        await removeCopy(repo, copy);
      }
    }

    const sha = run.headSha;
    if (!sha) throw new Error('run has no commit');

    if (state === 'CHECKING') {
      const results = await runChecks(run.id, worktreePath, sha, signal);
      signal.throwIfAborted();
      return { type: 'checks_done', actor: SYSTEM, attempt, sha, results };
    }

    const changes = await diff(repo, baseSha, sha, signal);
    if (changes.cut) throw new Error(`the change is too large to review: its diff is over ${DIFF_LIMIT} characters`);
    const copy = await addCopy(repo, worktreePath, { sha }, signal);
    try {
      signal.throwIfAborted();
      const result = await pinned!.review({ run, worktreePath: copy, diff: changes.text }, signal);
      // A review that could not run says why; it is not a reviewer's bad answer.
      if (result.exitCode !== 0) {
        throw new Error(`the review could not run: ${result.output.slice(-REASON_LIMIT).trim() || 'no output'}`);
      }
      const valid = result.output.length <= REVIEW_OUTPUT_LIMIT;
      return { type: 'review_done', actor: SYSTEM, attempt, sha, review: valid ? parseReview(result.output) : null, use: result.use };
    } finally {
      await removeCopy(repo, copy);
    }
  }

  async function runChecks(runId: string, runFolder: string, sha: string, signal: AbortSignal): Promise<CheckResult[]> {
    const passed: Record<string, string> = {};
    for (const name of CHECK_ENV) {
      const value = process.env[name];
      if (value !== undefined) passed[name] = value;
    }
    const results: CheckResult[] = [];
    const runTemp = join(temps, runId);
    for (const check of config.checks) {
      signal.throwIfAborted();
      // Its own copy and temporary folder: a check, or a process that outlives it, changes nothing for the next.
      const copy = await addCopy(repo, runFolder, { sha }, signal);
      let temp: string | undefined;
      try {
        mkdirSync(runTemp, { recursive: true });
        temp = mkdtempSync(join(runTemp, 'check-'));
        const startedAt = Date.now();
        const command = sandboxed(check.command, { writable: [copy, temp] });
        const env = { ...passed, TMPDIR: realpathSync(temp) };
        const stageOwn = { marker: newMarker(), folders: [copy, temp] };
        const { exitCode, log } = await runStage(command, { cwd: copy, signal, replaceEnv: env }, stageOwn);
        // sandbox-exec exits with its own code when it cannot start the program.
        const notStarted = exitCode !== 0 && log.startsWith('sandbox-exec: ');
        results.push({ name: check.name, exitCode: notStarted ? null : exitCode, durationMs: Date.now() - startedAt, log });
      } finally {
        await removeCopy(repo, copy);
        if (temp) await deleteFolder(temp).catch((error) => console.error('factory engine:', error));
      }
    }
    await deleteFolder(runTemp).catch((error) => console.error('factory engine:', error));
    return results;
  }

  return {
    async start() {
      if (running) return;
      const runs = store.listRuns();
      for (const run of runs) {
        if (!ACTIVE_STATES.includes(run.state)) continue;
        apply(run.id, { type: 'failed', actor: SYSTEM, attempt: run.attempt, reason: 'interrupted by a restart' });
      }
      running = true;
      for (const run of runs) await cleanup(run);
      mkdirSync(worktrees, { recursive: true });
      await forgetLostCopies(repo, worktrees).catch((error) => console.error('factory: could not tidy git worktrees:', error));
      pump();
    },

    async stop() {
      running = false;
      for (const job of jobs.values()) job.abort.abort('stop');
      while (pending.size) await Promise.all(pending);
    },

    createRun(input) {
      const run = store.createRun(input, now());
      notify(run.id);
      pump();
      return run;
    },

    async act(runId: string, action: HumanAction, actor: Actor) {
      if (!store.getRun(runId)) return { ok: false, reason: 'no such run' };
      const result = apply(runId, { ...action, actor });
      if (!result.ok) return result;
      const job = jobs.get(runId);
      if (action.type === 'cancel') job?.abort.abort('cancel');
      // A running job removes the worktree itself, once its children are gone.
      if (!job && TERMINAL_STATES.includes(result.run.state)) {
        const removal = cleanup(result.run);
        track(removal);
        await removal;
      }
      if (ACTIVE_STATES.includes(result.run.state)) drive(runId);
      pump();
      return result;
    },

    async diff(runId) {
      const run = store.getRun(runId);
      if (!run?.baseSha || !run.headSha) return '';
      const { text, cut } = await diff(repo, run.baseSha, run.headSha);
      return cut ? `${text}\n[diff cut: only the first ${DIFF_LIMIT} characters are shown]` : text;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    async idle() {
      while (pending.size) await Promise.all(pending);
    },
  };
}
