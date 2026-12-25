import { useState, type FormEvent } from 'react';
import type { HumanAction, Run, RunEvent, StoredEvent } from '../../src/contract.ts';
import { api, Badge, label, short, Time, useData } from './common.tsx';

export function RunPage({ id, version }: { id: string; version: number }) {
  const base = `/api/runs/${encodeURIComponent(id)}`;
  const { data, error } = useData<{ run: Run; events: StoredEvent[] }>(base, version);
  if (!data) {
    return error ? <p className="error" role="alert">Could not load the run: {error}</p> : <p className="empty">Loading…</p>;
  }
  const { run, events } = data;
  return (
    <>
      {error && <p className="error" role="alert">Could not refresh: {error}</p>}
      <h1 className="break">{run.title}</h1>
      <p>
        <Badge state={run.state} /> <span className="muted">Attempt {run.attempt}</span>
        {run.headSha && <span className="muted"> · head <code>{short(run.headSha)}</code></span>}
      </p>
      {run.reason && <p className="notice pre">{run.reason}</p>}
      {run.description && <p className="pre">{run.description}</p>}
      {run.feedback && (
        <details>
          <summary>Feedback for the next build</summary>
          <pre>{run.feedback}</pre>
        </details>
      )}
      <Actions run={run} url={`${base}/actions`} />

      <h2>Timeline</h2>
      {events.length === 0 ? (
        <p className="empty">Nothing has happened yet.</p>
      ) : (
        <ol className="timeline">
          {events.map((stored) => (
            <li key={stored.seq} data-state={stored.to} data-refused={!stored.accepted}>
              <p>
                <strong>
                  {!stored.accepted && 'Refused: '}
                  {headline(stored.event)}
                </strong>{' '}
                <span className="muted">
                  <Time at={stored.at} /> · {stored.event.actor.name}
                  {stored.from !== stored.to && ` · ${label(stored.from)} → ${label(stored.to)}`}
                </span>
              </p>
              {stored.refusal && <p className="error">{stored.refusal}</p>}
              <Detail event={stored.event} />
            </li>
          ))}
        </ol>
      )}

      <h2>Diff</h2>
      {/* The head in the URL drops an older diff as soon as the head moves. */}
      <Diff url={`${base}/diff?head=${run.headSha ?? ''}`} version={version} />
    </>
  );
}

function headline(event: RunEvent): string {
  switch (event.type) {
    case 'start':
      return 'Build started';
    case 'worker_exit':
      return `Worker finished (exit ${event.exitCode ?? 'none'})`;
    case 'checks_done': {
      const failed = event.results.filter((r) => r.exitCode !== 0).length;
      return failed ? `Checks finished: ${failed} of ${event.results.length} failed` : 'Checks passed';
    }
    case 'review_done':
      return event.review ? 'Review finished' : 'Review output was not valid';
    case 'approve':
      return 'Approved';
    case 'reject':
      return 'Sent back';
    case 'published':
      return 'Published';
    case 'failed':
      return 'Stage failed';
    case 'retry':
      return 'Retried';
    case 'cancel':
      return 'Cancelled';
  }
}

function Log({ title, text }: { title: string; text: string }) {
  return (
    <details>
      <summary>{title}</summary>
      <pre>{text || '(empty)'}</pre>
    </details>
  );
}

function Detail({ event }: { event: RunEvent }) {
  switch (event.type) {
    case 'start':
      return <p className="muted break">{event.branch} from <code>{short(event.baseSha)}</code></p>;
    case 'worker_exit':
      return (
        <>
          <p className="muted break">
            {event.changedFiles.length ? `Changed: ${event.changedFiles.join(', ')}` : 'No files changed'}
          </p>
          <Log title="Worker log" text={event.log} />
        </>
      );
    case 'checks_done':
      return (
        <ul className="checks">
          {event.results.map((result, i) => (
            <li key={i} data-failed={result.exitCode !== 0}>
              <Log
                title={`${result.name} · exit ${result.exitCode ?? 'none'} · ${(result.durationMs / 1000).toFixed(1)} s`}
                text={result.log}
              />
            </li>
          ))}
        </ul>
      );
    case 'review_done':
      if (!event.review) return null;
      return (
        <>
          <p className="pre">{event.review.summary}</p>
          {event.review.findings.length === 0 ? (
            <p className="muted">No findings.</p>
          ) : (
            <ul>
              {event.review.findings.map((finding, i) => (
                <li key={i} className="pre">
                  <span className="severity" data-severity={finding.severity}>{finding.severity}</span>{' '}
                  {finding.file && <code>{finding.file}</code>} {finding.message}
                </li>
              ))}
            </ul>
          )}
        </>
      );
    case 'approve':
      return <p className="muted">Commit <code>{short(event.sha)}</code></p>;
    case 'reject':
      return <p className="pre">{event.comment}</p>;
    case 'published':
      return <p className="muted break"><code>{event.ref}</code> at <code>{short(event.sha)}</code></p>;
    case 'failed':
      return <p className="pre">{event.reason}</p>;
    default:
      return null;
  }
}

function Actions({ run, url }: { run: Run; url: string }) {
  const [comment, setComment] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (run.state === 'DONE' || run.state === 'CANCELLED') return null;

  async function act(action: HumanAction) {
    setBusy(true);
    setError(null);
    try {
      await api(url, action);
      setComment('');
      setConfirming(false);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  function sendBack(event: FormEvent) {
    event.preventDefault();
    void act({ type: 'reject', comment });
  }

  const { headSha } = run;
  return (
    <section className="actions" aria-label="Actions">
      {run.state === 'AWAITING_APPROVAL' && headSha && (
        <>
          <button className="primary" disabled={busy} onClick={() => act({ type: 'approve', sha: headSha })}>
            Approve <code>{short(headSha)}</code>
          </button>
          <form onSubmit={sendBack}>
            <label htmlFor="comment">What should change?</label>
            <textarea id="comment" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
            <button disabled={busy || comment.trim() === ''}>Send back</button>
          </form>
        </>
      )}
      {run.state === 'NEEDS_ATTENTION' && (
        <button className="primary" disabled={busy} onClick={() => act({ type: 'retry' })}>
          Retry
        </button>
      )}
      {confirming ? (
        <p className="confirm">
          Cancel this run? It cannot be resumed.{' '}
          <button className="danger" disabled={busy} onClick={() => act({ type: 'cancel' })}>
            Yes, cancel it
          </button>{' '}
          <button autoFocus onClick={() => setConfirming(false)}>
            Keep it
          </button>
        </p>
      ) : (
        <button onClick={() => setConfirming(true)}>Cancel run</button>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

function lineKind(line: string): string | undefined {
  if (line.startsWith('diff ') || line.startsWith('+++') || line.startsWith('---')) return 'file';
  if (line.startsWith('@@')) return 'hunk';
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'del';
  return undefined;
}

function Diff({ url, version }: { url: string; version: number }) {
  const { data, error } = useData<{ diff: string }>(url, version);
  if (!data) {
    return error ? <p className="error" role="alert">Could not load the diff: {error}</p> : <p className="empty">Loading…</p>;
  }
  if (!data.diff) return <p className="empty">No changes yet.</p>;
  return (
    <pre className="diff" tabIndex={0} aria-label="Diff">
      {data.diff.split('\n').map((line, i) => (
        <span key={i} data-kind={lineKind(line)}>
          {line + '\n'}
        </span>
      ))}
    </pre>
  );
}
