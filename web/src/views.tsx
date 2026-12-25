import { useState, type FormEvent } from 'react';
import type { FactoryConfig, Run, RunState } from '../../src/contract.ts';
import { api, Badge, label, needsYou, runHref, STAGES, Time } from './common.tsx';

const OFF_LINE: RunState[] = ['NEEDS_ATTENTION', 'CANCELLED'];

function Squares({ runs }: { runs: Run[] }) {
  return (
    <span className="squares">
      {runs.map((run) => {
        const name = `${run.title} (${label(run.state)})`;
        return <a key={run.id} className="square" data-state={run.state} href={runHref(run)} title={name} aria-label={name} />;
      })}
    </span>
  );
}

const Empty = () => (
  <p className="empty">
    No runs yet. <a href="#/new">Start the first one.</a>
  </p>
);

export function Blueprint({ runs, config }: { runs: Run[]; config: FactoryConfig }) {
  const waiting = runs.filter(needsYou);
  return (
    <>
      <h1>Blueprint</h1>
      <p className="muted break">
        {config.repoPath} on {config.baseBranch}
      </p>
      {waiting.length > 0 && (
        <section className="notice">
          <strong>{waiting.length === 1 ? '1 run needs you' : `${waiting.length} runs need you`}</strong>
          <ul>
            {waiting.map((run) => (
              <li key={run.id}>
                <a href={runHref(run)}>{run.title}</a> <Badge state={run.state} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <ol className="line">
        {STAGES.map((stage) => {
          const here = runs.filter((run) => run.state === stage.state);
          return (
            <li key={stage.state} className="station" data-state={stage.state}>
              <h2>
                {stage.name} <span className="muted">{here.length}</span>
              </h2>
              <Squares runs={here} />
            </li>
          );
        })}
      </ol>
      {OFF_LINE.map((state) => {
        const off = runs.filter((run) => run.state === state);
        return off.length === 0 ? null : (
          <p key={state} className="offline">
            {label(state)} ({off.length}) <Squares runs={off} />
          </p>
        );
      })}
      {runs.length === 0 && <Empty />}
    </>
  );
}

export function Board({ runs }: { runs: Run[] }) {
  const columns = [...STAGES, ...OFF_LINE.map((state) => ({ state, name: label(state) }))];
  return (
    <>
      <h1>Board</h1>
      {runs.length === 0 && <Empty />}
      <div className="board">
        {columns.map((column) => {
          const here = runs.filter((run) => run.state === column.state);
          return (
            <section key={column.state} className="column" data-state={column.state} data-empty={here.length === 0}>
              <h2>
                {column.name} <span className="muted">{here.length}</span>
              </h2>
              {here.map((run) => (
                <a key={run.id} className="card" href={runHref(run)}>
                  <span>{run.title}</span>
                  <span className="muted">Attempt {run.attempt}</span>
                </a>
              ))}
            </section>
          );
        })}
      </div>
    </>
  );
}

export function Runs({ runs }: { runs: Run[] }) {
  return (
    <>
      <h1>Runs</h1>
      {runs.length === 0 ? (
        <Empty />
      ) : (
        <ul className="list">
          {runs.map((run) => (
            <li key={run.id}>
              <Badge state={run.state} />
              <a href={runHref(run)}>{run.title}</a>
              <span className="muted">Attempt {run.attempt}</span>
              <span className="muted">
                <Time at={run.updatedAt} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function NewRun() {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { run } = await api<{ run: Run }>('/api/runs', { title, description });
      window.location.hash = runHref(run);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <h1>New run</h1>
      <form onSubmit={submit}>
        <label htmlFor="title">Title</label>
        <input id="title" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        <label htmlFor="description">Description</label>
        <textarea
          id="description"
          rows={10}
          maxLength={20000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy || title.trim() === ''}>
          {busy ? 'Creating…' : 'Create run'}
        </button>
      </form>
    </>
  );
}
