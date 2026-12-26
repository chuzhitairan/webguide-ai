/**
 * 跨页到达线索（Arrival Hint）存储实现（MySQL 8 生产实现 + 内存测试实现）。
 *
 * 承载 `GET /api/v1/experience/arrival-hint` 与 `POST /api/v1/experience/evidence`：
 * - 按站点与目标摘要记录经浏览器核验的到达区域线索（单站保留最近 30 条未停用有效线索）；
 * - 当同一目标在有效期内指向两个不同目的页时自动暂停提示，避免误导；
 * - 命中线索时按 `(trial_id, hint_id)` 幂等计数，并由后台 Worker 定时清理过期记录。
 */
import type { Pool, PoolConnection } from 'mysql2/promise';
import { parseArrivalHint } from '@webguide/shared/arrival-hint';
import type { ArrivalEvidence, ArrivalHint } from '@webguide/shared/arrival-hint';
import type { ExperienceEvidence } from '@webguide/shared/experience-evidence';
import { sharedLookupLifetimeMs, sharedLookupLimit } from '@webguide/shared/shared-lookup';
import { experienceHash } from '../experience-identity.js';
import { inTransaction, rows } from './database.js';

export type ExperienceTally = { matched: number; mismatch: number };
export type ArrivalHintReview = ArrivalHint & {
  site: string;
  lookupKey: string;
  expiresAt: number;
  pausedReason?: string;
};

export interface ArrivalHintStore {
  saveEvidence(evidence: ExperienceEvidence): Promise<void>;
  arrivalHint(site: string, key: string): Promise<ArrivalHint | undefined>;
  experienceOutcomes(site: string): Promise<Map<string, ExperienceTally>>;
  listHintsForReview(site: string): Promise<ArrivalHintReview[]>;
  findHintForReview(id: string): Promise<ArrivalHintReview | undefined>;
  pauseHint(id: string, reason: string): Promise<boolean>;
  resumeHint(id: string): Promise<boolean>;
}

function arrivalId(site: string, { key, destinationKey }: ArrivalEvidence) {
  return experienceHash(JSON.stringify([site, key, destinationKey]));
}

async function trimMysqlSiteHints(connection: PoolConnection, site: string, cutoff: number) {
  await connection.execute(
    'DELETE FROM arrival_hints WHERE site = ? AND paused_reason IS NULL AND observed_at <= ?',
    [site, cutoff],
  );
  const overflow = await rows<{ id: string }>(
    connection,
    `SELECT id FROM arrival_hints WHERE site = ? AND paused_reason IS NULL
     ORDER BY observed_at DESC, id DESC LIMIT 100 OFFSET ?`,
    [site, sharedLookupLimit],
  );
  if (overflow.length) {
    await connection.execute(
      `DELETE FROM arrival_hints WHERE id IN (${overflow.map(() => '?').join(', ')})`,
      overflow.map(row => row.id),
    );
  }
}

function toReview(row: {
  id: string;
  site: string;
  lookup_key: string;
  area: ArrivalHint['area'];
  observed_at: number;
  paused_reason: string | null;
}): ArrivalHintReview | undefined {
  const hint = parseArrivalHint(row);
  if (!hint) return;
  return {
    ...hint,
    site: row.site,
    lookupKey: row.lookup_key,
    expiresAt: Number(row.observed_at) + sharedLookupLifetimeMs,
    pausedReason: typeof row.paused_reason === 'string' ? row.paused_reason : undefined,
  };
}

