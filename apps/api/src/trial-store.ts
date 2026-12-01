import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { TrialRecord } from './trial-record.js';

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
  `);
  const insert = db.prepare(`INSERT INTO trial_records (id, received_at, site, outcome, payload)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`);
  const find = db.prepare('SELECT payload FROM trial_records WHERE id = ?');

  return {
    save(record: TrialRecord): 'created' | 'duplicate' | 'conflict' {
      // 请求发出后可能收不到响应。相同内容用同一个 ID 重试，只存一条。
      const payload = JSON.stringify(record);
      if (insert.run(record.id, new Date().toISOString(), record.site, record.outcome, payload).changes) return 'created';
      return find.get(record.id)?.payload === payload ? 'duplicate' : 'conflict';
    },
    close() { db.close(); },
  };
}

export type TrialStore = ReturnType<typeof openTrialStore>;
