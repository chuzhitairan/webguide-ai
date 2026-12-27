/**
 * Web 治理控制台只读查询模型与冲突检测工具。
 *
 * 提供游标分页站点列表、30 天命中/失配趋势补零聚合、已停用条目列表、
 * 个人当日托管用量汇总、脱敏公开目录快照导出及同起点同控件多目的地冲突检测。
 */
import type { Pool } from 'mysql2/promise';
import type { DirectoryStatus, OutcomeDay, PublicDirectory } from '@webguide/shared/console';
import { isSharedNavigation, sharedLookupLifetimeMs } from '@webguide/shared/shared-lookup';
import type { CatalogSnapshot } from '../governance/catalog.js';
import { rows } from '../governance/database.js';

const dayMs = 86_400_000;
export const consolePageSize = 25;

export function createConsoleReads(database: Pool, now = Date.now) {
  return {
    async sites(after: string) {
      const time = now();
      const found = await rows<DirectoryStatus>(database, `SELECT s.site, s.generation,
        (SELECT COUNT(*) FROM catalog_release_entries e WHERE e.release_id = s.current_release AND e.expires_at > ?) AS activeCount,
        (SELECT COUNT(*) FROM experience_candidates c WHERE c.site = s.site AND c.status = 'pending' AND c.received_at > ?) AS pendingCount
        FROM experience_sites s WHERE s.site > ? ORDER BY s.site LIMIT ?`, [time, time - sharedLookupLifetimeMs, after, consolePageSize + 1]);
      const sites = found.slice(0, consolePageSize);
      return { sites, next: found.length > consolePageSize ? sites.at(-1)?.site : undefined };
    },
    async trends(site: string) {
      const today = Math.floor(now() / dayMs);
      const result = await rows<OutcomeDay>(database, `SELECT d.utc_day AS day, SUM(d.matched) AS matched, SUM(d.mismatch) AS mismatch
        FROM governed_experiences e JOIN governed_versions v ON v.experience_id = e.id
        JOIN experience_outcome_daily d ON d.version_id = v.id
        WHERE e.site = ? AND d.utc_day BETWEEN ? AND ? GROUP BY d.utc_day`, [site, today - 29, today]);
      const days = new Map(result.map(record => [record.day, record]));
      return { days: Array.from({ length: 30 }, (_, index) => {
        const day = today - 29 + index;
        return { day, matched: Number(days.get(day)?.matched ?? 0), mismatch: Number(days.get(day)?.mismatch ?? 0) };
      }), checkedAt: now() };
    },
    async paused(site: string, offset: number) {
      return rows<{ id: string; kind: string; reason: string }>(database, `SELECT id, kind, paused_reason AS reason
        FROM governed_experiences WHERE site = ? AND paused_reason IS NOT NULL ORDER BY id LIMIT ? OFFSET ?`, [site, consolePageSize, offset]);
    },
    async usage(githubId: string) {
      const day = Math.floor(now() / dayMs);
      const summaries = await rows<{ status: string; calls: number; tokens: string; micros: string }>(database,
        `SELECT status, COUNT(*) AS calls, SUM(input_tokens + output_tokens) AS tokens, SUM(cost_microusd) AS micros
         FROM hosted_attempts WHERE utc_day = ? AND github_id = ? GROUP BY status`, [day, githubId]);
      return { day, summaries: summaries.map(row => ({ ...row, tokens: Number(row.tokens), micros: Number(row.micros) })) };
    },
    async publishSnapshot(sites: string[], date: string): Promise<PublicDirectory> {
      const entries = [];
      for (const site of sites) {
        const [row] = await rows<{ generation: number; active: number }>(database, `SELECT s.generation,
          (SELECT COUNT(*) FROM catalog_release_entries e WHERE e.release_id = s.current_release AND e.expires_at > ?) AS active
          FROM experience_sites s WHERE s.site = ? AND s.generation > 0`, [now(), site]);
        if (!row) throw new Error('站点没有可发布目录：' + site);
        const { days } = await this.trends(site);
        entries.push({ site, ...row, matched: days.reduce((sum, day) => sum + day.matched, 0),
          mismatch: days.reduce((sum, day) => sum + day.mismatch, 0) });
      }
      return { version: 1, date, source: 'published', sites: entries };
    },
  };
}

export function directoryConflicts(entries: CatalogSnapshot['entries']) {
  // 同一起点、同一控件、不同首个目的地，是值得人工核看的冲突线索。
  const routes = new Map<string, { label: string; destinations: Set<string> }>();
  for (const entry of entries) {
    if (!isSharedNavigation(entry)) continue;
    const hop = entry.navigation[0];
    if (!hop) continue;
    const key = JSON.stringify([entry.key, hop.scopeKey, hop.control.role, hop.control.label]);
    const group = routes.get(key) ?? { label: hop.control.label, destinations: new Set<string>() };
    group.destinations.add(hop.destinationKey);
    routes.set(key, group);
  }
  return [...routes.values()].filter(group => group.destinations.size > 1)
    .map(group => ({ control: group.label, destinations: group.destinations.size }));
}
