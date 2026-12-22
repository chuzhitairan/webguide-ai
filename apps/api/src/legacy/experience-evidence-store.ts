import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArrivalHint } from '@webguide/shared/arrival-hint';
import type { ArrivalEvidence } from '@webguide/shared/arrival-hint';
import { ensureExperiencePauseColumn, writeExperienceTransaction } from './experience-database.js';
import type { ExperienceEvidence } from '@webguide/shared/experience-evidence';
import { sharedLookupLifetimeMs, sharedLookupLimit } from '@webguide/shared/shared-lookup';

/**
 * 到达线索（Arrival Hint）SQLite 存储。
 * 承载 `/api/v1/experience/arrival-hint` 与 `/api/v1/experience/evidence`（仅 `kind: 'arrival'`），
 * 记录匿名页面到达区域线索及线索命中统计。
 */

type ExperienceTally = { matched: number; mismatch: number };
const outcomeCleanupIntervalMs = 86_400_000;

function readHintForReview(row: Record<string, unknown>) {
  const hint = parseArrivalHint(row);
  if (hint) return { ...hint, site: String(row.site), lookupKey: String(row.lookup_key),
    expiresAt: Number(row.observed_at) + sharedLookupLifetimeMs,
    pausedReason: typeof row.paused_reason === 'string' ? row.paused_reason : undefined };
}

