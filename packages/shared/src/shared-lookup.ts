/**
 * 共享经验目录（v2 经验治理接口）的跨端数据结构与严格白名单校验器。
 *
 * 职责范围：
 * - 定义 v2 治理接口路径常量（目录拉取、候选投稿、分发凭证、核验回传）及过期上限；
 * - 描述 5 类可跨用户复用的经验载荷：词条搜索（lookup）、入口归属（entrance）、字号调节（heading）、
 *   同页多步交互（interaction）与跨页导航路线（navigation）；
 * - 提供 `parseSharedExperience` 与 `parseGovernedExperienceCatalog`，仅放行短标签、控件角色与
 *   哈希键，从协议源头拦住页面原文、账号数字串与私有网址进入共享经验库。
 */
import { isExperienceKey } from './arrival-hint.js';
import { hostedOrigin } from './hosted.js';
import { interactionFields, interactionStepLimit, isLookupQuery, pointRoles } from './guide-protocol.js';
import type { InteractionStep } from './guide-protocol.js';

export const governedExperiencePath = '/api/v2/experience';
export const governedCatalogPath = governedExperiencePath + '/catalog';
export const governedCandidatesPath = governedExperiencePath + '/candidates';
export const governedDistributionsPath = governedExperiencePath + '/distributions';
export const governedOutcomesPath = governedExperiencePath + '/outcomes';
export const governedCatalogUrl = hostedOrigin + governedCatalogPath;
export const governedCandidatesUrl = hostedOrigin + governedCandidatesPath;
export const governedDistributionsUrl = hostedOrigin + governedDistributionsPath;
export const governedOutcomesUrl = hostedOrigin + governedOutcomesPath;
export const sharedLookupLimit = 30;
export const sharedLookupLifetimeMs = 30 * 86_400_000;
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
export type SharedExperience = SharedExperienceInput & { id: string; expiresAt: number; versionId?: string };
export type GovernedSharedExperience = SharedExperienceInput & { id: string; versionId: string; expiresAt: number };
export type SharedInteraction = SharedInteractionInput & { id: string; expiresAt: number; versionId?: string };
export type SharedNavigation = SharedNavigationInput & { id: string; expiresAt: number; versionId?: string };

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

const uuidV4Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** 校验 `GET /api/v2/experience/catalog` 响应，确保每条在线经验都带有可核验的稳定 ID 与版本编号。 */
export function parseGovernedExperienceCatalog(value: unknown, expectedSite: string): GovernedSharedExperience[] | undefined {
  if (!value || typeof value !== 'object') return;
  const { site, generation, entries } = value as { site?: unknown; generation?: unknown; entries?: unknown };
  if (site !== expectedSite || typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0
    || !Array.isArray(entries) || entries.length > sharedLookupLimit) return;
  const catalog: GovernedSharedExperience[] = [];
  for (const item of entries) {
    if (!item || typeof item !== 'object') return;
    const { id, versionId, expiresAt, ...payload } = item as Partial<GovernedSharedExperience>;
    const entry = parseSharedExperience(payload);
    if (entry?.site !== site || !isExperienceKey(id)
      || typeof versionId !== 'string' || !uuidV4Pattern.test(versionId)
      || typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt)) return;
    catalog.push({ ...entry, id, versionId, expiresAt });
  }
  return catalog;
}