/** 创建基于 MySQL 8 的到达线索存储（生产环境默认实现）。 */
export function createMysqlArrivalHintStore(database: Pool, now = Date.now): ArrivalHintStore {
  return {
    async saveEvidence(evidence) {
      const { site, runId, proof } = evidence;
      const id = arrivalId(site, proof);
      const time = now();
      await inTransaction(database, async connection => {
        await connection.execute(
          `INSERT INTO arrival_hints (id, site, lookup_key, area, source_trial, observed_at)
           VALUES (?, ?, ?, ?, ?, ?) AS incoming
           ON DUPLICATE KEY UPDATE
             area = IF(arrival_hints.paused_reason IS NULL AND arrival_hints.source_trial <> incoming.source_trial, incoming.area, arrival_hints.area),
             observed_at = IF(arrival_hints.paused_reason IS NULL AND arrival_hints.source_trial <> incoming.source_trial, incoming.observed_at, arrival_hints.observed_at),
             source_trial = IF(arrival_hints.paused_reason IS NULL AND arrival_hints.source_trial <> incoming.source_trial, incoming.source_trial, arrival_hints.source_trial)`,
          [id, site, proof.key, proof.area, runId, time],
        );
        await trimMysqlSiteHints(connection, site, time - sharedLookupLifetimeMs);
        if (id === evidence.hintId) {
          await connection.execute(
            `INSERT INTO arrival_outcomes (trial_id, hint_id, site, observed_at)
             VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE observed_at = arrival_outcomes.observed_at`,
            [runId, id, site, time],
          );
        }
      });
    },

    async arrivalHint(site, key) {
      const found = await rows<{ id: string; area: ArrivalHint['area'] }>(
        database,
        `SELECT id, area FROM arrival_hints
         WHERE site = ? AND lookup_key = ? AND paused_reason IS NULL AND observed_at > ? LIMIT 2`,
        [site, key, now() - sharedLookupLifetimeMs],
      );
      return found.length === 1 ? parseArrivalHint(found[0]) : undefined;
    },

    async experienceOutcomes(site) {
      const found = await rows<{ hint_id: string; total: number }>(
        database,
        `SELECT hint_id, COUNT(*) AS total FROM arrival_outcomes
         WHERE site = ? AND observed_at > ? GROUP BY hint_id`,
        [site, now() - sharedLookupLifetimeMs],
      );
      return new Map(found.map(row => [row.hint_id, { matched: Number(row.total), mismatch: 0 }]));
    },

    async listHintsForReview(site) {
      const found = await rows<{
        id: string;
        site: string;
        lookup_key: string;
        area: ArrivalHint['area'];
        observed_at: number;
        paused_reason: string | null;
      }>(
        database,
        `SELECT id, site, lookup_key, area, observed_at, paused_reason FROM arrival_hints
         WHERE site = ? ORDER BY observed_at DESC, id`,
        [site],
      );
      return found.map(toReview).filter((item): item is ArrivalHintReview => item !== undefined);
    },

    async findHintForReview(id) {
      const [found] = await rows<{
        id: string;
        site: string;
        lookup_key: string;
        area: ArrivalHint['area'];
        observed_at: number;
        paused_reason: string | null;
      }>(
        database,
        'SELECT id, site, lookup_key, area, observed_at, paused_reason FROM arrival_hints WHERE id = ?',
        [id],
      );
      return found ? toReview(found) : undefined;
    },

    async pauseHint(id, reason) {
      const [result] = await database.execute('UPDATE arrival_hints SET paused_reason = ? WHERE id = ?', [reason, id]);
      return Boolean((result as { affectedRows?: number }).affectedRows);
    },

    async resumeHint(id) {
      return inTransaction(database, async connection => {
        const [target] = await rows<{ site: string }>(
          connection,
          'SELECT site FROM arrival_hints WHERE id = ? FOR UPDATE',
          [id],
        );
        if (!target) return false;
        const time = now();
        const [result] = await connection.execute(
          'UPDATE arrival_hints SET paused_reason = NULL, observed_at = ? WHERE id = ? AND paused_reason IS NOT NULL',
          [time, id],
        );
        if (!((result as { affectedRows?: number }).affectedRows)) return false;
        await trimMysqlSiteHints(connection, target.site, time - sharedLookupLifetimeMs);
        return true;
      });
    },
  };
}

/** 后台 Worker 周期性清理过期到达线索与命中记录，避免大表扫描落入在线请求路径。 */
export async function pruneArrivalRecords(database: Pool, now = Date.now) {
  const cutoff = now() - sharedLookupLifetimeMs;
  await database.execute('DELETE FROM arrival_outcomes WHERE observed_at <= ? LIMIT 500', [cutoff]);
  await database.execute('DELETE FROM arrival_hints WHERE paused_reason IS NULL AND observed_at <= ? LIMIT 500', [cutoff]);
}

