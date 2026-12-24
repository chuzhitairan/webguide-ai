/**
 * 同页多步状态操作与跨页导航路线的抽象模型与脱敏转换器。
 * 将用户实际验证过的点击/勾选轨迹提炼成不含 URL 和隐私输入的可复用步骤，并在目标页核对每一跳摘要。
 */
import { interactionFields } from '@webguide/shared/guide-protocol';
import type { Evidence, InteractionStep } from '@webguide/shared/guide-protocol';
import type { NavigationCompletion, SharedNavigationHop } from '@webguide/shared/shared-lookup';
import { experienceWords, limitBySite, mentionsSubject } from './experience-map.js';

export type { InteractionStep } from '@webguide/shared/guide-protocol';
export { navigationStepLimit } from '@webguide/shared/shared-lookup';

type NamedControl = Pick<Evidence, 'role' | 'label'>;
export type InteractionScope = Pick<InteractionStep, 'region' | 'object'>;
type ScopedControl = InteractionScope & { control: NamedControl };
export type NavigationClick = ScopedControl & { source: string; destination: string };
export type NavigationStep = ScopedControl & { destinationKey: string; titleKey: string; linkKey?: string };
export type NavigationRecallStep = NavigationStep | SharedNavigationHop;
export type InteractionExperience = {
  site: string;
  key: string;
  pageKey?: string;
  aliases?: string[];
  steps: InteractionStep[];
  navigation?: NavigationStep[];
  completion?: NavigationCompletion;
};
// 较早的本机记录只存过一次跳转，读取时转成列表。
export type InteractionRecord = Omit<InteractionExperience, 'navigation'> & {
  navigation?: NavigationStep | NavigationStep[];
  verifiedAt: number;
};

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function interactionPageKey(address: string) {
  return globalThis.crypto?.subtle ? sha256Hex(address) : undefined;
}

export async function verifiedNavigation(click: NavigationClick, title: string, address = click.destination): Promise<NavigationStep | undefined> {
  if (!title.trim()) return;
  const { destination, control, region, object } = click;
  // 重定向规则可能变更。点击前核对链接地址，点击后另核对实际目的页。
  const [destinationKey, titleKey, linkKey] = await Promise.all([interactionPageKey(address), interactionPageKey(title),
    address !== destination ? interactionPageKey(destination) : undefined]);
  if (destinationKey && titleKey) return { control, ...(region ? { region } : {}), ...(object ? { object } : {}),
    destinationKey, titleKey, ...(linkKey ? { linkKey } : {}) };
}

export async function interactionKeys(address: string, goal: string) {
  if (!globalThis.crypto?.subtle || !goal.trim()) return;
  const task = goal.normalize('NFKC').trim().replace(/\s+/gu, ' ');
  // 保持原目标摘要兼容旧经验，另用页面的摘要查找改述候选。
  const [key, pageKey] = await Promise.all([sha256Hex(JSON.stringify([address, task])), sha256Hex(address)]);
  return { key, pageKey };
}

const privateLabelPattern = /https?:\/\/|@|[\p{N}]{5}/iu;

export function observedStep(before: Evidence, after: Evidence, scope: InteractionScope): InteractionStep | undefined {
  if (before.label !== after.label || before.role !== after.role || before.panel !== after.panel) return;
  const identity = interactionControl(before, scope);
  if (!identity) return;
  const changed = interactionFields.filter(field => typeof before[field] === 'boolean' && typeof after[field] === 'boolean'
    && before[field] !== after[field]);
  // 同一点击同时出现几种变化时，暂时无法可靠确定应该复用哪一个结果。
  if (changed.length !== 1) return;
  const [field] = changed;
  const panel = before.panel;
  if (panel && (field !== 'expanded' || panel.length > 80 || privateLabelPattern.test(panel))) return;
  return { ...identity, ...(panel ? { panel } : {}), field, before: before[field]!, after: after[field]! };
}

function canRememberName(item?: NamedControl) {
  return !item || /^[^\n\r]{1,80}$/u.test(item.label) && !privateLabelPattern.test(item.label);
}

export function interactionControl(evidence: Evidence, scope: InteractionScope): ScopedControl | undefined {
  const control = { role: evidence.role, label: evidence.label };
  if (!evidence.available || ![control, scope.region, scope.object].every(canRememberName)) return;
  return { control, ...scope };
}

export function navigationScope({ region, object }: InteractionScope): InteractionScope {
  // 列表项可能同时包含链接和长说明。链接复用仍会单独核对唯一候选和实际去向。
  return { ...(region && canRememberName(region) ? { region } : {}),
    ...(object && canRememberName(object) ? { object } : {}) };
}

export function navigationScopeKey({ region, object }: InteractionScope) {
  return interactionPageKey(JSON.stringify([region?.role, region?.label, object?.role, object?.label]));
}

export async function sharedNavigationHop(step: NavigationStep): Promise<SharedNavigationHop | undefined> {
  const scopeKey = await navigationScopeKey(step);
  if (!scopeKey) return;
  const { control, destinationKey, titleKey, linkKey } = step;
  return { control, scopeKey, destinationKey, titleKey, ...(linkKey ? { linkKey } : {}) };
}

