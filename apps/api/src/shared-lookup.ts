import { isLookupQuery } from './guide-protocol.js';

export const sharedLookupPath = '/api/v1/experience/lookups';
export const sharedLookupUrl = 'https://webguide.chuzhitairan.com' + sharedLookupPath;
export const legacySharedLookupSite = 'www.python.org';
export const sharedLookupLegacyVersion = 1;
export const sharedLookupVersion = 2;
export const sharedLookupLimit = 30;
export const sharedLookupLifetimeMs = 30 * 86_400_000;

type LabelledRole = { role: string; label: string };
export type SharedLookupInput = { site: string; term: string; query: string; panel: LabelledRole };
export type SharedEntranceInput = {
  kind: 'entrance'; site: string; subjectRole: string; panel: LabelledRole; control: LabelledRole; intents?: string[][];
};
export type SharedHeadingInput = {
  kind: 'heading'; site: string; caption: string; option: string; direction: 'increased' | 'decreased'; beforePx: number;
};
export type SharedExperienceInput = SharedLookupInput | SharedEntranceInput | SharedHeadingInput;
export type SharedExperience = SharedExperienceInput & { id: string; expiresAt: number };

// 接口只按浏览器看到的主机名整理经验，不请求这些网站。
export function isExperienceSite(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 253 || !/^(?:[a-z0-9.-]+|\[[a-f0-9:.]+\])$/.test(value)) return false;
  return URL.parse('https://' + value)?.hostname === value;
}

function isLabel(value: unknown): value is string {
  return typeof value === 'string' && value === value.trim()
    && /^[\p{L}\p{N}\p{M} _/()（）+.,，、:'’–×&{}-]{1,120}$/u.test(value)
    && /[\p{L}\p{N}]/u.test(value);
}

function isRole(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(value);
}

function parseLabelledRole(input: unknown): LabelledRole | undefined {
  if (!input || typeof input !== 'object' || Object.keys(input).length !== 2) return;
  const { role, label } = input as Partial<LabelledRole>;
  return isRole(role) && isLabel(label) ? { role, label } : undefined;
}

function isEntranceIntents(value: unknown): value is string[][] {
  if (!Array.isArray(value) || value.length > 3) return false;
  return value.every(words => Array.isArray(words) && words.length >= 1 && words.length <= 4
    && words.every(word => typeof word === 'string' && /^(?=.*\p{L})[\p{L}\p{N}]{2,24}$/u.test(word)));
}

export function parseSharedExperience(value: unknown): SharedExperienceInput | undefined {
  if (!value || typeof value !== 'object') return;
  const entry = value as Record<string, unknown>;
  const { site } = entry;
  if (!isExperienceSite(site)) return;
  const size = Object.keys(entry).length;

  // 同时保留 v0.0.8 的无类型搜索条目，已有目录和安装可以继续读写。
  if (!('kind' in entry) && size === 4 && isLookupQuery(entry.term) && isLookupQuery(entry.query)) {
    const panel = parseLabelledRole(entry.panel);
    return panel && { site, term: entry.term, query: entry.query, panel };
  }
  if (entry.kind === 'entrance' && size === ('intents' in entry ? 6 : 5) && isRole(entry.subjectRole)) {
    const panel = parseLabelledRole(entry.panel);
    const control = parseLabelledRole(entry.control);
    if (!panel || !control) return;
    const entrance = { kind: 'entrance' as const, site, subjectRole: entry.subjectRole, panel, control };
    if (!('intents' in entry)) return entrance;
    if (isEntranceIntents(entry.intents)) return { ...entrance, intents: entry.intents };
    return;
  }
  if (entry.kind === 'heading' && size === 6 && isLabel(entry.caption) && isLabel(entry.option)
    && (entry.direction === 'increased' || entry.direction === 'decreased') && typeof entry.beforePx === 'number'
    && Number.isFinite(entry.beforePx) && entry.beforePx > 0 && entry.beforePx <= 512) {
    return { kind: 'heading', site, caption: entry.caption, option: entry.option, direction: entry.direction, beforePx: entry.beforePx };
  }
}

// v0.0.8 的客户端只认识带有这类表头的 Python 下载经验。
export function isLegacyPythonLookup(entry: SharedExperience): boolean {
  if ('kind' in entry || entry.panel.role !== 'table') return false;
  const headers = entry.panel.label.split(' / ');
  return headers.length >= 2 && headers.every(label =>
    /^[\p{L}\p{N}][\p{L}\p{N} -]*(?: ×[2-9]\d*)?$/u.test(label) && label === label.trim());
}

export function parseSharedExperienceCatalog(value: unknown, expectedSite: string): SharedExperience[] | undefined {
  if (!value || typeof value !== 'object') return;
  const { version, site, entries } = value as { version?: unknown; site?: unknown; entries?: unknown };
  if (version !== sharedLookupVersion || site !== expectedSite
    || !Array.isArray(entries) || entries.length > sharedLookupLimit) return;
  const catalog: SharedExperience[] = [];
  for (const item of entries) {
    if (!item || typeof item !== 'object') return;
    const { id, expiresAt, ...payload } = item as Partial<SharedExperience>;
    const entry = parseSharedExperience(payload);
    if (entry?.site !== site || typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)
      || typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt)) return;
    catalog.push({ ...entry, id, expiresAt });
  }
  return catalog;
}