type MemoryHint = {
  id: string;
  site: string;
  lookupKey: string;
  area: ArrivalHint['area'];
  sourceTrial: string;
  observedAt: number;
  pausedReason?: string;
};

/** 创建零外部依赖的内存到达线索存储（用于本地单元测试与 Chromium E2E 回归）。 */
export function createMemoryArrivalHintStore(now = Date.now): ArrivalHintStore {
  const hints = new Map<string, MemoryHint>();
  const outcomes = new Map<string, { site: string; hintId: string; observedAt: number }>();

  function trimSite(site: string, cutoff: number) {
    for (const [id, item] of hints) {
      if (item.site === site && item.pausedReason === undefined && item.observedAt <= cutoff) hints.delete(id);
    }
    const active = [...hints.values()]
      .filter(item => item.site === site && item.pausedReason === undefined)
      .sort((a, b) => b.observedAt - a.observedAt || b.id.localeCompare(a.id));
    for (const stale of active.slice(sharedLookupLimit)) hints.delete(stale.id);
  }

  return {
    async saveEvidence(evidence) {
      const { site, runId, proof } = evidence;
      const time = now();
      const cutoff = time - sharedLookupLifetimeMs;
      for (const [key, item] of outcomes) if (item.observedAt <= cutoff) outcomes.delete(key);
      const id = arrivalId(site, proof);
      const existing = hints.get(id);
      if (!existing) {
        hints.set(id, { id, site, lookupKey: proof.key, area: proof.area, sourceTrial: runId, observedAt: time });
      } else if (existing.pausedReason === undefined && existing.sourceTrial !== runId) {
        existing.area = proof.area;
        existing.sourceTrial = runId;
        existing.observedAt = time;
      }
      trimSite(site, cutoff);
      if (id === evidence.hintId) {
        const outcomeKey = `${runId}:${id}`;
        if (!outcomes.has(outcomeKey)) outcomes.set(outcomeKey, { site, hintId: id, observedAt: time });
      }
    },

    async arrivalHint(site, key) {
      const cutoff = now() - sharedLookupLifetimeMs;
      const matches = [...hints.values()].filter(
        item => item.site === site && item.lookupKey === key && item.pausedReason === undefined && item.observedAt > cutoff,
      );
      return matches.length === 1 ? parseArrivalHint({ id: matches[0].id, area: matches[0].area }) : undefined;
    },

    async experienceOutcomes(site) {
      const cutoff = now() - sharedLookupLifetimeMs;
      const result = new Map<string, ExperienceTally>();
      for (const item of outcomes.values()) {
        if (item.site !== site || item.observedAt <= cutoff) continue;
        const current = result.get(item.hintId) ?? { matched: 0, mismatch: 0 };
        current.matched += 1;
        result.set(item.hintId, current);
      }
      return result;
    },

    async listHintsForReview(site) {
      return [...hints.values()]
        .filter(item => item.site === site)
        .sort((a, b) => b.observedAt - a.observedAt || a.id.localeCompare(b.id))
        .map(item => ({
          id: item.id,
          area: item.area,
          site: item.site,
          lookupKey: item.lookupKey,
          expiresAt: item.observedAt + sharedLookupLifetimeMs,
          pausedReason: item.pausedReason,
        }));
    },

    async findHintForReview(id) {
      const item = hints.get(id);
      if (!item) return;
      return {
        id: item.id,
        area: item.area,
        site: item.site,
        lookupKey: item.lookupKey,
        expiresAt: item.observedAt + sharedLookupLifetimeMs,
        pausedReason: item.pausedReason,
      };
    },

    async pauseHint(id, reason) {
      const item = hints.get(id);
      if (!item) return false;
      item.pausedReason = reason;
      return true;
    },

    async resumeHint(id) {
      const item = hints.get(id);
      if (!item || item.pausedReason === undefined) return false;
      const time = now();
      item.pausedReason = undefined;
      item.observedAt = time;
      trimSite(item.site, time - sharedLookupLifetimeMs);
      return true;
    },
  };
}
