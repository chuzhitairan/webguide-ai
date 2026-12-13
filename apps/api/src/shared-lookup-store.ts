import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ensureExperiencePauseColumn, writeExperienceTransaction } from './experience-database.js';
import { isSharedNavigation, parseSharedExperience, sharedLookupLifetimeMs, sharedLookupLimit } from '@webguide/shared/shared-lookup';
import type { SharedExperienceInput, SharedExperience } from '@webguide/shared/shared-lookup';

type CatalogRow = { id: unknown; payload: unknown; updated_at: unknown; paused_reason?: unknown };

function readEntry(row: CatalogRow): SharedExperience | undefined {
  const entry = parseSharedExperience(JSON.parse(String(row.payload)));
  if (entry) return { ...entry, id: String(row.id), expiresAt: Number(row.updated_at) + sharedLookupLifetimeMs };
}

function readReviewEntry(row: CatalogRow) {
  const entry = readEntry(row);
  if (entry) return { ...entry, pausedReason: typeof row.paused_reason === 'string' ? row.paused_reason : undefined };
}

export function openSharedLookupStore(file: string) {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('CREATE TABLE IF NOT EXISTS experience_entries (' +
      'id TEXT PRIMARY KEY NOT NULL, site TEXT NOT NULL, payload TEXT NOT NULL, updated_at INTEGER NOT NULL, paused_reason TEXT) STRICT');
    ensureExperiencePauseColumn(db, 'experience_entries');
    db.exec('CREATE INDEX IF NOT EXISTS experience_by_site ON experience_entries(site, updated_at DESC, id DESC)');
    db.exec('CREATE INDEX IF NOT EXISTS experience_by_age ON experience_entries(updated_at)');
  } catch (error) {
    db.close();
    throw error;
  }
  const save = db.prepare(`INSERT INTO experience_entries (id, site, payload, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at WHERE paused_reason IS NULL`);
  const expire = db.prepare('DELETE FROM experience_entries WHERE paused_reason IS NULL AND updated_at <= ?');
  const trim = db.prepare(`DELETE FROM experience_entries WHERE site = ? AND paused_reason IS NULL AND id NOT IN (
    SELECT id FROM experience_entries WHERE site = ? AND paused_reason IS NULL ORDER BY (id = ?) DESC, updated_at DESC, id DESC LIMIT ?)`);
  const list = db.prepare(`SELECT id, payload, updated_at FROM experience_entries
    WHERE site = ? AND paused_reason IS NULL AND updated_at > ? ORDER BY updated_at DESC, id DESC LIMIT ?`);
  const listForReview = db.prepare(`SELECT id, payload, updated_at, paused_reason FROM experience_entries
    WHERE site = ? ORDER BY updated_at DESC, id DESC`);
  const findForReview = db.prepare('SELECT id, site, payload, updated_at, paused_reason FROM experience_entries WHERE id = ?');
  const pause = db.prepare('UPDATE experience_entries SET paused_reason = ? WHERE id = ?');
  const resume = db.prepare(`UPDATE experience_entries SET paused_reason = NULL, updated_at = ?
    WHERE id = ? AND paused_reason IS NOT NULL`);

  return {
    save(entry: SharedExperienceInput) {
      const now = Date.now();
      const payload = JSON.stringify(entry);
      // 收尾证据是同一路线的新能力。更新它时保留原编号和使用记录。
      const identity = isSharedNavigation(entry) ? JSON.stringify({ ...entry, completion: undefined }) : payload;
      const id = createHash('sha256').update(identity).digest('hex');
      writeExperienceTransaction(db, () => {
        save.run(id, entry.site, payload, now);
        expire.run(now - sharedLookupLifetimeMs);
        trim.run(entry.site, entry.site, '', sharedLookupLimit);
      });
      return id;
    },
    list(site: string): SharedExperience[] {
      const rows = list.all(site, Date.now() - sharedLookupLifetimeMs, sharedLookupLimit);
      return (rows as CatalogRow[]).map(readEntry).filter(entry => entry !== undefined);
    },
    listForReview(site: string) {
      return (listForReview.all(site) as CatalogRow[]).map(readReviewEntry).filter(entry => entry !== undefined);
    },
    findForReview(id: string) {
      const row = findForReview.get(id) as CatalogRow | undefined;
      if (row) return readReviewEntry(row);
    },
    pause(id: string, reason: string) {
      return Boolean(pause.run(reason, id).changes);
    },
    resume(id: string) {
      return writeExperienceTransaction(db, () => {
        const row = findForReview.get(id);
        if (!row) return false;
        if (resume.run(Date.now(), id).changes) trim.run(row.site, row.site, id, sharedLookupLimit);
        return true;
      });
    },
    close() { db.close(); },
  };
}

export type SharedLookupStore = ReturnType<typeof openSharedLookupStore>;
