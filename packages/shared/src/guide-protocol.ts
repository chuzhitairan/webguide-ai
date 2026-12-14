/**
 * 跨端共享的引导协议契约：被扩展端、模型客户端和托管网关共同引用。
 * 负责定义页面观察证据、补看查询、终点条件（Requirement）与模型决策（Decision）的数据结构，
 * 以及出站请求与入站模型输出的第一道语法/边界校验（语义核对交给 decision.ts）。
 */
import type { VerifiedDestination } from './experience-catalog.js';

// 证据是模型看到的一条页面线索。id、region 和 object 都引用当前观察生成的编号。
export interface Evidence {
  id: number;
  role: string;
  label: string;
  viewport: boolean;
  available: boolean;
  region?: number;
  object?: number;
  expanded?: boolean;
  // 实际展开状态来自这个具名面板。控件可以位于面板旁边。
  panel?: string;
  selected?: boolean;
  checked?: boolean;
  unchanged?: boolean;
  // 同一文档中，刚操作过的控件已被收起。只能用实时属性核对状态。
  stateOnly?: true;
  editable?: boolean;
  canScrollUp?: boolean;
  canScrollDown?: boolean;
  fontSize?: { currentPx: number; beforeActionPx?: number };
}

// 指到入口时需要一个可操作控件。标题和容器仍可用来证明它属于哪里。
export const pointRoles: ReadonlySet<string> = new Set(['button', 'link', 'row', 'gridcell', 'treeitem', 'option', 'tab', 'menuitem',
  'menuitemcheckbox', 'menuitemradio', 'checkbox', 'radio', 'switch', 'textbox', 'combobox', 'searchbox']);

export interface Observation {
  title: string;
  site: string;
  nodes: Evidence[];
  truncated: boolean;
}

export type ReadQuery =
  | { type: 'region'; id: number; includeOffscreen?: boolean }
  | { type: 'search'; query: string; region?: number }
  | { type: 'inspect'; id: number; property?: 'fontSize' | 'scope' | 'content' };

type ControlName = Pick<Evidence, 'role' | 'label'>;
export const interactionFields = ['expanded', 'checked', 'selected'] as const;
export const interactionStepLimit = 6;
export type InteractionStep = {
  control: ControlName;
  region?: ControlName;
  object?: ControlName;
  panel?: string;
  field: typeof interactionFields[number];
  before: boolean;
  after: boolean;
};

export interface ReadResult {
  query: ReadQuery;
  nodes: Evidence[];
  truncated: boolean;
  status: 'ok' | 'empty' | 'unavailable';
  // 搜索命中折叠内容时，只返回当前可以展开它的控件编号。
  expandFirst?: number[];
  // 扩展已在当前页面核对 query.id 的对象归属。每个编号都来自这条补看。
  entrance?: { scopeId: number; subjectId: number; witnessId: number };
  // 步骤来自历史操作，只有 query.id 引用当前页面刚核对过的下一步。
  interaction?: { id: number; next: number; steps: InteractionStep[] };
}

export const guideReadLimit = 9;
export const guideFeedbackLimit = 500;

export function explicitTermsMissingFrom(goal: string, labels: Iterable<string>): string[] {
  // 英文大写标识可以和网页文字直接核对，普通自然语言仍交给模型。
  const terms = new Set(goal.normalize('NFKC').match(/(?<![\p{Script=Latin}\p{N}])[A-Z][A-Z0-9]{2,15}(?![\p{Script=Latin}\p{N}])/gu));
  if (!terms.size) return [];
  const words = new Set([...labels].flatMap(label =>
    label.normalize('NFKC').toLowerCase().split(/[^\p{Script=Latin}\p{N}]+/u)));
  return [...terms].filter(term => !words.has(term.toLowerCase())).slice(0, 3);
}

export interface EvidenceCheck {
  id: number;
  field: 'label' | 'selected' | 'checked' | 'expanded' | 'available' | 'viewport' | 'fontSize' | 'editable' | 'unchanged';
  equals: string | boolean;
}