export async function matchesNavigation(expected: NavigationRecallStep, arrived?: NavigationStep) {
  if (!('scopeKey' in expected)) return sameNavigation(expected, arrived);
  return Boolean(arrived && expected.destinationKey === arrived.destinationKey && expected.titleKey === arrived.titleKey && expected.linkKey === arrived.linkKey
    && sameName(expected.control, arrived.control) && await navigationScopeKey(arrived) === expected.scopeKey);
}

function sameName(first?: NamedControl, second?: NamedControl) {
  return first?.role === second?.role && first?.label === second?.label;
}

export function namedInteractionRegion(region?: NamedControl) {
  return region?.label === region?.role ? undefined : region;
}

export function sameInteractionScope(first: InteractionScope, second: InteractionScope) {
  return sameName(namedInteractionRegion(first.region), namedInteractionRegion(second.region)) && sameName(first.object, second.object);
}

export function matchesInteractionControl(step: ScopedControl, evidence: Evidence, scope: InteractionScope) {
  return evidence.available && sameName(step.control, evidence)
    && sameName(step.region, scope.region) && sameName(step.object, scope.object);
}

function sameNavigation(first?: NavigationStep, second?: NavigationStep) {
  if (!first || !second) return first === second;
  return first.destinationKey === second.destinationKey && first.titleKey === second.titleKey && first.linkKey === second.linkKey
    && sameName(first.control, second.control)
    && sameName(first.region, second.region) && sameName(first.object, second.object);
}

function navigationSteps(navigation: InteractionRecord['navigation']) {
  return Array.isArray(navigation) ? navigation : navigation ? [navigation] : [];
}

export function sameInteraction(first: InteractionStep, second: InteractionStep) {
  return sameName(first.control, second.control) && sameInteractionScope(first, second)
    && first.panel === second.panel && first.field === second.field && first.before === second.before && first.after === second.after;
}

export function sameRoute(first: readonly InteractionStep[], second: readonly InteractionStep[]) {
  return first.length === second.length && first.every((step, index) => sameInteraction(step, second[index]));
}

export function rankInteractionRoutes<T extends Pick<InteractionExperience, 'steps'>>(routes: readonly T[], goal: string): T[] {
  const goalWords = experienceWords(goal);
  const frequency = new Map<string, number>();
  const candidates = routes.map(route => {
    const labels = route.steps.flatMap(step => [
      step.control.label, step.object?.label, namedInteractionRegion(step.region)?.label, step.panel,
    ]);
    const names = new Set(labels.filter(label => label !== undefined).map(label => label.normalize('NFKC').toLowerCase()));
    const words = new Set([...names].flatMap(experienceWords));
    const matched = goalWords.filter(word => words.has(word));
    for (const word of matched) frequency.set(word, (frequency.get(word) ?? 0) + 1);
    return { route, matched, exact: [...names].filter(name => mentionsSubject(goal, name)).length };
  });
  // 先比较目标点名的完整标签。短词出现在越少的路线里，越能区分共用入口的分支。
  return candidates.map(({ route, matched, exact }) => ({
    route, exact, score: matched.reduce((sum, word) => sum + 1 / frequency.get(word)!, 0),
  })).sort((a, b) => b.exact - a.exact || b.score - a.score).map(item => item.route);
}

const lifetimeMs = 30 * 86_400_000;

export function collectInteractions(records: readonly InteractionRecord[], site: string, now: number): InteractionExperience[] {
  return records.filter(entry => entry.site === site && now - entry.verifiedAt < lifetimeMs)
    .map(({ site, key, pageKey, aliases, steps, navigation }) => ({ site, key, pageKey, aliases, steps,
      ...(navigation ? { navigation: navigationSteps(navigation) } : {}) }));
}

export function recordInteraction(records: readonly InteractionRecord[], entry: InteractionExperience, now: number): InteractionRecord[] {
  // 同页实际走通了相同步骤时，只保存一条路线，并给常用的目标措辞保留有限个摘要。
  const hops = navigationSteps(entry.navigation);
  const copies = new Set(records.filter(other => {
    if (other.site !== entry.site || now - other.verifiedAt >= lifetimeMs
      || other.key !== entry.key && (entry.pageKey === undefined || other.pageKey !== entry.pageKey)
      || !sameRoute(other.steps, entry.steps)) return false;
    const previous = navigationSteps(other.navigation);
    return previous.length === hops.length && previous.every((step, index) => sameNavigation(step, hops[index]));
  }));
  const aliases = [...new Set([...copies].flatMap(other => [other.key, ...(other.aliases ?? [])]))]
    .filter(key => key !== entry.key).slice(0, 7);
  const recent = [{ ...entry, ...(aliases.length ? { aliases } : {}), verifiedAt: now },
    ...records.filter(other => !copies.has(other) && now - other.verifiedAt < lifetimeMs)];
  return limitBySite(recent, 30, 120);
}
