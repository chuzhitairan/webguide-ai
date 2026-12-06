import { isLookupQuery } from './guide-protocol.js';

export const sharedLookupPath = '/api/v1/experience/lookups';
export const sharedLookupUrl = 'https://webguide.chuzhitairan.com' + sharedLookupPath;
export const sharedLookupSite = 'www.python.org';
export const sharedLookupVersion = 1;
export const sharedLookupLimit = 30;
export const sharedLookupLifetimeMs = 30 * 86_400_000;

export type SharedLookupInput = {
  site: typeof sharedLookupSite;
  term: string;
  query: string;
  panel: { role: 'table'; label: string };
};
export type SharedLookup = SharedLookupInput & { id: string; expiresAt: number };

// 首版只从已知公开的 Python 发布文件页贡献经验，页面地址仅供本机判断。
export function isSharedLookupPage(address: string): boolean {
  const url = URL.parse(address);
  return url?.origin === 'https://' + sharedLookupSite && /^\/downloads\/release\/python-\d+\/?$/.test(url.pathname);
}

export function parseSharedLookup(value: unknown): SharedLookupInput | undefined {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 4) return;
  const { site, term, query, panel } = value as Partial<SharedLookupInput>;
  if (site !== sharedLookupSite || !isLookupQuery(term) || !isLookupQuery(query)
    || panel?.role !== 'table' || Object.keys(panel).length !== 2
    || typeof panel.label !== 'string' || panel.label.length > 120) return;
  const headers = panel.label.split(' / ');
  if (headers.length < 2 || !headers.every(label =>
    /^[\p{L}\p{N}][\p{L}\p{N} -]*(?: ×[2-9]\d*)?$/u.test(label) && label === label.trim())) return;
  return { site, term, query, panel: { role: 'table', label: panel.label } };
}

export function parseSharedLookupCatalog(value: unknown): SharedLookup[] | undefined {
  if (!value || typeof value !== 'object') return;
  const { version, site, entries } = value as { version?: unknown; site?: unknown; entries?: unknown };
  if (version !== sharedLookupVersion || site !== sharedLookupSite
    || !Array.isArray(entries) || entries.length > sharedLookupLimit) return;
  const catalog: SharedLookup[] = [];
  for (const item of entries) {
    if (!item || typeof item !== 'object' || Object.keys(item).length !== 6) return;
    const { id, expiresAt, ...payload } = item as Partial<SharedLookup>;
    const entry = parseSharedLookup(payload);
    if (!entry || typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)
      || typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt)) return;
    catalog.push({ ...entry, id, expiresAt });
  }
  return catalog;
}