export function matchesEvidenceCheck(evidence: Evidence, check: EvidenceCheck): boolean {
  if (check.field !== 'fontSize') return evidence[check.field] === check.equals;
  const size = evidence.fontSize;
  if (size?.beforeActionPx === undefined) return false;
  if (check.equals === 'increased') return size.currentPx > size.beforeActionPx;
  if (check.equals === 'decreased') return size.currentPx < size.beforeActionPx;
  return false;
}

/**
 * 从用户目标原句拆出的一条可核对终点条件。
 * 5 种 source 决定了扩展如何判断这一项已完成：
 * - `point`：只需把用户指到可操作入口即可收尾（不要求替用户打开或进入）；
 * - `arrival`：需要真正到达目标界面/编辑区，靠页面结构与标题等到达证据核对；
 * - `page`：需要页面控件状态发生变化（如勾选、展开、字号变化）并由 DOM 属性核对；
 * - `disclosure`：需要展开或收起某个折叠面板，核对面板显隐/展开状态；
 * - `user`：网页 DOM 无法观测的外部结果（如本地文件保存、外部系统生效），需请用户确认。
 */
export interface Requirement {
  quote: string;
  result: string;
  source: 'point' | 'arrival' | 'page' | 'disclosure' | 'user';
}

export function requestsEditorArrival(quote: string): boolean {
  const action = /打开|进入|到达|切到|\b(?:open|enter|go to)\b/i.exec(quote);
  const editor = /编辑器|编辑界面|编辑页面|编辑区|\beditor\b|\bediting (?:view|screen|interface)\b/i.test(quote);
  if (!action || !editor) return false;
  // 「指出打开编辑器的按钮」是指路，「找到入口并打开编辑器」还要求到达。
  const point = /(?:找|指出|定位|\b(?:find|point(?: me)? to|where)\b).*?(?:入口|按钮|\b(?:button|link)\b)/i.exec(quote);
  return !point || point.index >= action.index || point.index + point[0].length <= action.index;
}

export interface RequirementProof {
  index: number;
  checks: EvidenceCheck[];
  targetId?: number;
}

export type RecentClick = { site: string; role: string; label: string };

export interface GuideRequest {
  goal: string;
  page: Observation;
  reads: ReadResult[];
  finishOnly: boolean;
  previous?: { instruction: string; target?: Evidence };
  // 记录用户刚操作过的高亮指引文字。它可以跨页保留，不引用旧控件。
  recentAction?: string;
  // 实际点击的控件可来自上一页。只带站点、角色和短标签。
  recentClick?: RecentClick;
  feedback?: string;
  userAnswer?: string;
  // 空数组请模型提炼终点；已有条件沿用，也可校正指路与实际到达的区别。
  requirements?: Requirement[];
  reviewRequirements?: true;
  verifiedRequirements?: number[];
}

type NavigationDecision =
  | { kind: 'observe'; queries: ReadQuery[] }
  | { kind: 'highlight'; targetId: number; instruction: string; scopeId?: number; routeId?: number }
  | { kind: 'message'; instruction: string; scrollRegion?: number }
  | { kind: 'wait' | 'ask' | 'blocked'; instruction: string }
  | { kind: 'keep' }
  | { kind: 'complete'; instruction: string; targetId?: number; checks: EvidenceCheck[] };

type Target = { targetId: number; scopeId?: number };
export type LookupSuggestion = { term: string; query: string };
export function isLookupQuery(value: unknown): value is string {
  // 可以保留一小段站内用词。带扩展名的文件名和地址不会写进经验。
  return typeof value === 'string' && value === value.trim() && /^[\p{L}\p{N}][\p{L}\p{N} _-]{1,31}$/u.test(value);
}
type CompletionFields = { requirements?: Requirement[]; proofs?: RequirementProof[]; lookup?: LookupSuggestion };

export type PageDestination = VerifiedDestination | { targetId: number; title: string };
export type Decision = (NavigationDecision | { kind: 'openPage'; destination: PageDestination; index: number }) & CompletionFields
  & { needsNewEvidence?: true };
