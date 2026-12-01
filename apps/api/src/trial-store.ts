import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { TrialRecord, TrialSnapshot } from './trial-record.js';

export function openTrialStore(file: string) {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS trial_records (
      id TEXT PRIMARY KEY NOT NULL,
      received_at TEXT NOT NULL,
      site TEXT NOT NULL,
      outcome TEXT NOT NULL,
      payload TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS trial_progress (
      id TEXT PRIMARY KEY NOT NULL,
      revision INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      payload TEXT NOT NULL
    ) STRICT;
  `);
  const insert = db.prepare(`INSERT INTO trial_records (id, received_at, site, outcome, payload)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`);
  const find = db.prepare('SELECT payload FROM trial_records WHERE id = ?');
  // 新旧进度有可能乱序到达。保留同一试次最新的版本，补填反馈由另一张表保存。
  const updateProgress = db.prepare(`INSERT INTO trial_progress (id, revision, updated_at, payload)
    VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET
      revision = excluded.revision, updated_at = excluded.updated_at, payload = excluded.payload
    WHERE excluded.revision > trial_progress.revision`);

  return {
    save(record: TrialRecord): 'created' | 'duplicate' | 'conflict' {
      // 请求发出后可能收不到响应。相同内容用同一个 ID 重试，只存一条。
      const payload = JSON.stringify(record);
      if (insert.run(record.id, new Date().toISOString(), record.site, record.outcome, payload).changes) return 'created';
      return find.get(record.id)?.payload === payload ? 'duplicate' : 'conflict';
    },
    saveProgress(snapshot: TrialSnapshot) {
      updateProgress.run(snapshot.id, snapshot.revision, new Date().toISOString(), JSON.stringify(snapshot));
    },
    close() { db.close(); },
  };
}

export type TrialStore = ReturnType<typeof openTrialStore>;
