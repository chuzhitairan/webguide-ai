/**
 * 【它是干什么的】
 * 单轮网页观察与临时编号中枢：扫描当前网页结构，把可见按钮、区域、正文和状态打包成给 AI（大模型）阅读的结构化快照，
 * 并支撑 AI 按需“局部补看”和“历史经验回忆”。
 *
 * 【上下游关系】
 * - 上游：`entrypoints/guide-page.ts`（每轮引导开始时调用 `createObservation()` 创建本轮观察实例，并在点击、补看与终点核验时查询它）。
 * - 下游：调用 `page-semantics.ts` 解析单节点角色与文案、`locator.ts` 判断可见性与隐私安全取词、`panel-disclosure.ts` 关联展开面板，
 *   以及可选的 `font-size.ts`（字号测量）和 `../guide/experience-map.ts`（历史经验匹配）。
 *
 * 【文件内部主要干哪几件事】
 * 1. DOM（文档对象模型，浏览器把网页结构表示成的节点树）与 Shadow DOM（影子 DOM，网页组件隔离内部元素的子树）遍历（`descendants`、`collect`）：
 *    递归穿过组件影子子树与 `<slot>`（插槽分发内容），跳过扩展自身浮窗；按优先级排序（`priority`）并用预算上限控制返回量。
 * 2. 临时节点编号与防复用校验（`remember`、`resolve`、`retain`、`contextFor`）：
 *    为节点分配单调递增的临时编号 `id`，同时向上绑定其所属区域/地标（`region`，如导航栏、主内容区）和条目对象（`object`）；
 *    后续每次 `resolve()` 都重读并核对控件、角色、名称、面板与归属五项身份，一旦元素被移除或被网页框架复用到别的数据行，旧编号立刻作废。
 * 3. 首读页面快照组装（`page()`）：
 *    采集视口（浏览器当前可视窗口区域）内优先控件、主标题和上下文键 `contextKey`，优先置顶上步聚焦目标、刚展开面板内的新增项、
 *    刚选过的隐藏单选/复选状态以及已关注的字号数值。
 * 4. 按需局部补看（`read()`、`readInspect`、`readRegionOrSearch`、`foldedMatches`、`headedContent`）：
 *    响应三类补看：`inspect`（查单节点正文段落、同名控件归属消歧、字号或相邻选项）、`region`（深入某个滚动区或展开面板）、
 *    `search`（按关键词跨屏检索，并附带所属区域或折叠展开入口）。
 * 5. 历史经验回忆与点击反查（`namedSubject`、`subjectEntrance`、`entranceIdentity`、`recallEntrances`、`recallLookups`、`recallOption`、`clicked`）：
 *    按当前主题、表格/面板特征或页内词条定义快速召回已验证入口与选项，并把真实点击事件路径映射回已编号的控件。
 *
 * 【关键防坑与边界】
 * - 隐私与自身隔离：名称采集全部交给 `locator.ts` 过滤输入框等私密内容，遍历时跳过扩展自身界面（`isGuideUi`），避免泄露用户数据或误扫浮窗。
 * - 性能与编号安全：单次遍历上限 `scanLimit = 6000`（超限置 `truncated: true`）、首读上限 `40` 条、补看上限 `20` 条，防止大页面卡顿；
 *   跨轮次 `retain()` 保留当前 `nextId` 绝不回收旧号码，杜绝编号串位指错按钮。
 */
import { explicitTermsMissingFrom, pointRoles } from '@webguide/shared/guide-protocol';
import type { Evidence, LookupSuggestion, Observation, ReadQuery, ReadResult } from '@webguide/shared/guide-protocol';
import type { createFontSizeMeasurements } from './font-size.js';
import { isGuideUi } from '../guide/page-messages.js';
import type { HeadingSizeExperience } from '../guide/learned-experience.js';
import { appliesScopedEntrance, mentionsSubject, sameScopedEntrance, scopedLabel } from '../guide/experience-map.js';
import type { ScopedEntrance, ScopedLookup } from '../guide/experience-map.js';
import { controlLabel, insidePageScope, isEnabledTarget, isVisibleTarget, pageParent, verticalScrollRange } from './locator.js';
import { definitionsOf, describeElement, describesTerm, entryRoles, objectRoles, regionRoles, semanticRole, standaloneText,
  tableHeaders } from './page-semantics.js';
import type { Candidate } from './page-semantics.js';
import { linkedPanel, panelExpanded } from './panel-disclosure.js';
import type { LinkedPanel, PanelForControl } from './panel-disclosure.js';

// 观察与补看的硬性预算，控制每次发给模型的节点数和单次遍历 DOM 的耗时上限：
// - `pageLimit = 40`：首读快照最多返回 40 个高优先级可见节点；
// - `readLimit = 20`：单次 region/search 补看最多返回 20 个节点；
// - `scanLimit = 6000`：遍历 DOM 树的节点数上限，超限即置 `truncated: true` 防止大页面卡顿。
const pageLimit = 40;
const readLimit = 20;
const scanLimit = 6000;
const entryLinkLimit = 3;
const entryScanLimit = 120;
const foldedControlSelector = '[aria-expanded="false"], details:not([open]) > summary, input[type="checkbox"][aria-haspopup]';
const subjectRoles = new Set(['treeitem', 'row', 'option', 'listitem', 'gridcell']);
const subjectPanels = new Set(['region', 'complementary', 'group', 'tabpanel', 'form', 'dialog', 'article']);
const lookupPanels = new Set(['region', 'tabpanel', 'table']);
const lookupPanelSelector = '[role~="region"], [role~="tabpanel"], section[aria-label], section[aria-labelledby], table';
// 三处主标题选择器有意保持不同严格度：
// - `primaryHeadingSelector`：包含 ARIA 一级标题，用于 `headedContent` 补看正文段落；
// - `namedSubject` 内联限定 `main` 内的一级标题，用于识别当前文档主题对象；
// - `primaryHeading()` 仅查页面唯一可见原生 `<h1>`，用于字号测量基准与跨页复验，减少误匹配。
const primaryHeadingSelector = 'h1, [role~="heading"][aria-level="1"]';
const contentScope = 'main, article, [role~="main"], [role~="article"]';
const paragraphScope = contentScope + ', aside, nav, header, footer, form, dialog, [role~="complementary"], [role~="navigation"], '
  + '[role~="banner"], [role~="contentinfo"], [role~="form"], [role~="dialog"], [role~="alertdialog"]';