type ModelDecision = (NavigationDecision | ({ kind: 'point'; index?: number } & Target)
  | ({ kind: 'openPage'; index?: number } & ({ destinationId: string } | { targetId: number }))) & CompletionFields;

// 失败诊断使用固定字段名，方便定位协议错误，也避免把模型的任意文本带进诊断输出。
export type InvalidDecisionShape = { reason: 'invalid-shape'; field: 'object' | 'kind' | 'instruction' | 'queries'
  | 'targetId' | 'scopeId' | 'scrollRegion' | 'checks' | 'index' | 'destination' | 'openPageFields' };

function invalidShape(field: InvalidDecisionShape['field']): InvalidDecisionShape {
  return { reason: 'invalid-shape', field };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every(key => keys.includes(key));
}

function isId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isRequirementIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 5;
}

function isText(value: unknown, limit: number, allowBlank = true): value is string {
  return typeof value === 'string' && value.length <= limit && (allowBlank || value.trim().length > 0);
}

function isReadQuery(value: unknown): value is ReadQuery {
  if (!isRecord(value)) return false;
  switch (value.type) {
    case 'region':
      return hasOnlyKeys(value, ['type', 'id', 'includeOffscreen']) && isId(value.id)
        && (value.includeOffscreen === undefined || typeof value.includeOffscreen === 'boolean');
    case 'search':
      return hasOnlyKeys(value, ['type', 'query', 'region']) && isText(value.query, 120, false)
        && (value.region === undefined || isId(value.region));
    case 'inspect':
      return hasOnlyKeys(value, ['type', 'id', 'property']) && isId(value.id)
        && (value.property === undefined || value.property === 'fontSize' || value.property === 'scope' || value.property === 'content');
    default:
      return false;
  }
}

function parseCheck(value: unknown): EvidenceCheck | undefined {
  if (!isRecord(value) || !isId(value.id)) return;
  const { id, field, equals } = value;
  switch (field) {
    case 'label':
      return isText(equals, 240) ? { id, field, equals } : undefined;
    case 'fontSize':
      return equals === 'increased' || equals === 'decreased' ? { id, field, equals } : undefined;
    case 'selected':
    case 'checked':
    case 'expanded':
    case 'unchanged':
    case 'available':
    case 'editable':
    case 'viewport':
      return typeof equals === 'boolean' ? { id, field, equals } : undefined;
  }
}

function parseChecks(value: unknown): EvidenceCheck[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > 8) return;
  const checks = value.map(parseCheck);
  if (checks.every(check => check !== undefined)) return checks;
}

function isRequirementResult(value: unknown): value is Pick<Requirement, 'result' | 'source'> & Record<string, unknown> {
  return isRecord(value) && isText(value.result, 120, false)
    && (value.source === 'point' || value.source === 'arrival' || value.source === 'page'
      || value.source === 'disclosure' || value.source === 'user');
}

function isRequirement(value: unknown): value is Requirement {
  return isRecord(value) && hasOnlyKeys(value, ['quote', 'result', 'source'])
    && isText(value.quote, 500, false) && isRequirementResult(value);
}

function isRequirementList(value: unknown): value is Requirement[] {
  return Array.isArray(value) && value.length <= 5 && value.every(isRequirement);
}

export function goalContent(text: string): string {
  return text.replace(/[\p{White_Space}\p{Punctuation}]/gu, '');
}

/**
 * 用模型给出的每段开头 `start` 连续切分目标原句，避免模型改写、漏字或编造原文。
 * 第一段固定从 0 开始（start 必须为 null），后续每段在原句中必须严格递增且唯一出现，
 * 连接词与标点自然归属相邻片段，切分后再由 `coversGoal` 复验整句覆盖完整性。
 */
