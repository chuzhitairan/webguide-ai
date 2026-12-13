import { DatabaseSync } from 'node:sqlite';
import { isExperienceKey } from '@webguide/shared/arrival-hint';
import { parseSharedExperience, sharedLookupLifetimeMs } from '@webguide/shared/shared-lookup';
import type { GovernedCatalog, ImportedExperience } from './catalog.js';

export async function importSqliteCatalog(file: string, catalog: GovernedCatalog) {
  // 只读取 SQLite 的稳定快照，旧服务和备份可以随时用原格式打开。
  const database = new DatabaseSync(file, { readOnly: true });
  const sites = new Map<string, ImportedExperience[]>();
  let ignored = 0;
  try {
    const hasPaused = database.prepare('PRAGMA table_info(experience_entries)').all().some(column => column.name === 'paused_reason');
    const pauseColumn = hasPaused ? 'paused_reason' : 'NULL AS paused_reason';
    const entries = database.prepare(`SELECT id, site, payload, updated_at, ${pauseColumn}
      FROM experience_entries ORDER BY site, updated_at DESC, id DESC`);
    for (const row of entries.iterate()) {
      try {
        const entry = typeof row.payload === 'string' ? parseSharedExperience(JSON.parse(row.payload)) : undefined;
        if (!entry || entry.site !== row.site || !isExperienceKey(row.id) || typeof row.updated_at !== 'number') {
          ignored++;
          continue;
        }
        const existing = sites.get(entry.site) ?? [];
        existing.push({ ...entry, id: row.id, expiresAt: row.updated_at + sharedLookupLifetimeMs,
          ...(typeof row.paused_reason === 'string' ? { pausedReason: row.paused_reason.slice(0, 200) } : {}) });
        sites.set(entry.site, existing);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        ignored++;
      }
    }
  } finally { database.close(); }
  if (ignored) throw new Error(`快照中有 ${ignored} 条无法校验的经验，导入尚未写入 MySQL。`);
  // 最终快照里的某个站点可能已无条目，此时也要对齐之前导入的目录。
  for (const site of await catalog.importedSites()) if (!sites.has(site)) sites.set(site, []);
  let imported = 0;
  for (const [site, entries] of sites) {
    const { generation } = await catalog.read(site);
    await catalog.importSite(site, entries, generation);
    imported += entries.length;
  }
  return { sites: sites.size, imported, ignored };
}