interface Context {
  region?: number;
  object?: number;
}

interface Binding extends Context {
  id: number;
  element: Element;
  control: Element;
  role: string;
  label: string;
  panel?: LinkedPanel;
}

type RetainedBindings = { bindings: Binding[]; nextId: number };
export type ObservedTarget = { element: Element; control: Element; evidence: Evidence; panel?: Element };

export type RecentChoice = {
  element: Element;
  control: HTMLInputElement;
  parent: Element | null;
  form: HTMLFormElement | null;
  name: string;
  label: string;
  role: 'radio' | 'checkbox';
};

function compact(value: string, limit: number): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, limit);
}

function* descendants(root: Element | Document): Iterable<Element> {
  const slot = root.nodeType === 1 && (root as Element).localName === 'slot' ? root as HTMLSlotElement : undefined;
  const children = slot?.assignedNodes().length
    ? slot.assignedElements({ flatten: true }) : ((root as Element).shadowRoot ?? root).children;
  for (const child of children) {
    if (isGuideUi(child)) continue;
    yield child;
    yield* descendants(child);
  }
}

// 候选节点排序优先级（数值越小越靠前，决定在 pageLimit/readLimit 截断时优先保留谁）：
// -1: 搜索关键词精确匹配到的可用入口；0: 搜索命中的 term，或视口内的区域/选中项/状态提示；
//  1: 视口内带名称的非正文控件；2: 视口内正文或无名节点；3: 屏外节点。
function priority(candidate: Candidate, keyword: string): number {
  const { viewport, available, selected, role, label } = candidate.details;
  // 精确匹配的可用入口优先，屏外的同名链接也排在标题和正文前面。
  if (keyword && label.toLowerCase() === keyword && available && pointRoles.has(role)) return -1;
  if (keyword && role === 'term') return 0;
  if (!viewport) return 3;
  if (candidate.isRegion || selected || role === 'alert' || role === 'status') return 0;
  return label && role !== 'text' ? 1 : 2;
}