function requirementsFromStarts(goal: string, value: unknown): Requirement[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > 5) return;
  const requirements: Requirement[] = [];
  const starts: number[] = [];
  for (const item of value as unknown[]) {
    if (!isRequirementResult(item) || !hasOnlyKeys(item, ['start', 'result', 'source'])) return;
    const { start, result, source } = item;
    if (starts.length === 0 ? start !== null : !isText(start, 500, false)) return;
    const index = typeof start === 'string' ? goal.indexOf(start) : 0;
    if (typeof start === 'string' && (index <= starts[starts.length - 1] || goal.indexOf(start, index + 1) !== -1)) return;
    starts.push(index);
    requirements.push({ quote: '', result, source });
  }
  for (const [index, item] of requirements.entries()) {
    item.quote = goal.slice(starts[index], starts[index + 1]);
    if (!goalContent(item.quote)) return;
  }
  return requirements;
}

// 忽略空白和标点后将各段拼回原句，既容许连接词留在任一段，又能捕获整段要求被遗漏的情况。
function coversGoal(goal: string, requirements: Requirement[]): boolean {
  return requirements.every(item => goal.includes(item.quote))
    && goalContent(requirements.map(item => item.quote).join('')) === goalContent(goal);
}

export function canReviewRequirements(requirements: Requirement[]): boolean {
  return requirements.length > 1 && requirements.every(item => item.source === 'page');
}

/**
 * 校验模型提议的新终点条件表是否允许替换当前条件表。
 * 除“整句必须完整覆盖”这一前置不变量外，只允许 3 种合法迁移：
 * 1. 初次建表：当前列表为空时，直接采纳完整覆盖原句的新条件表；
 * 2. 校正证据来源：片段划分不变，只把 `point` 升级为 `arrival`，或在已有其他项核对通过后
 *    把尚未核对的 `page` 降级为 `user`（网页无法观测时改请用户确认）；
 * 3. 复核合并：`review` 模式下、当前全为 `page` 且多于 1 项时，只允许沿既有片段边界合并相邻片段。
 */
export function acceptsRequirements(goal: string, proposed: Requirement[], current: Requirement[], review = false,
  verified: readonly number[] = []): boolean {
  if (!proposed.length || !coversGoal(goal, proposed)) return false;
  if (!current.length) return true;

  function isAllowedRequirementSourceChange(before: Requirement, after: Requirement, index: number): boolean {
    if (goalContent(after.quote) !== goalContent(before.quote)) return false;
    if (after.source === before.source) return after.result === before.result;
    if (before.source === 'point' && after.source === 'arrival') return true;
    return verified.length > 0 && !verified.includes(index)
      && before.source === 'page' && after.source === 'user' && after.result === before.result;
  }

  // 迁移 2：片段划分不变，仅按允许规则调整证据来源。
  if (proposed.length === current.length
    && proposed.some((item, index) => item.source !== current[index].source)
    && proposed.every((item, index) => isAllowedRequirementSourceChange(current[index], item, index))) {
    return true;
  }

  // 迁移 3：复核模式下，仅允许将全为 page 的相邻片段沿原有边界合并。
  if (!review || !canReviewRequirements(current) || proposed.length >= current.length
    || !proposed.every(item => item.source === 'page')) return false;

  const boundaries = new Set<number>();
  let originalEnd = 0;
  for (const item of current) {
    originalEnd += goalContent(item.quote).length;
    boundaries.add(originalEnd);
  }
  let proposedEnd = 0;
  for (const item of proposed) {
    proposedEnd += goalContent(item.quote).length;
    if (!boundaries.has(proposedEnd)) return false;
  }
  return true;
}

function parseProof(value: unknown): RequirementProof | undefined {
  if (!isRecord(value) || !isRequirementIndex(value.index)) return;
  const checks = parseChecks(value.checks);
  const { index, targetId } = value;
  if (!checks || (targetId !== undefined && !isId(targetId))) return;
  return targetId === undefined ? { index, checks } : { index, targetId, checks };
}

function parseTarget({ targetId, scopeId }: Record<string, unknown>): Target | InvalidDecisionShape {
  // 模型偶尔用 null 表示省略可选区域。浏览器仍会照常核对同名控件的归属。
  const scope = scopeId ?? undefined;
  if (!isId(targetId)) return invalidShape('targetId');
  if (scope !== undefined && !isId(scope)) return invalidShape('scopeId');
  return { targetId, ...(scope === undefined ? {} : { scopeId: scope }) };
}

