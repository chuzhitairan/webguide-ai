import { isExperienceKey } from './arrival-hint.js';
import { interactionFields, interactionStepLimit, isLookupQuery, pointRoles } from './guide-protocol.js';
import type { InteractionStep } from './guide-protocol.js';

export const sharedLookupPath = '/api/v1/experience/lookups';
export const sharedLookupUrl = 'https://webguide.chuzhitairan.com' + sharedLookupPath;
export const legacySharedLookupSite = 'www.python.org';
export const sharedLookupLegacyVersion = 1;
export const sharedLookupVersion = 2;
export const sharedLookupLimit = 30;
export const sharedLookupLifetimeMs = 30 * 86_400_000;
export const sharedInteractionCapability = 'state-routes';
export const navigationStepLimit = 3;

type LabelledRole = { role: string; label: string };
export type SharedLookupInput = { site: string; term: string; query: string; panel: LabelledRole };
export type SharedEntranceInput = {
  kind: 'entrance'; site: string; subjectRole: string; panel: LabelledRole; control: LabelledRole; intents?: string[][];
};
export type SharedHeadingInput = {
  kind: 'heading'; site: string; caption: string; option: string; direction: 'increased' | 'decreased'; beforePx: number;
};
export type SharedInteractionInput = { kind: 'interaction'; site: string; steps: Omit<InteractionStep, 'object' | 'panel'>[] };
export type SharedNavigationHop = { control: LabelledRole; scopeKey: string; destinationKey: string; titleKey: string; linkKey?: string };
export type NavigationCompletion = 'state' | 'arrival-and-state';
export type SharedNavigationInput = { kind: 'navigation'; site: string; key: string; navigation: SharedNavigationHop[];
  steps: SharedInteractionInput['steps']; completion?: NavigationCompletion };
export type SharedExperienceInput = SharedLookupInput | SharedEntranceInput | SharedHeadingInput | SharedInteractionInput | SharedNavigationInput;
export type SharedExperience = SharedExperienceInput & { id: string; expiresAt: number };
export type SharedInteraction = SharedInteractionInput & { id: string; expiresAt: number };
export type SharedNavigation = SharedNavigationInput & { id: string; expiresAt: number };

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

export function isSharedInteraction(entry: SharedExperienceInput): entry is SharedInteractionInput {
  return 'kind' in entry && entry.kind === 'interaction';
}

export function isSharedNavigation(entry: SharedExperienceInput): entry is SharedNavigationInput {
  return 'kind' in entry && entry.kind === 'navigation';
}

export function isNavigationCompletionStep(step: InteractionStep) {
  return (step.field === 'checked' || step.field === 'selected') && !step.object && !step.panel;
}

function isShortLabel(item: LabelledRole) {
  return item.label.length <= 80 && !/:\/\/|[\p{N}]{5}/u.test(item.label);
}

function parseSharedStep(value: unknown): SharedInteractionInput['steps'][number] | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const step = value as Record<string, unknown>;
  if (Object.keys(step).some(key => !['control', 'region', 'field', 'before', 'after'].includes(key))) return;
  const control = parseLabelledRole(step.control);
  const region = parseLabelledRole(step.region);
  const field = interactionFields.find(name => name === step.field);
  const { before, after } = step;
  // 只收现有的状态字段和短界面标签。对象身份、页面地址、输入内容和任务原文不属于共享条目。
  if (!control || !pointRoles.has(control.role) || 'region' in step && !region || !field
    || typeof before !== 'boolean' || typeof after !== 'boolean' || before === after) return;
  if (!isShortLabel(control) || region && !isShortLabel(region)) return;
  return { control, ...(region ? { region } : {}), field, before, after };
}

function parseSharedNavigationHop(value: unknown): SharedNavigationHop | undefined {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== ('linkKey' in value ? 5 : 4)) return;
  const { control: named, scopeKey, destinationKey, titleKey, linkKey } = value as Partial<SharedNavigationHop>;
  const control = parseLabelledRole(named);
  if (control?.role === 'link' && isShortLabel(control) && isExperienceKey(scopeKey)
    && isExperienceKey(destinationKey) && isExperienceKey(titleKey)
    && (!('linkKey' in value) || isExperienceKey(linkKey) && linkKey !== destinationKey)) {
    return { control, scopeKey, destinationKey, titleKey, ...(linkKey ? { linkKey } : {}) };
  }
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
  if ((entry.kind !== 'interaction' && entry.kind !== 'navigation') || !Array.isArray(entry.steps)
    || !entry.steps.length || entry.steps.length > interactionStepLimit) return;
  const steps = entry.steps.map(parseSharedStep);
  if (!steps.every(step => step !== undefined)) return;
  if (entry.kind === 'interaction' && size === 3) return { kind: 'interaction', site, steps };
  if (entry.kind === 'navigation' && size === ('completion' in entry ? 6 : 5) && isExperienceKey(entry.key)
    && Array.isArray(entry.navigation) && entry.navigation.length >= 1 && entry.navigation.length <= navigationStepLimit) {
    const { completion } = entry;
    if ('completion' in entry && ((completion !== 'state' && completion !== 'arrival-and-state')
      || steps.length !== 1 || !isNavigationCompletionStep(steps[0]))) return;
    const navigation = entry.navigation.map(parseSharedNavigationHop);
    if (navigation.every(hop => hop !== undefined)) return { kind: 'navigation', site, key: entry.key, navigation, steps,
      ...(completion === 'state' || completion === 'arrival-and-state' ? { completion } : {}) };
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
