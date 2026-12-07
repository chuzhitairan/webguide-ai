import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseSharedExperience, sharedLookupLifetimeMs, sharedLookupLimit } from './shared-lookup.js';
import type { SharedExperienceInput, SharedExperience } from './shared-lookup.js';

export function openSharedLookupStore(file: string) {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('CREATE TABLE IF NOT EXISTS experience_entries (' +
      'id TEXT PRIMARY KEY NOT NULL, site TEXT NOT NULL, payload TEXT NOT NULL, updated_at INTEGER NOT NULL) STRICT');
    db.exec('CREATE INDEX IF NOT EXISTS experience_by_site ON experience_entries(site, updated_at DESC, id DESC)');
    db.exec('CREATE INDEX IF NOT EXISTS experience_by_age ON experience_entries(updated_at)');
  } catch (error) {
    db.close();
    throw error;
  }
  const save = db.prepare('INSERT INTO experience_entries (id, site, payload, updated_at) VALUES (?, ?, ?, ?) ' +
    'ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at');
  const expire = db.prepare('DELETE FROM experience_entries WHERE updated_at <= ?');
  const trim = db.prepare('DELETE FROM experience_entries WHERE site = ? AND id NOT IN (' +
    'SELECT id FROM experience_entries WHERE site = ? ORDER BY updated_at DESC, id DESC LIMIT ?)');
  const list = db.prepare('SELECT id, payload, updated_at FROM experience_entries WHERE site = ? AND updated_at > ? ' +
    'ORDER BY updated_at DESC, id DESC LIMIT ?');

  return {
    save(entry: SharedExperienceInput) {
      const now = Date.now();
      const payload = JSON.stringify(entry);
      // 同一份公开线索在任意安装上重传都使用同一个 ID。
      const id = createHash('sha256').update(payload).digest('hex');
      db.exec('BEGIN IMMEDIATE');
      try {
        save.run(id, entry.site, payload, now);
        expire.run(now - sharedLookupLifetimeMs);
        trim.run(entry.site, entry.site, sharedLookupLimit);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return id;
    },
    list(site: string): SharedExperience[] {
      const rows = list.all(site, Date.now() - sharedLookupLifetimeMs, sharedLookupLimit);
      return rows.flatMap(row => {
        const entry = parseSharedExperience(JSON.parse(String(row.payload)));
        return entry ? [{ ...entry, id: String(row.id), expiresAt: Number(row.updated_at) + sharedLookupLifetimeMs }] : [];
      });
    },
    close() { db.close(); },
  };
}

export type SharedLookupStore = ReturnType<typeof openSharedLookupStore>;