// 只从允许的字段重建决定。编号是否属于当前轮由调用方根据现场证据核对。
function parseNavigation(value: Record<string, unknown>): NavigationDecision | InvalidDecisionShape {
  const { kind, targetId } = value;
  if (kind === 'keep') return { kind };
  if (kind === 'observe') {
    const { queries } = value;
    if (Array.isArray(queries) && queries.length >= 1 && queries.length <= 3 && queries.every(isReadQuery)) {
      return { kind, queries };
    }
    return invalidShape('queries');
  }

  if (kind !== 'highlight' && kind !== 'message' && kind !== 'wait' && kind !== 'ask'
    && kind !== 'blocked' && kind !== 'complete') return invalidShape('kind');
  if (!isText(value.instruction, 500, false)) return invalidShape('instruction');
  const instruction = value.instruction.trim();
  switch (kind) {
    case 'highlight': {
      const target = parseTarget(value);
      return 'reason' in target ? target : { kind, instruction, ...target, ...(isId(value.routeId) ? { routeId: value.routeId } : {}) };
    }
    case 'message': {
      const { scrollRegion } = value;
      if (scrollRegion === undefined) return { kind, instruction };
      return isId(scrollRegion) ? { kind, instruction, scrollRegion } : invalidShape('scrollRegion');
    }
    case 'wait':
    case 'ask':
    case 'blocked':
      return { kind, instruction };
    case 'complete': {
      const checks = parseChecks(value.checks);
      if (!checks) return invalidShape('checks');
      if (targetId !== undefined && !isId(targetId)) return invalidShape('targetId');
      return targetId === undefined
        ? { kind, instruction, checks }
        : { kind, instruction, targetId, checks };
    }
  }
}

function parseCompletionFields(value: Record<string, unknown>, goal: string): CompletionFields {
  // 条件解析失败时仍可使用格式正确的普通指引。证明按条件分别校验。
  const requirements = isRequirementList(value.requirements)
    ? value.requirements
    : requirementsFromStarts(goal, value.requirements);
  const proofs = Array.isArray(value.proofs) && value.proofs.length <= 5
    ? value.proofs.map(parseProof).filter(proof => proof !== undefined) : undefined;
  const { lookup } = value;
  const suggestion = isRecord(lookup) && typeof lookup.term === 'string' && isLookupQuery(lookup.query)
    && /^[\p{L}\p{N}][\p{L}\p{N} _-]{1,39}$/u.test(lookup.term)
    ? { term: lookup.term, query: lookup.query } : undefined;
  return { ...(requirements?.length ? { requirements } : {}), ...(proofs?.length ? { proofs } : {}),
    ...(suggestion ? { lookup: suggestion } : {}) };
}

export function parseModelDecision(value: unknown, goal: string): ModelDecision | InvalidDecisionShape {
  if (!isRecord(value)) return invalidShape('object');
  if (value.kind === 'openPage') {
    const { destinationId, targetId, index } = value;
    if (!hasOnlyKeys(value, ['kind', 'destinationId', 'targetId', 'index', 'requirements'])) return invalidShape('openPageFields');
    if (index !== undefined && !isRequirementIndex(index)) return invalidShape('index');
    const reference = targetId === undefined && isText(destinationId, 100, false) ? { destinationId }
      : destinationId === undefined && isId(targetId) ? { targetId } : undefined;
    return reference ? { kind: 'openPage', ...reference, ...(index === undefined ? {} : { index }),
      ...parseCompletionFields(value, goal) } : invalidShape('destination');
  }
  if (value.kind === 'point') {
    const target = parseTarget(value);
    const { index } = value;
    if ('reason' in target) return target;
    if (index !== undefined && !isRequirementIndex(index)) return invalidShape('index');
    return { kind: 'point', ...target, ...(index === undefined ? {} : { index }), ...parseCompletionFields(value, goal) };
  }
  const decision = parseNavigation(value);
  return 'reason' in decision ? decision : { ...decision, ...parseCompletionFields(value, goal) };
}

