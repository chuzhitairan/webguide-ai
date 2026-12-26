/**
 * Web 治理控制台（`/console/` 与 `/api/v2/console`）的共享类型与公开快照校验器。
 *
 * 定义角色枚举（`user` / `maintainer` / `admin`）、会话结构、目录状态摘要，以及严格键集合校验工具 `exactObject`。
 */
export const consolePath = '/console/';
export const consoleApi = '/api/v2/console';
export const consoleRoles = ['user', 'maintainer', 'admin'] as const;
export type ConsoleRole = typeof consoleRoles[number];
export type ConsoleSession = { role: ConsoleRole; csrf: string };
export type DirectoryStatus = { site: string; generation: number; activeCount: number; pendingCount: number };
export type OutcomeDay = { day: number; matched: number; mismatch: number };

export type PublicDirectory = { version: 1; date: string; source: 'fixture' | 'published'; sites: {
  site: string; generation: number; active: number; matched: number; mismatch: number }[] };

export function exactObject(value: unknown, keys: string[]): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}

export function isPublicDirectory(value: unknown): value is PublicDirectory {
  const isCount = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  return exactObject(value, ['version', 'date', 'source', 'sites']) && value.version === 1
    && typeof value.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.date)
    && (value.source === 'fixture' || value.source === 'published') && Array.isArray(value.sites) && value.sites.length <= 50
    && value.sites.every(site => exactObject(site, ['site', 'generation', 'active', 'matched', 'mismatch'])
      && typeof site.site === 'string' && site.site.length <= 253 && /^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/.test(site.site)
      && ['generation', 'active', 'matched', 'mismatch'].every(key => isCount(site[key])));
}
