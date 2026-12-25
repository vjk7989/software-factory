import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Run, Store, StoredEvent } from '../contract.ts';

// Runs are stored as JSON; rowid breaks ties between equal creation times.
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, at TEXT NOT NULL, event TEXT NOT NULL,
    accepted INTEGER NOT NULL, refusal TEXT, from_state TEXT NOT NULL, to_state TEXT NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events
    BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
  CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events
    BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
`;

export function openStore(file: string): Store {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file, { timeout: 10_000 });
  // One factory per data folder: the lock is held until the database is closed or the process ends.
  // The timeout above gives a factory that is still stopping time to finish.
  try {
    db.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT');
  } catch (error) {
    db.close();
    if ((error as { errcode?: number }).errcode !== 5) throw error; // 5: SQLITE_BUSY
    throw new Error(`another factory is already using ${dirname(file)}`);
  }
  // Without this, INSERT OR REPLACE deletes rows without firing the delete trigger.
  db.exec('PRAGMA recursive_triggers = ON');
  db.exec(SCHEMA);

  const getRun = (id: string): Run | null => {
    const row = db.prepare('SELECT data FROM runs WHERE id = ?').get(id);
    return row ? (JSON.parse(row.data as string) as Run) : null;
  };

  return {
    createRun({ title, description }, now) {
      const run: Run = {
        id: randomUUID(), title, description, state: 'QUEUED', attempt: 0, triesUsed: 0,
        baseSha: null, branch: null, worktreePath: null,
        headSha: null, checkedSha: null, reviewedSha: null, approvedSha: null,
        feedback: null, reason: null, createdAt: now, updatedAt: now,
      };
      db.prepare('INSERT INTO runs (id, created_at, data) VALUES (?, ?, ?)').run(run.id, now, JSON.stringify(run));
      return run;
    },

    getRun,

    listRuns() {
      const rows = db.prepare('SELECT data FROM runs ORDER BY created_at DESC, rowid DESC').all();
      return rows.map((row) => JSON.parse(row.data as string) as Run);
    },

    apply(runId, event, transition, config, now) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const run = getRun(runId);
        if (!run) throw new Error(`Unknown run: ${runId}`);
        const result = transition(run, event, config, now);
        if (result.ok) {
          db.prepare('UPDATE runs SET data = ? WHERE id = ?').run(JSON.stringify(result.run), runId);
        }
        db.prepare(
          'INSERT INTO events (run_id, at, event, accepted, refusal, from_state, to_state) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).run(
          runId, now, JSON.stringify(event), result.ok ? 1 : 0, result.ok ? null : result.reason,
          run.state, result.ok ? result.run.state : run.state,
        );
        db.exec('COMMIT');
        return result;
      } catch (error) {
        // SQLite may already have rolled back by itself.
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
    },

    events(runId) {
      const rows = db.prepare('SELECT * FROM events WHERE run_id = ? ORDER BY seq').all(runId);
      return rows.map((row): StoredEvent => ({
        seq: row.seq as number,
        runId: row.run_id as string,
        at: row.at as string,
        event: JSON.parse(row.event as string),
        accepted: row.accepted === 1,
        refusal: row.refusal as string | null,
        from: row.from_state as StoredEvent['from'],
        to: row.to_state as StoredEvent['to'],
      }));
    },

    close() {
      db.close();
    },
  };
}