const optionalStates = ['expanded', 'selected', 'checked', 'editable', 'canScrollUp', 'canScrollDown', 'unchanged'] as const;

function isFontSize(value: unknown): boolean {
  const isPixels = (size: unknown) => typeof size === 'number' && Number.isFinite(size) && size >= 0;
  return isRecord(value) && hasOnlyKeys(value, ['currentPx', 'beforeActionPx']) && isPixels(value.currentPx)
    && (value.beforeActionPx === undefined || isPixels(value.beforeActionPx));
}

function isEvidence(value: unknown): value is Evidence {
  if (!isRecord(value)) return false;
  if (!hasOnlyKeys(value, ['id', 'role', 'label', 'viewport', 'available', 'region', 'object', 'fontSize', 'stateOnly', 'panel', ...optionalStates])) {
    return false;
  }
  if (!isId(value.id) || !isText(value.role, 64, false) || !isText(value.label, 240)) return false;
  if (typeof value.viewport !== 'boolean' || typeof value.available !== 'boolean') return false;
  if (value.region !== undefined && !isId(value.region)) return false;
  if (value.object !== undefined && !isId(value.object)) return false;
  if (value.fontSize !== undefined && !isFontSize(value.fontSize)) return false;
  if (value.panel !== undefined && (!isText(value.panel, 120, false) || typeof value.expanded !== 'boolean')) return false;

  if (value.stateOnly !== undefined) {
    // stateOnly 节点是已收起但需留作状态核对的控件，不能标记为当前可见或可操作。
    if (value.stateOnly !== true || value.viewport || value.available) return false;
    const validToggle = typeof value.checked === 'boolean' && (value.role === 'radio' || value.role === 'checkbox');
    const validDisclosure = typeof value.expanded === 'boolean'
      && (value.role === 'region' || (value.panel !== undefined && ['button', 'link'].includes(value.role)));
    const validStatus = value.role === 'status' && typeof value.unchanged === 'boolean';
    if (!validToggle && !validDisclosure && !validStatus) return false;
  }
  return optionalStates.every(key => value[key] === undefined || typeof value[key] === 'boolean');
}