function matchesSearch(keyword: string): (label: string) => boolean {
  if (!/^[#\p{L}\p{N}._-]+$/u.test(keyword) || !/\p{N}/u.test(keyword)) {
    return label => label.toLowerCase().includes(keyword);
  }
  // 有数字的完整标识按边界匹配，例如 #1 和订单 ORD-17。
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u');
  return label => pattern.test(label.toLowerCase());
}

function collapsedContent(control: Element): Element | undefined {
  // HTML 原生折叠、显式关联，以及带可见标签的复选框弹出菜单。
  if (control.localName === 'summary' && control.parentElement?.localName === 'details') return control.parentElement;
  const id = control.getAttribute('aria-controls')?.trim();
  if (id) return (control.getRootNode() as Document | ShadowRoot).getElementById?.(id) ?? undefined;
  if (!control.matches('input[type="checkbox"][aria-haspopup]:not([aria-haspopup="false"])')) return;
  const label = control.nextElementSibling;
  if (label?.localName !== 'label' || (label as HTMLLabelElement).control !== control) return;
  const content = label.nextElementSibling;
  // 只有紧邻同一开关和标签、且唯一隐藏的容器才作为候选。
  if (!content || content.nextElementSibling) return;
  const style = control.ownerDocument.defaultView?.getComputedStyle(content);
  if (content.childElementCount && (style?.display === 'none' || style?.visibility === 'hidden')) return content;
}

function containsFoldedAction(content: Element, control: Element, query: string): boolean {
  const matches = matchesSearch(query);
  let scanned = 0;
  for (const item of descendants(content)) {
    if (scanned++ >= entryScanLimit) return false;
    if (item === control || control.contains(item)) continue;
    const role = semanticRole(item);
    // 在本地匹配可操作项的标签，搜索结果只保留展开控件。
    if (role && pointRoles.has(role) && !item.matches('input, textarea, [contenteditable]')
      && isEnabledTarget(item) && matches(controlLabel(item, { includeHiddenLabel: true }))
      && !isVisibleTarget(item, item.ownerDocument)) return true;
  }
  return false;
}

type EntranceContext = { entry: ScopedEntrance; panel: Evidence; witness: Evidence };
type RecalledEntrance = EntranceContext & { read: ReadResult; target: Evidence };

// 实例归属一轮。首读与补看使用同一组编号，失效的编号不能指向后来复用的节点。
export function createObservation(document: Document, focus?: Element, fontSizes?: ReturnType<typeof createFontSizeMeasurements>,
  recentChoice?: RecentChoice, retained?: RetainedBindings,
  sitePanels?: { forControl?: PanelForControl; byId: (id: number) => Element | undefined }): {
  page(): Observation & { contextKey: string };
  read(query: ReadQuery): ReadResult;
  resolve(id: number): ObservedTarget | undefined;
  readCurrentControl(element: Element): ObservedTarget | undefined;
  retain(ids: number[]): RetainedBindings;
  clicked(path: EventTarget[]): ObservedTarget | undefined;
  matchingControls(label: string, roles: ReadonlySet<string>): { matches: { element: Element; id: number }[]; truncated: boolean };
  namedControls(label: string, roles: ReadonlySet<string>, requireComplete?: boolean): { element: Element; id: number }[];
  optionGroup(element: Element): Pick<HeadingSizeExperience, 'caption' | 'option'> | undefined;
  primaryHeading(includeOffscreen?: boolean): Evidence | undefined;
  definitionAtAnchor(anchor: string): Evidence[];
  recallOption(entries: HeadingSizeExperience[]): { choice?: ReadResult; contradicted: Set<HeadingSizeExperience> };
  namedSubject(goal: string): Evidence | undefined;
  subjectEntrance(target: Evidence, subject: Evidence): EntranceContext | undefined;
  entranceIdentity(target: Evidence, goal: string): string | undefined;
  recallEntrances(entries: ScopedEntrance[], goal: string): RecalledEntrance[];
  scopedLookup(target: Evidence, suggestion: LookupSuggestion): ScopedLookup | undefined;
  recallLookups(entries: ScopedLookup[]): { read: ReadResult; entry: ScopedLookup } | undefined;
} {
  const bindings = new Map(retained?.bindings.map(binding => [binding.id, binding]));
  const ids = new WeakMap(retained?.bindings.map(binding => [binding.element, binding.id]));
  let nextId = retained?.nextId ?? 1;

  /**
   * 跨观察轮次保留指定证据编号及其祖先容器（`region`/`object`），并连同当前 `nextId` 一起传递给下一轮。
   * 这样同文档的 `retainedProofs` 仍能按原编号复验，同时保证已从 DOM 移除的旧编号绝不会被新控件重用。
   */
  function retain(references: number[]) {
    const kept = new Map<number, Binding>();
    for (const id of references) keep(id);
    // 原控件消失时也不能把它的号码交给新控件。
    return { bindings: [...kept.values()], nextId };

    function keep(id: number | undefined) {
      if (id === undefined || kept.has(id)) return;
      const binding = bindings.get(id);
      if (!binding?.element.isConnected) return;
      kept.set(id, binding);
      keep(binding.region);
      keep(binding.object);
    }
  }

  function forget(id: number, element: Element) {
    bindings.delete(id);
    if (ids.get(element) === id) ids.delete(element);
  }

  function contextFor(element: Element): Context {
    const ancestors: { candidate: Candidate; isObject: boolean }[] = [];
    for (let node = pageParent(element); node; node = pageParent(node)) {
      const role = semanticRole(node) ?? '';
      const isObject = objectRoles.has(role);
      if (!isObject && !regionRoles.has(role) && !verticalScrollRange(node)) continue;
      const candidate = describeElement(node, document);
      if (candidate) ancestors.push({ candidate, isObject });
    }
    // 从外到内复查，整行被复用或区域换了名字时，下面的旧控件一并失效。
    const context: Context = {};
    for (const { candidate, isObject } of ancestors.reverse()) {
      const { id } = remember(candidate, context);
      if (candidate.isRegion) context.region = id;
      if (isObject) context.object = id;
    }
    return context;
  }

  function disclosure(candidate: Candidate) {
    const { details: { role, expanded, checked, selected }, control } = candidate;
    if ((role === 'button' || role === 'link') && expanded === undefined && checked === undefined && selected === undefined) {
      return linkedPanel(control, sitePanels?.forControl);
    }
  }

  function samePanel(first?: LinkedPanel, second?: LinkedPanel) {
    return first?.element === second?.element && first?.label === second?.label;
  }

  function evidence(candidate: Candidate, id: number, { region, object }: Context, panel?: LinkedPanel): Evidence {
    const fontSize = fontSizes?.evidence(candidate.element, candidate.details);
    return { id, ...candidate.details, ...(region === undefined ? {} : { region }),
      ...(object === undefined ? {} : { object }), ...(fontSize ? { fontSize } : {}),
      ...(panel ? { panel: panel.label, expanded: panelExpanded(panel, document) } : {}) };
  }

  function remember(candidate: Candidate, { region, object } = contextFor(candidate.element)): Evidence {
    const { element, control, details: { role, label } } = candidate;
    const panel = disclosure(candidate);
    const priorId = ids.get(element);
    const prior = priorId === undefined ? undefined : bindings.get(priorId);
    if (prior?.control === control && prior.role === role && prior.label === label && samePanel(prior.panel, panel)
      && (candidate.details.stateOnly || prior.region === region && prior.object === object)) {
      return evidence(candidate, prior.id, { region, object }, panel);
    }
    if (prior) forget(prior.id, element);
    const id = nextId++;
    bindings.set(id, { id, element, control, role, label, region, object, panel });
    ids.set(element, id);
    return evidence(candidate, id, { region, object }, panel);
  }

  function readHiddenChoice(element: Element): Candidate | undefined {
    if (!recentChoice || recentChoice.element !== element) return;
    const { control, parent, form, name, label, role } = recentChoice;
    // 保留原生控件的身份。面板移除、换了对象或标签改绑时，旧证据自动失效。
    if (!control.isConnected || control.ownerDocument !== document || !element.isConnected || element.parentElement !== parent
      || (element !== control && (element as HTMLLabelElement).control !== control)
      || control.form !== form || control.name !== name || control.type !== role
      || controlLabel(control, { includeHiddenLabel: true }) !== label) return;
    return { element, control, isRegion: false, details: { role, label, checked: control.checked,
      viewport: false, available: false, stateOnly: true } };
  }

  /**
   * 防 DOM 节点复用校验：按编号反查真实 DOM 元素并重新采集其语义与上下文。
   * 必须通过五元组一致性校验（`control`、`role`、`label`、`panel`，以及非 `stateOnly` 时的 `region`/`object`），
   * 只要任意一项改变（例如虚拟列表把同一 DOM 节点换成了另一行），就立刻注销旧编号并返回 undefined。
   */
  function resolve(id: number) {
    const previous = bindings.get(id);
    if (!previous) return;
    const { element } = previous;
    const candidate = describeElement(element, document, previous.role === 'text') ?? readHiddenChoice(element)
      ?? readHiddenDisclosure(previous);
    const { region, object } = candidate ? contextFor(element) : {};
    const panel = candidate && disclosure(candidate);
    if (!candidate || previous.control !== candidate.control || previous.role !== candidate.details.role || previous.label !== candidate.details.label
      || !samePanel(previous.panel, panel) || (!candidate.details.stateOnly && (previous.region !== region || previous.object !== object))) {
      forget(id, element);
      return;
    }
    return { element, control: candidate.control, evidence: evidence(candidate, id, { region, object }, panel), panel: panel?.element };
  }

  function readHiddenDisclosure({ element, control, role, label, panel }: Binding): Candidate | undefined {
    // 关闭面板后，按钮也可能一起隐藏。只保留原控件，关联和实际状态仍由 resolve 重新读取。
    if (!panel || control !== element || !element.isConnected || element.ownerDocument !== document
      || semanticRole(control) !== role || controlLabel(control, { includeHiddenLabel: true }) !== label) return;
    return { element, control, isRegion: false, details: { role, label, viewport: false, available: false, stateOnly: true } };
  }

  function nearbyScopes(target: Evidence): Evidence[] {
    const nodes: Evidence[] = [];
    const object = target.object === undefined ? undefined : resolve(target.object);
    if (object) nodes.push(object.evidence);
    // 最近的区域可能同名，再往上带几个区域，让模型能分清各自的面板。
    for (let region = target.region; region !== undefined && nodes.length < 4;) {
      const scope = resolve(region);
      if (!scope) break;
      if (scope.evidence.id !== target.object) nodes.push(scope.evidence);
      region = scope.evidence.region;
    }
    return nodes;
  }

  function foldedMatches(query: string, scope?: Element): Evidence[] {
    const matches: Evidence[] = [];
    const controls = new Set<Element>();
    if (scope?.matches(foldedControlSelector)) controls.add(scope);
    for (const { control } of bindings.values()) {
      if (control.matches(foldedControlSelector) && (!scope || insidePageScope(control, scope))) controls.add(control);
    }
    // 首读有条数上限。补看也能找出摘要里尚未列出的展开控件。
    for (const control of (scope ?? document).querySelectorAll(foldedControlSelector)) controls.add(control);
    let checked = 0;
    for (const control of controls) {
      if (checked++ >= 24) break;
      const label = control instanceof HTMLInputElement ? control.labels?.[0] : undefined;
      const target = describeElement(control, document) ?? (label ? describeElement(label, document) : undefined);
      if (!target?.details.available || target.details.expanded !== false || !pointRoles.has(target.details.role)) continue;
      const content = collapsedContent(control);
      if (!content || !containsFoldedAction(content, control, query)) continue;
      matches.push(remember(target));
      if (matches.length === 3) break;
    }
    return matches;
  }

  function namedSubject(goal: string): Evidence | undefined {
    const subjects: Evidence[] = [];
    const headings: Evidence[] = [];
    // 选中对象优先。文件页也可以用当前正文区的一级标题识别对象。
    for (const binding of [...bindings.values()]) {
      if ((!subjectRoles.has(binding.role) && binding.role !== 'heading') || !mentionsSubject(goal, binding.label)) continue;
      const current = resolve(binding.id);
      if (!current?.evidence.available) continue;
      if (subjectRoles.has(binding.role) && current.evidence.selected) subjects.push(current.evidence);
      if (binding.role === 'heading' && current.element.matches('h1, [role="heading"][aria-level="1"]')
        && current.element.closest('main, [role="main"]')) headings.push(current.evidence);
    }
    if (subjects.length) return subjects.length === 1 ? subjects[0] : undefined;
    return headings.length === 1 ? headings[0] : undefined;
  }

  function panelHeadings(panel: Element) {
    return panel.querySelectorAll(':scope > :is(h1, h2, h3, h4, h5, h6, [role="heading"]), '
      + ':scope > header > :is(h1, h2, h3, h4, h5, h6, [role="heading"])');
  }

  function subjectEntrance(target: Evidence, subject: Evidence) {
    if (!target.available || !pointRoles.has(target.role)) return;
    for (const { id } of nearbyScopes(target)) {
      const panel = resolve(id);
      if (!panel || !subjectPanels.has(panel.evidence.role)) continue;
      let witness: Evidence | undefined;
      if (subject.role === 'heading') {
        const heading = resolve(subject.id);
        const root = panel.element.getRootNode() as Document | ShadowRoot;
        const labels = panel.element.getAttribute('aria-labelledby')?.trim().split(/\s+/) ?? [];
        // 文件标题可以在工具栏外。面板需要拥有该标题或直接引用这个标题节点。
        if (heading && ([...panelHeadings(panel.element)].includes(heading.element)
          || labels.some(label => root.getElementById(label) === heading.element))) witness = heading.evidence;
      } else {
        const heading = [...panelHeadings(panel.element)]
          .filter(element => mentionsSubject(controlLabel(element), subject.label))
          .map(element => describeElement(element, document)).find(candidate => candidate?.details.role === 'heading');
        witness = mentionsSubject(panel.evidence.label, subject.label) ? panel.evidence : heading && remember(heading);
      }
      if (!witness) continue;
      const entry: ScopedEntrance = {
        site: document.location.hostname,
        subjectRole: subject.role,
        panel: { role: panel.evidence.role, label: scopedLabel(panel.evidence.label, subject.label) },
        control: { role: target.role, label: scopedLabel(target.label, subject.label) },
      };
      return { entry, panel: panel.evidence, witness };
    }
  }

  function matchingControls(label: string, roles: ReadonlySet<string>) {
    if (!label) return { matches: [], truncated: false };
    const name = label.toLowerCase();
    const matches: { element: Element; id: number }[] = [];
    let scanned = 0;
    for (const element of descendants(document.body ?? document)) {
      if (scanned++ >= scanLimit) return { matches, truncated: true };
      // 和观察器用同一套控件名称，保留滚动区域外已经渲染的可用控件。
      const candidate = describeElement(element, document);
      if (candidate?.details.available && roles.has(candidate.details.role)
        && candidate.details.label.toLowerCase() === name) matches.push({ element, id: remember(candidate).id });
    }
    return { matches, truncated: false };
  }

  function namedControls(label: string, roles: ReadonlySet<string>, requireComplete = false) {
    const { matches, truncated } = matchingControls(label, roles);
    return requireComplete && truncated ? [] : matches;
  }

  function entranceIdentity(target: Evidence, goal: string): string | undefined {
    if (target.role !== 'button' && target.role !== 'link') return;
    const subject = namedSubject(goal);
    const context = subject && subjectEntrance(target, subject);
    const panel = context && resolve(context.panel.id);
    const current = resolve(target.id);
    if (!panel || !context || !subject || !current) return;
    // 快速路径只认目标控件与它已核对的身份。额外标识需要模型查看实际选项。
    if (explicitTermsMissingFrom(goal, [document.location.hostname, subject.label, target.label,
      context.panel.label, context.witness.label]).length) return;
    const alternatives = namedControls(target.label, pointRoles, true)
      .filter(match => insidePageScope(match.element, panel.element));
    if (alternatives.length !== 1 || alternatives[0].element !== current.element) return;
    const state = ({ role, label, selected, expanded, checked, editable }: Evidence) => [role, label, selected, expanded, checked, editable];
    const control = current.control;
    const action = ['href', 'target', 'download', 'aria-pressed', 'aria-haspopup', 'aria-current']
      .map(attribute => control.getAttribute(attribute));
    // 不沿用旧控件编号。记录的摘要绑定当前地址、原目标、面板和控件状态，允许重新滚到控件。
    return JSON.stringify([document.location.href, document.baseURI, document.title, goal.trim(), state(subject), state(context.witness),
      ...nearbyScopes(current.evidence).map(state), state(current.evidence), action]);
  }

  function owningEntry(element: Element): Element | undefined {
    for (let owner = pageParent(element); owner; owner = pageParent(owner)) {
      const role = semanticRole(owner) ?? '';
      if (objectRoles.has(role)) return entryRoles.has(role) ? owner : undefined;
    }
  }

  function* entryLinks(entry: Element): Iterable<Candidate> {
    let scanned = 0;
    let links = 0;
    for (const element of descendants(entry)) {
      if (scanned++ >= entryScanLimit || links >= entryLinkLimit) return;
      if (semanticRole(element) !== 'link') continue;
      // 只带回这个条目直接拥有的链接，跳过嵌套条目。相邻条目也不在扫描范围内。
      if (owningEntry(element) !== entry) continue;
      const link = describeElement(element, document);
      if (link) {
        links++;
        yield link;
      }
    }
  }

  function adjacentOptions(element: Element, role: string): Candidate[] {
    if (role !== 'heading' && role !== 'text') return [];
    // 普通文字也可能标记一组选项。只读标题后紧接着的小块，同名或不相关的选项可再用所属区域区分。
    const next = element.nextElementSibling;
    if (!next || pageParent(next) !== pageParent(element) || next.childElementCount < 2 || next.childElementCount > 6) return [];
    return Array.from(next.children).flatMap(child => {
      const option = describeElement(child, document, true);
      if (!option?.details.viewport || !option.details.label || option.details.label.length > 60) return [];
      return option.details.role === 'text' || pointRoles.has(option.details.role) ? [option] : [];
    });
  }

  function optionCaption(element: Element): Candidate | undefined {
    const caption = describeElement(element, document, true);
    if (caption?.details.viewport && caption.details.label && caption.details.label.length <= 60
      && ['text', 'heading'].includes(caption.details.role)) return caption;
  }

  function firstDefinition(term: Element): Candidate | undefined {
    for (const definition of definitionsOf(term)) {
      const text = definition.querySelector('p') ?? definition;
      if (!describesTerm(term, text)) continue;
      const candidate = describeElement(text, document, true);
      if (candidate?.details.role === 'text') return candidate;
    }
  }

  function headedContent(target: ObservedTarget): Evidence[] {
    const { element, evidence: node } = target;
    // 有名称的页头可以指向主标题。先确认确实有一个可见且同名的一级标题。
    const heading = node.role === 'banner' ? element.querySelector(primaryHeadingSelector) : element;
    const scope = heading?.closest(contentScope);
    if (!heading?.matches(primaryHeadingSelector) || !scope || node.object !== undefined) return [];
    const title = describeElement(heading, document);
    if (title?.details.role !== 'heading' || !title.details.viewport || title.details.label !== node.label
      || scope.querySelectorAll(primaryHeadingSelector).length !== 1) return [];

    const paragraphs: Candidate[] = [];
    for (const paragraph of Array.from(scope.querySelectorAll('p')).slice(0, 24)) {
      // 跳过菜单、表单、页脚和另一个主题的正文。只补看这个标题后面能看见的段落。
      if (paragraph.closest(paragraphScope) !== scope || !(heading.compareDocumentPosition(paragraph) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      const text = describeElement(paragraph, document, true);
      if (text?.details.role !== 'text' || !text.details.viewport || !text.details.label || text.details.label === title.details.label) continue;
      paragraphs.push(text);
      if (paragraphs.length === 2) break;
    }
    return paragraphs.length ? [remember(title), ...paragraphs.map(paragraph => remember(paragraph))] : [];
  }

  function collect(root: Element | Document, limit: number, includeOffscreen: boolean, keyword = '', trackContext = false) {
    const matches: Candidate[] = [];
    const context: Candidate[] = [];
    let scanned = 0;
    let truncated = false;
    let heading = '';
    const matchesKeyword = matchesSearch(keyword);
    for (const element of descendants(root)) {
      if (scanned++ >= scanLimit) {
        truncated = true;
        break;
      }
      // 列表条目用于定向搜索和关联，不额外占用普通页面地图的条数。
      const role = semanticRole(element);
      if (!keyword && (role === 'listitem' || (element.localName === 'tr' && !element.hasAttribute('role')))) continue;
      // 首读和区域补看带上正文段落。普通 div、span 文字仍由关键词补看。
      const candidate = describeElement(element, document, Boolean(keyword) || element.localName === 'p');
      if (!candidate) continue;
      const { label, viewport, selected } = candidate.details;
      if (!heading && element.localName === 'h1') heading = label;
      // 当前目录链接会随滚动而变。真正选中的对象和打开的对话框要独立于视口核对。
      const selectedObject = selected && (role !== 'link' || candidate.control.getAttribute('aria-selected') === 'true');
      if (trackContext && context.length < pageLimit && (selectedObject || role === 'dialog' || role === 'alertdialog')) {
        context.push(candidate);
      }
      if (!matchesKeyword(label)) continue;
      if (includeOffscreen || viewport) matches.push(candidate);
      else truncated = true;
    }
    matches.sort((first, second) => priority(first, keyword) - priority(second, keyword));
    const selected = new Map<Element, Candidate>();
    const expanded = new Set<Element>();
    const nearby = new Map<Element, Candidate>();
    for (const candidate of matches.slice(0, limit)) {
      selected.set(candidate.element, candidate);
      if (!keyword) continue;
      const role = candidate.details.role;
      if (role === 'term') {
        const definition = firstDefinition(candidate.element);
        if (definition) selected.set(definition.element, definition);
      }
      for (const option of adjacentOptions(candidate.element, role)) nearby.set(option.element, option);
      const owner = role === 'text' ? owningEntry(candidate.element) : undefined;
      const entry = entryRoles.has(role) ? candidate : owner && describeElement(owner, document);
      if (!entry || expanded.has(entry.element)) continue;
      expanded.add(entry.element);
      selected.set(entry.element, entry);
      for (const link of entryLinks(entry.element)) selected.set(link.element, link);
    }
    // 精确命中仍放在前面。相邻选项只用本次补看剩余的名额。
    for (const [element, option] of nearby) {
      if (selected.size >= limit) break;
      if (!selected.has(element)) selected.set(element, option);
    }
    const nodes = [...selected.values()].slice(0, limit).map(candidate => remember(candidate));
    return { heading, nodes, context, truncated: truncated || matches.length > limit || selected.size > limit };
  }

  const focusCandidate = focus && describeElement(focus, document, true);
  const focusId = focusCandidate && remember(focusCandidate).id;

  function readInspect(query: Extract<ReadQuery, { type: 'inspect' }>): ReadResult {
    const unavailable: ReadResult = { query, nodes: [], truncated: false, status: 'unavailable' };
    const target = resolve(query.id);
    if (!target) return unavailable;
    if (query.property === 'content') {
      const nodes = headedContent(target);
      return { query, nodes, truncated: false, status: nodes.length ? 'ok' : 'empty' };
    }
    if (query.property === 'scope') {
      const { element, evidence: node } = target;
      const empty: ReadResult = { query, nodes: [], truncated: false, status: 'empty' };
      if (!pointRoles.has(node.role)) return empty;
      // 控件和包含它的同名行可能表示同一个入口。只比较与它分开的候选。
      const matches = namedControls(node.label, pointRoles).filter(other => other.id !== node.id
        && !insidePageScope(other.element, element) && !insidePageScope(element, other.element));
      if (!matches.length) return empty;
      const candidates = [node, ...matches.slice(0, 3).flatMap(other => resolve(other.id)?.evidence ?? [])];
      const byId = new Map(candidates.map(item => [item.id, item]));
      for (const item of candidates) for (const scope of nearbyScopes(item)) byId.set(scope.id, scope);
      return { query, nodes: [...byId.values()], truncated: matches.length > 3, status: 'ok' };
    }
    if (query.property === 'fontSize') {
      const fontSize = fontSizes?.watch(target.element, target.evidence);
      if (!fontSize) return unavailable;
      target.evidence.fontSize = fontSize;
    }
    const nodes = [target.evidence, ...nearbyScopes(target.evidence)];
    // 紧挨着的语义标题为同区的无名图标提供少量上下文。
    const previous = target.element.previousElementSibling;
    if (previous && semanticRole(previous) === 'heading') {
      const heading = describeElement(previous, document);
      if (heading) nodes.push(remember(heading));
    }
    if (!query.property) {
      if (target.evidence.role === 'term') {
        const definition = firstDefinition(target.element);
        if (definition) nodes.push(remember(definition));
      }
      nodes.push(...adjacentOptions(target.element, target.evidence.role).map(option => remember(option)));
    }
    return { query, nodes, truncated: false, status: 'ok' };
  }

  function readRegionOrSearch(query: Exclude<ReadQuery, { type: 'inspect' }>): ReadResult {
    const unavailable: ReadResult = { query, nodes: [], truncated: false, status: 'unavailable' };
    const regionId = query.type === 'region' ? query.id : query.region;
    const region = regionId === undefined ? undefined : resolve(regionId);
    const panel = regionId === undefined ? undefined : region?.panel ?? sitePanels?.byId(regionId);
    const keyword = query.type === 'search' ? compact(query.query, 120).toLowerCase() : '';
    if (region && keyword && region.evidence.expanded === false) {
      const nodes = foldedMatches(keyword, region.control);
      if (nodes.length) return { query, nodes, status: 'ok', truncated: false, expandFirst: nodes.map(node => node.id) };
    }
    const root = panel && isVisibleTarget(panel, document) ? panel
      : region && (regionRoles.has(region.evidence.role) || verticalScrollRange(region.element)) ? region.element : undefined;
    if (regionId !== undefined && !root) return unavailable;

    if (query.type === 'search' && !keyword) return { query, nodes: [], truncated: false, status: 'empty' };
    const { nodes, truncated } = collect(root ?? document.body ?? document, readLimit,
      query.type === 'search' || query.includeOffscreen === true, keyword);
    if (query.type === 'search') {
      // 屏外控件的所属区域可能没出现在首读。把范围和候选一起返回，供模型引用核对。
      const seen = new Set(nodes.map(node => node.id));
      const scopes: Evidence[] = [];
      for (const node of nodes) {
        if (!pointRoles.has(node.role) || node.region === undefined || seen.has(node.region)) continue;
        const scope = resolve(node.region)?.evidence;
        if (!scope) continue;
        seen.add(scope.id);
        scopes.push(scope);
        if (scopes.length === 3) break;
      }
      nodes.push(...scopes);
      if (!nodes.some(node => node.available && pointRoles.has(node.role))) {
        const openers = foldedMatches(keyword, root);
        if (openers.length) return { query, nodes: [...nodes, ...openers], truncated, status: 'ok',
          expandFirst: openers.map(node => node.id) };
      }
    }
    return { query, nodes, truncated, status: nodes.length ? 'ok' : 'empty' };
  }

  const observation = {
    resolve,
    retain,
    readCurrentControl(element: Element) {
      // 只用于复查刚操作的原节点。无需沿用可能已经受布局影响的观察编号。
      if (!element.isConnected) return;
      const candidate = describeElement(element, document);
      if (candidate) return resolve(remember(candidate).id);
    },
    clicked(path: EventTarget[]) {
      for (const element of path) {
        if (!(element instanceof Element)) continue;
        const alias = element instanceof HTMLLabelElement ? element.control : undefined;
        const id = ids.get(element) ?? (alias ? ids.get(alias) : undefined);
        const target = id === undefined ? undefined : resolve(id);
        if (target && pointRoles.has(target.evidence.role)) return target;
      }
    },
    namedSubject,
    subjectEntrance,
    scopedLookup(target, suggestion) {
      for (const node of nearbyScopes(target)) {
        if (!lookupPanels.has(node.role)) continue;
        const scope = resolve(node.id);
        const label = node.role === 'table' ? scope && tableHeaders(scope.element) : node.label;
        if (label && label !== node.role) {
          return { ...suggestion, site: document.location.hostname, panel: { role: node.role, label } };
        }
      }
    },
    recallLookups(entries): { read: ReadResult; entry: ScopedLookup } | undefined {
      if (!entries.length) return;
      const panels: Candidate[] = [];
      // 只查有面板语义的节点。文件清单或隐藏正文可能很长，不消耗逐节点观察的预算。
      const roots = new Set<ParentNode>([document]);
      for (const { element } of bindings.values()) {
        const root = element.getRootNode();
        if (root instanceof ShadowRoot) roots.add(root);
      }
      for (const root of roots) {
        for (const element of root.querySelectorAll(lookupPanelSelector)) {
          const panel = describeElement(element, document);
          if (panel && lookupPanels.has(panel.details.role)) panels.push(panel);
        }
      }
      for (const entry of entries) {
        const { panel, query } = entry;
        const matches = panels.filter(candidate => candidate.details.role === panel.role
          && (panel.role === 'table' ? tableHeaders(candidate.element) : candidate.details.label) === panel.label);
        if (matches.length !== 1) continue;
        const result = observation.read({ type: 'search', region: remember(matches[0]).id, query });
        if (result.status === 'ok' && !result.expandFirst && result.nodes.some(node => node.available && pointRoles.has(node.role))) {
          return { read: result, entry };
        }
      }
    },
    entranceIdentity,
    recallEntrances(entries: ScopedEntrance[], goal: string): RecalledEntrance[] {
      const subject = namedSubject(goal);
      if (!subject) return [];
      const recalled: RecalledEntrance[] = [];
      for (const entry of entries) {
        if (entry.site !== document.location.hostname || entry.subjectRole !== subject.role
          || !appliesScopedEntrance(entry, goal, subject.label)) continue;
        const label = entry.control.label.replaceAll('{object}', () => subject.label);
        const matches = namedControls(label, new Set([entry.control.role])).flatMap(control => {
          const target = resolve(control.id)?.evidence;
          const context = target && subjectEntrance(target, subject);
          return context && sameScopedEntrance(context.entry, entry) ? [{ ...context, entry, target }] : [];
        });
        if (matches.length !== 1) continue;
        const { target, panel, witness } = matches[0];
        const query = { type: 'inspect', id: target.id, property: 'scope' } as const;
        const comparison = observation.read(query);
        const scopes = comparison.nodes.length ? comparison.nodes : [target, ...nearbyScopes(target)];
        const nodes = [...new Map([...scopes, panel, witness, subject].map(node => [node.id, node])).values()];
        const entrance = { scopeId: panel.id, subjectId: subject.id, witnessId: witness.id };
        recalled.push({ ...matches[0], target, read: { query, nodes, truncated: comparison.truncated, status: 'ok', entrance } });
        if (recalled.length === 3) break;
      }
      return recalled;
    },
    optionGroup(element) {
      const previous = element.parentElement?.previousElementSibling;
      const caption = previous && optionCaption(previous);
      if (!caption) return;
      const options = adjacentOptions(caption.element, caption.details.role);
      const option = options.find(candidate => candidate.element === element && candidate.details.available);
      if (option && options.filter(candidate => candidate.details.label === option.details.label).length === 1) {
        return { caption: caption.details.label, option: option.details.label };
      }
    },
    primaryHeading(includeOffscreen = false) {
      const headings = Array.from(document.querySelectorAll('h1')).filter(element => isVisibleTarget(element, document));
      if (headings.length !== 1) return;
      const heading = describeElement(headings[0], document);
      if (heading && (includeOffscreen || heading.details.viewport)
        && heading.details.role === 'heading' && heading.details.label) return remember(heading);
    },
    definitionAtAnchor(anchor: string) {
      const matches = document.querySelectorAll(`#${CSS.escape(anchor)}`);
      const term = matches.length === 1 ? matches[0].closest('dt') : undefined;
      if (!term) return [];
      const signature = describeElement(term, document);
      if (!signature?.details.viewport || signature.details.role !== 'term'
        || (signature.details.label !== anchor && !signature.details.label.startsWith(anchor + '('))) return [];
      const content = firstDefinition(term);
      return content?.details.viewport ? [remember(signature), remember(content)] : [];
    },
    recallOption(entries) {
      const labels = new Set(entries.map(entry => entry.caption));
      const groups = new Map<string, { caption: Candidate; options: Candidate[]; complete: boolean }[]>();
      let scanned = 0;
      for (const element of descendants(document.body ?? document)) {
        if (++scanned > scanLimit) return { contradicted: new Set() };
        // 只在可能领起一组紧邻选项的节点上比较名字，避免读取整个容器的文本。
        const next = element.nextElementSibling;
        if (!next || next.childElementCount < 2 || next.childElementCount > 6) continue;
        if (semanticRole(element) !== 'heading' && !standaloneText(element)) continue;
        if (!labels.has(controlLabel(element))) continue;
        const caption = optionCaption(element);
        if (!caption) continue;
        const options = adjacentOptions(element, caption.details.role);
        const group = { caption, options, complete: options.length === next.childElementCount && verticalScrollRange(next) === 0 };
        groups.set(caption.details.label, [...(groups.get(caption.details.label) ?? []), group]);
      }
      const contradicted = new Set<HeadingSizeExperience>();
      const matches = new Map<Element, { caption: Candidate; option: Candidate; uniqueGroup: boolean }>();
      for (const entry of entries) {
        const named = groups.get(entry.caption) ?? [];
        // 只有完整读到唯一分组，才知道旧选项确实不存在或不可用。折叠和裁剪留给模型补看。
        for (const group of named) {
          const options = group.options.filter(option => option.details.label === entry.option);
          const uniqueGroup = named.length === 1 && group.complete;
          if (uniqueGroup && !options.some(option => option.details.available)) contradicted.add(entry);
          for (const option of options) matches.set(option.element, { caption: group.caption, option, uniqueGroup });
        }
      }
      const match = matches.size === 1 ? matches.values().next().value : undefined;
      if (!match?.uniqueGroup || !match.option.details.available) return { contradicted };
      const caption = remember(match.caption);
      return { contradicted, choice: { query: { type: 'inspect', id: caption.id },
        nodes: [caption, remember(match.option)], status: 'ok', truncated: false } };
    },
    matchingControls,
    namedControls,
    page() {
      const { heading, nodes, context, truncated } = collect(document.body ?? document, pageLimit, false, '', true);
      const focused = focusId === undefined ? undefined : resolve(focusId);
      // 把上一步高亮的控件放到首读前面。仍使用本轮编号，并保持原有观察上限。
      const first = new Map<number, Evidence>();
      if (focused?.evidence.viewport) first.set(focused.evidence.id, focused.evidence);
      if (focused?.evidence.expanded && focused.panel) {
        // 用户刚打开的面板优先读几项。加载晚一点的选项也会在后续观察进入这组候选。
        for (const node of collect(focused.panel, 10, false).nodes) first.set(node.id, node);
      }
      if (recentChoice && !isVisibleTarget(recentChoice.element, document, { asControlLabel: recentChoice.element !== recentChoice.control })) {
        const hidden = readHiddenChoice(recentChoice.element);
        if (hidden) {
          const state = remember(hidden);
          first.set(state.id, state);
        }
      }
      // 带回已经补看的字号，免得用户每点击一次就需要等模型再请求一次测量。
      for (const element of fontSizes?.elements() ?? []) {
        const candidate = describeElement(element, document, true);
        if (candidate?.details.viewport) {
          const node = remember(candidate);
          if (node.fontSize) first.set(node.id, node);
        }
      }
      const ordered = [...first.values(), ...nodes.filter(node => !first.has(node.id))];
      const title = compact(heading || document.title, 160);
      const contextKey = JSON.stringify([title, context.map(candidate => remember(candidate).id)]);
      return {
        title, site: document.location.hostname, nodes: ordered.slice(0, pageLimit), contextKey,
        truncated: truncated || ordered.length > pageLimit,
      };
    },
    read(query) {
      return query.type === 'inspect' ? readInspect(query) : readRegionOrSearch(query);
    },
  } satisfies ReturnType<typeof createObservation>;
  return observation;
}