export function openExperienceEvidenceStore(file: string) {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  // 保留既有表名，生产数据卷中的到达线索与命中统计可无缝继续读取。
  db.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS trial_experience_outcomes (
      trial_id TEXT NOT NULL,
      experience_id TEXT NOT NULL,
      site TEXT NOT NULL,
      outcome TEXT NOT NULL CHECK (outcome IN ('used', 'matched', 'mismatch')),
      observed_at INTEGER NOT NULL,
      PRIMARY KEY (trial_id, experience_id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS trial_experience_by_site ON trial_experience_outcomes(site, observed_at);
    CREATE TABLE IF NOT EXISTS trial_arrival_hints (
      id TEXT PRIMARY KEY NOT NULL,
      site TEXT NOT NULL,
      lookup_key TEXT NOT NULL,
      area TEXT NOT NULL,
      source_trial TEXT NOT NULL,
      observed_at INTEGER NOT NULL,
      paused_reason TEXT
    ) STRICT;
    CREATE INDEX IF NOT EXISTS trial_arrival_lookup ON trial_arrival_hints(site, lookup_key, observed_at);
    CREATE INDEX IF NOT EXISTS trial_experience_by_age ON trial_experience_outcomes(observed_at);
  `);
  ensureExperiencePauseColumn(db, 'trial_arrival_hints');
  const recordVerifiedOutcome = db.prepare(`INSERT INTO trial_experience_outcomes (trial_id, experience_id, site, outcome, observed_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT (trial_id, experience_id) DO UPDATE SET
      outcome = excluded.outcome, observed_at = excluded.observed_at
    WHERE trial_experience_outcomes.site = excluded.site AND trial_experience_outcomes.outcome = 'used'`);
  const recentOutcomes = db.prepare(`SELECT experience_id, outcome, COUNT(*) AS count FROM trial_experience_outcomes
    WHERE site = ? AND observed_at > ? AND outcome IN ('matched', 'mismatch') GROUP BY experience_id, outcome`);
  const expireOutcomes = db.prepare('DELETE FROM trial_experience_outcomes WHERE observed_at <= ?');
  const saveArrival = db.prepare(`INSERT INTO trial_arrival_hints (id, site, lookup_key, area, source_trial, observed_at)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET
      area = excluded.area, source_trial = excluded.source_trial, observed_at = excluded.observed_at
    WHERE paused_reason IS NULL AND source_trial <> excluded.source_trial`);
  const findArrivals = db.prepare(`SELECT id, area FROM trial_arrival_hints
    WHERE site = ? AND lookup_key = ? AND paused_reason IS NULL AND observed_at > ? LIMIT 2`);
  const expireArrivals = db.prepare('DELETE FROM trial_arrival_hints WHERE paused_reason IS NULL AND observed_at <= ?');
  const trimArrivals = db.prepare(`DELETE FROM trial_arrival_hints WHERE site = ? AND paused_reason IS NULL AND id NOT IN (
    SELECT id FROM trial_arrival_hints WHERE site = ? AND paused_reason IS NULL ORDER BY (id = ?) DESC, observed_at DESC, id LIMIT ?)`);
  const listForReview = db.prepare(`SELECT id, site, lookup_key, area, observed_at, paused_reason FROM trial_arrival_hints
    WHERE site = ? ORDER BY observed_at DESC, id`);
  const findForReview = db.prepare(`SELECT id, site, lookup_key, area, observed_at, paused_reason FROM trial_arrival_hints WHERE id = ?`);
  const pause = db.prepare('UPDATE trial_arrival_hints SET paused_reason = ? WHERE id = ?');
  const resume = db.prepare(`UPDATE trial_arrival_hints SET paused_reason = NULL, observed_at = ?
    WHERE id = ? AND paused_reason IS NOT NULL`);
  let nextOutcomeCleanup = 0;

  function saveVerifiedArrival(site: string, runId: string, { key, destinationKey, area }: ArrivalEvidence, now: number) {
    // 同一目标到达同一目的页时归到一条，只保存摘要与区域类别。
    const id = createHash('sha256').update(JSON.stringify([site, key, destinationKey])).digest('hex');
    saveArrival.run(id, site, key, area, runId, now);
    expireArrivals.run(now - sharedLookupLifetimeMs);
    trimArrivals.run(site, site, '', sharedLookupLimit);
    return id;
  }

  function cleanExpiredOutcomes() {
    const now = Date.now();
    if (now < nextOutcomeCleanup) return;
    expireOutcomes.run(now - sharedLookupLifetimeMs);
    nextOutcomeCleanup = now + outcomeCleanupIntervalMs;
  }

  return {
    saveEvidence(evidence: ExperienceEvidence) {
      const { site, runId } = evidence;
      cleanExpiredOutcomes();
      writeExperienceTransaction(db, () => {
        const now = Date.now();
        const id = saveVerifiedArrival(site, runId, evidence.proof, now);
        // 只有实际到达与收到的线索一致才计为命中。
        if (id === evidence.hintId) recordVerifiedOutcome.run(runId, id, site, 'matched', now);
      });
    },
    arrivalHint(site: string, key: string) {
      const results = findArrivals.all(site, key, Date.now() - sharedLookupLifetimeMs);
      // 同一目标曾到过不同页面时，让现场观察来决定。
      return results.length === 1 ? parseArrivalHint(results[0]) : undefined;
    },
    experienceOutcomes(site: string): Map<string, ExperienceTally> {
      const results = new Map<string, ExperienceTally>();
      for (const row of recentOutcomes.all(site, Date.now() - sharedLookupLifetimeMs)) {
        const { experience_id, outcome, count } = row;
        const id = String(experience_id);
        const tally = results.get(id) ?? { matched: 0, mismatch: 0 };
        if (outcome === 'matched' || outcome === 'mismatch') tally[outcome] = Number(count);
        results.set(id, tally);
      }
      return results;
    },
    listHintsForReview(site: string) {
      return listForReview.all(site).map(readHintForReview).filter(hint => hint !== undefined);
    },
    findHintForReview(id: string) {
      const row = findForReview.get(id);
      if (row) return readHintForReview(row);
    },
    pauseHint(id: string, reason: string) {
      return Boolean(pause.run(reason, id).changes);
    },
    resumeHint(id: string) {
      return writeExperienceTransaction(db, () => {
        const row = findForReview.get(id);
        if (!row) return false;
        if (resume.run(Date.now(), id).changes) trimArrivals.run(row.site, row.site, id, sharedLookupLimit);
        return true;
      });
    },
    close() { db.close(); },
  };
}

export type ExperienceEvidenceStore = ReturnType<typeof openExperienceEvidenceStore>;