function isObservation(value: unknown): value is Observation {
  return isRecord(value) && hasOnlyKeys(value, ['title', 'site', 'nodes', 'truncated'])
    && isText(value.title, 300) && isText(value.site, 300)
    && /^(?:https?:\/\/)?[^/?#@\s]*$/i.test(value.site)
    && typeof value.truncated === 'boolean'
    && Array.isArray(value.nodes) && value.nodes.length <= 200 && value.nodes.every(isEvidence);
}

function isInteractionStep(value: unknown): value is InteractionStep {
  const named = (item: unknown) => isRecord(item) && hasOnlyKeys(item, ['role', 'label'])
    && isText(item.role, 64, false) && isText(item.label, 80, false);
  return isRecord(value) && hasOnlyKeys(value, ['control', 'region', 'object', 'field', 'before', 'after', 'panel'])
    && named(value.control) && (value.region === undefined || named(value.region))
    && (value.object === undefined || named(value.object)) && interactionFields.some(field => field === value.field)
    && (value.panel === undefined || value.field === 'expanded' && isText(value.panel, 80, false))
    && typeof value.before === 'boolean' && typeof value.after === 'boolean' && value.before !== value.after;
}

function isReadResult(value: unknown): value is ReadResult {
  if (!isRecord(value)) return false;
  if (!hasOnlyKeys(value, ['query', 'nodes', 'truncated', 'status', 'entrance', 'expandFirst', 'interaction'])) return false;
  const { query, nodes, status, truncated, expandFirst, interaction, entrance } = value;
  if (!isReadQuery(query) || typeof truncated !== 'boolean') return false;
  if (status !== 'ok' && status !== 'empty' && status !== 'unavailable') return false;
  if (!Array.isArray(nodes) || nodes.length > 100 || !nodes.every(isEvidence)) return false;

  if (expandFirst !== undefined) {
    if (status !== 'ok' || query.type !== 'search') return false;
    if (!Array.isArray(expandFirst) || expandFirst.length === 0 || expandFirst.length > 3) return false;
    const validExpandTargets = expandFirst.every(id => isId(id)
      && nodes.some(node => node.id === id && node.available && node.expanded === false && pointRoles.has(node.role)));
    if (!validExpandTargets) return false;
  }

  if (interaction !== undefined) {
    if (status !== 'ok' || query.type !== 'inspect' || !isRecord(interaction)) return false;
    if (!hasOnlyKeys(interaction, ['id', 'next', 'steps']) || !isId(interaction.id)) return false;
    if (typeof interaction.next !== 'number' || !Number.isInteger(interaction.next) || interaction.next < 0) return false;
    if (!Array.isArray(interaction.steps) || interaction.steps.length > interactionStepLimit) return false;
    if (interaction.next >= interaction.steps.length || !interaction.steps.every(isInteractionStep)) return false;
    const step = interaction.steps[interaction.next];
    const hasCurrentControl = nodes.some(node => node.id === query.id && node.available && node.viewport
      && node.role === step.control.role && node.label === step.control.label && node[step.field] === step.before);
    if (!hasCurrentControl) return false;
  }

  if (entrance === undefined) return true;
  if (status !== 'ok' || query.type !== 'inspect' || query.property !== 'scope') return false;
  if (!nodes.some(node => node.id === query.id && node.available && pointRoles.has(node.role))) return false;
  if (!isRecord(entrance) || !hasOnlyKeys(entrance, ['scopeId', 'subjectId', 'witnessId'])) return false;
  return [entrance.scopeId, entrance.subjectId, entrance.witnessId]
    .every(id => isId(id) && nodes.some(node => node.id === id));
}

function isPrevious(value: unknown): value is NonNullable<GuideRequest['previous']> {
  return isRecord(value) && hasOnlyKeys(value, ['instruction', 'target'])
    && isText(value.instruction, 500, false) && (value.target === undefined || isEvidence(value.target));
}

function isRecentClick(value: unknown): boolean {
  return isRecord(value) && hasOnlyKeys(value, ['site', 'role', 'label'])
    && isText(value.site, 255, false) && /^[^/?#@\s]+$/.test(value.site)
    && isText(value.role, 40, false) && isText(value.label, 120, false);
}

// 严格限制发送给上游的证据字段和长度，拒绝附带完整地址、页面源码等额外数据。
export function isGuideRequest(value: unknown): value is GuideRequest {
  if (!isRecord(value) || !isText(value.goal, 500, false)) return false;
  if (!hasOnlyKeys(value, ['goal', 'page', 'reads', 'finishOnly', 'previous', 'recentAction', 'recentClick',
    'feedback', 'userAnswer', 'requirements', 'reviewRequirements', 'verifiedRequirements'])) return false;

  const { requirements, page, finishOnly, reads, previous, recentAction, recentClick,
    feedback, userAnswer, verifiedRequirements, reviewRequirements } = value;
  if (requirements !== undefined && (!isRequirementList(requirements)
    || (requirements.length > 0 && !coversGoal(value.goal, requirements)))) return false;
  if (!isObservation(page) || typeof finishOnly !== 'boolean') return false;
  if (!Array.isArray(reads) || reads.length > guideReadLimit || !reads.every(isReadResult)) return false;
  if (previous !== undefined && !isPrevious(previous)) return false;
  if (recentAction !== undefined && !isText(recentAction, 500, false)) return false;
  if (recentClick !== undefined && !isRecentClick(recentClick)) return false;
  if (feedback !== undefined && !isText(feedback, guideFeedbackLimit)) return false;
  if (userAnswer !== undefined && !isText(userAnswer, 500)) return false;
  if (verifiedRequirements !== undefined) {
    if (!Array.isArray(verifiedRequirements) || verifiedRequirements.length > 5) return false;
    if (!verifiedRequirements.every(index => isRequirementIndex(index) && requirements?.[index] !== undefined)) return false;
  }
  if (reviewRequirements !== undefined
    && (reviewRequirements !== true || requirements === undefined || !canReviewRequirements(requirements))) {
    return false;
  }
  return true;
}
