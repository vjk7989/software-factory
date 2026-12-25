import { TERMINAL_STATES } from '../contract.ts';
import type { CheckResult, FactoryConfig, Run, RunEvent, Transition, TransitionResult } from '../contract.ts';
import { touchedProtected } from './guards.ts';

const refuse = (reason: string): TransitionResult => ({ ok: false, reason });

/** Every accepted change goes through here: `reason` survives only in NEEDS_ATTENTION. */
function to(run: Run, now: string, change: Partial<Run>): TransitionResult {
  const next: Run = { ...run, ...change, updatedAt: now };
  if (next.state !== 'NEEDS_ATTENTION') next.reason = null;
  return { ok: true, run: next };
}

const attention = (run: Run, now: string, reason: string, change: Partial<Run> = {}) =>
  to(run, now, { ...change, state: 'NEEDS_ATTENTION', reason });

function rebuild(run: Run, now: string, config: FactoryConfig, change: Partial<Run> & { feedback: string }) {
  if (run.triesUsed >= config.maxAttempts) {
    return attention(run, now, `Attempt limit reached (maxAttempts ${config.maxAttempts})`, change);
  }
  return to(run, now, {
    ...change,
    state: 'BUILDING',
    attempt: run.attempt + 1,
    triesUsed: run.triesUsed + 1,
    checkedSha: null,
    reviewedSha: null,
    approvedSha: null,
  });
}

const matchesConfig = (results: CheckResult[], config: FactoryConfig) =>
  results.length === config.checks.length && config.checks.every((c, i) => results[i]?.name === c.name);

export const transition: Transition = (run, event, config, now) => {
  if ('attempt' in event && event.attempt !== run.attempt) {
    return refuse(`Stale event for attempt ${event.attempt}; run is at attempt ${run.attempt}`);
  }
  const wrongState = () => refuse(`${event.type} is not allowed in ${run.state}`);
  const isHuman = event.actor.kind === 'human';
  const needsHuman = () => refuse(`${event.type} needs a human`);

  switch (event.type) {
    case 'start':
      if (run.state !== 'QUEUED') return wrongState();
      return to(run, now, {
        state: 'BUILDING',
        attempt: run.attempt + 1,
        triesUsed: run.triesUsed + 1,
        checkedSha: null,
        reviewedSha: null,
        approvedSha: null,
        // A retried run keeps its worktree.
        ...(run.worktreePath === null
          ? { baseSha: event.baseSha, branch: event.branch, worktreePath: event.worktreePath }
          : {}),
      });

    case 'worker_exit': {
      if (run.state !== 'BUILDING') return wrongState();
      const { exitCode, headSha, changedFiles, log } = event;
      const touched = touchedProtected(changedFiles, config.protectedPaths);
      const problem =
        exitCode !== 0 ? `The build failed with exit code ${exitCode}.\n${log}`
        : !headSha ? 'The build produced no commit.'
        : changedFiles.length === 0 ? 'The build changed no files.'
        : touched.length > 0 ? `The build changed protected paths: ${touched.join(', ')}`
        // The commit that was just turned down must not come back as new work.
        : run.feedback !== null && headSha === run.headSha ? `The build changed nothing since the last attempt.\n${run.feedback}`
        : null;
      if (problem === null) return to(run, now, { state: 'CHECKING', headSha, feedback: null });
      return rebuild(run, now, config, { feedback: problem, ...(headSha ? { headSha } : {}) });
    }

    case 'checks_done': {
      if (run.state !== 'CHECKING') return wrongState();
      if (event.sha !== run.headSha) return attention(run, now, 'Checks ran on a different commit than the build');
      if (!matchesConfig(event.results, config)) {
        return attention(run, now, 'Check results do not match the configured checks');
      }
      const failing = event.results.filter((r) => r.exitCode !== 0);
      if (failing.length === 0) return to(run, now, { state: 'REVIEWING', checkedSha: event.sha });
      const feedback = failing.map((r) => `Check "${r.name}" failed:\n${r.log}`).join('\n\n');
      return rebuild(run, now, config, { feedback });
    }

    case 'review_done': {
      if (run.state !== 'REVIEWING') return wrongState();
      if (event.sha !== run.headSha) return attention(run, now, 'The review was of a different commit than the build');
      if (event.review === null) return attention(run, now, 'The reviewer output was not valid');
      const blocking = event.review.findings.filter((f) => f.severity === 'blocking');
      if (blocking.length === 0) return to(run, now, { state: 'AWAITING_APPROVAL', reviewedSha: event.sha });
      const feedback = blocking.map((f) => (f.file === null ? f.message : `${f.file}: ${f.message}`)).join('\n');
      return rebuild(run, now, config, { feedback });
    }

    case 'approve': {
      if (run.state !== 'AWAITING_APPROVAL') return wrongState();
      if (!isHuman) return needsHuman();
      const { sha } = event;
      if (sha !== run.headSha || sha !== run.checkedSha || sha !== run.reviewedSha) {
        return refuse('The approved commit is not the checked and reviewed one');
      }
      return to(run, now, { state: 'PUBLISHING', approvedSha: sha });
    }

    case 'reject':
      if (run.state !== 'AWAITING_APPROVAL') return wrongState();
      if (!isHuman) return needsHuman();
      if (event.comment.trim() === '') return refuse('A rejection needs a comment');
      return rebuild(run, now, config, { feedback: event.comment });

    case 'published':
      if (run.state !== 'PUBLISHING') return wrongState();
      if (event.sha !== run.approvedSha) return refuse('The published commit is not the approved one');
      return to(run, now, { state: 'DONE' });

    case 'failed':
      if (!['BUILDING', 'CHECKING', 'REVIEWING', 'PUBLISHING'].includes(run.state)) return wrongState();
      return attention(run, now, event.reason);

    case 'retry':
      if (run.state !== 'NEEDS_ATTENTION') return wrongState();
      if (!isHuman) return needsHuman();
      if (run.approvedSha !== null && run.approvedSha === run.headSha) return to(run, now, { state: 'PUBLISHING' });
      return to(run, now, { state: 'QUEUED', triesUsed: 0 });

    case 'cancel':
      if (TERMINAL_STATES.includes(run.state)) return wrongState();
      if (!isHuman) return needsHuman();
      return to(run, now, { state: 'CANCELLED' });

    default:
      return refuse('Unknown event');
  }
};
