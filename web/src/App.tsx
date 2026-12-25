import { useEffect, useState } from 'react';
import type { FactoryConfig, Run } from '../../src/contract.ts';
import { useChanges, useData } from './common.tsx';
import { RunPage } from './RunPage.tsx';
import { Blueprint, Board, NewRun, Runs } from './views.tsx';

const NAV = [
  ['blueprint', 'Blueprint'],
  ['board', 'Board'],
  ['runs', 'Runs'],
  ['new', 'New run'],
] as const;

function useHash(): string[] {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const read = () => setHash(window.location.hash);
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  return hash.replace(/^#\/?/, '').split('/');
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

export function App() {
  const [page = '', id] = useHash();
  const view = NAV.some(([key]) => key === page) ? page : 'blueprint';
  const { version, live } = useChanges();
  const { data, error } = useData<{ config: FactoryConfig; runs: Run[] }>('/api/state', version);

  let content;
  if (view === 'runs' && id) {
    content = <RunPage key={id} id={safeDecode(id)} version={version} />;
  } else if (view === 'new') {
    content = <NewRun />;
  } else if (!data) {
    content = error ? null : <p className="empty">Loading…</p>;
  } else if (view === 'board') {
    content = <Board runs={data.runs} />;
  } else if (view === 'runs') {
    content = <Runs runs={data.runs} />;
  } else {
    content = <Blueprint runs={data.runs} config={data.config} />;
  }

  return (
    <>
      <header>
        <span className="brand">Factory</span>
        <nav aria-label="Views">
          {NAV.map(([key, name]) => (
            <a key={key} href={`#/${key}`} aria-current={view === key ? 'page' : undefined}>
              {name}
            </a>
          ))}
        </nav>
      </header>
      <main>
        {!live && <p className="notice" role="status">Connection lost. Reconnecting…</p>}
        {error && <p className="error" role="alert">Could not load the factory: {error}</p>}
        {content}
      </main>
    </>
  );
}
