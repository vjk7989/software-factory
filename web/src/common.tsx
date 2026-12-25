import { useEffect, useRef, useState } from 'react';
import type { Run, RunState } from '../../src/contract.ts';

export const STAGES: { state: RunState; name: string }[] = [
  { state: 'QUEUED', name: 'Queue' },
  { state: 'BUILDING', name: 'Build' },
  { state: 'CHECKING', name: 'Check' },
  { state: 'REVIEWING', name: 'Review' },
  { state: 'AWAITING_APPROVAL', name: 'Approve' },
  { state: 'PUBLISHING', name: 'Publish' },
  { state: 'DONE', name: 'Done' },
];

const LABELS: Record<RunState, string> = {
  QUEUED: 'Queued',
  BUILDING: 'Building',
  CHECKING: 'Checking',
  REVIEWING: 'Reviewing',
  AWAITING_APPROVAL: 'Awaiting approval',
  PUBLISHING: 'Publishing',
  DONE: 'Done',
  NEEDS_ATTENTION: 'Needs attention',
  CANCELLED: 'Cancelled',
};

export const label = (state: RunState) => LABELS[state];
export const needsYou = (run: Run) => run.state === 'AWAITING_APPROVAL' || run.state === 'NEEDS_ATTENTION';
export const runHref = (run: Run) => `#/runs/${encodeURIComponent(run.id)}`;
export const short = (sha: string) => sha.slice(0, 8);

export function Badge({ state }: { state: RunState }) {
  return (
    <span className="badge" data-state={state}>
      {label(state)}
    </span>
  );
}

export function Time({ at }: { at: string }) {
  return <time dateTime={at}>{new Date(at).toLocaleString()}</time>;
}

export async function api<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(
    url,
    body === undefined
      ? undefined
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
  );
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) throw new Error(data?.error ?? `Request failed (${response.status})`);
  return data as T;
}

/** Fetches `url` again whenever `version` changes, keeping the old data meanwhile. */
export function useData<T>(url: string, version: number): { data: T | null; error: string | null } {
  const [result, setResult] = useState<{ url: string; data: T | null; error: string | null }>({
    url,
    data: null,
    error: null,
  });
  const sent = useRef(0);
  const applied = useRef(0);
  useEffect(() => {
    // Any reply newer than the one shown is used, so a stream of changes cannot starve the page.
    const seq = ++sent.current;
    const apply = (next: (old: T | null) => { data: T | null; error: string | null }) => {
      if (seq < applied.current) return;
      applied.current = seq;
      setResult((old) => ({ url, ...next(old.url === url ? old.data : null) }));
    };
    api<T>(url).then(
      (data) => apply(() => ({ data, error: null })),
      (error: Error) => apply((data) => ({ data, error: error.message })),
    );
  }, [url, version]);
  return result.url === url ? result : { data: null, error: null };
}

/** A number that grows on every server change and on every (re)connect. */
export function useChanges(): { version: number; live: boolean } {
  const [version, setVersion] = useState(0);
  const [live, setLive] = useState(true);
  useEffect(() => {
    let source: EventSource;
    let timer: number | undefined;
    const bump = () => setVersion((v) => v + 1);
    const connect = () => {
      source = new EventSource('/api/events');
      source.onopen = () => {
        setLive(true);
        bump();
      };
      source.onmessage = bump;
      source.onerror = () => {
        setLive(false);
        // The browser retries by itself unless it has given up.
        if (source.readyState === EventSource.CLOSED) timer = window.setTimeout(connect, 3000);
      };
    };
    connect();
    return () => {
      window.clearTimeout(timer);
      source.close();
    };
  }, []);
  return { version, live };
}
