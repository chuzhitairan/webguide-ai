import { explicitTermsMissingFrom, pointRoles } from '../../../api/src/guide-protocol.js';
import type { Evidence, LookupSuggestion, Observation, ReadQuery, ReadResult, RecentClick } from '../../../api/src/guide-protocol.js';
import type { createFontSizeMeasurements } from './font-size.js';
import { isGuideUi } from '../guide/page-messages.js';
import type { HeadingSizeExperience } from '../guide/learned-experience.js';
import { appliesScopedEntrance, mentionsSubject, sameScopedEntrance, scopedLabel } from '../guide/experience-map.js';
import type { ScopedEntrance, ScopedLookup } from '../guide/experience-map.js';
import { clipsOverflow, controlLabel, insidePageScope, isEnabledTarget, isVisibleTarget, listEntryLabel, pageParent, verticalScrollRange } from './locator.js';

const pageLimit = 40;
const readLimit = 20;
const scanLimit = 6000;
const entryLinkLimit = 3;
const entryScanLimit = 120;
const foldedControlSelector = '[aria-expanded="false"], details:not([open]) > summary, input[type="checkbox"][aria-haspopup]';

const regionRoles = new Set([
  'alertdialog', 'application', 'article', 'banner', 'complementary', 'contentinfo', 'dialog', 'form', 'grid', 'group',
  'listbox', 'main', 'menu', 'menubar', 'navigation', 'region', 'search', 'table', 'tablist', 'tabpanel', 'toolbar', 'tree', 'treegrid',
]);

const observedRoles = new Set([
  ...regionRoles, 'alert', 'button', 'checkbox', 'combobox', 'gridcell', 'heading', 'link', 'listitem', 'menuitem',
  'menuitemcheckbox', 'menuitemradio', 'option', 'progressbar', 'radio', 'row', 'searchbox', 'slider',
  'spinbutton', 'status', 'switch', 'tab', 'textbox', 'treeitem',
]);
const entryRoles = new Set(['listitem', 'row']);
const objectRoles = new Set([...entryRoles, 'treeitem', 'option']);
const clickRoles = new Set(['link', 'button', 'option', 'menuitem', 'menuitemradio', 'radio', 'tab', 'treeitem', 'row']);
const subjectRoles = new Set(['treeitem', 'row', 'option', 'listitem', 'gridcell']);
const subjectPanels = new Set(['region', 'complementary', 'group', 'tabpanel', 'form', 'dialog', 'article']);
const lookupPanels = new Set(['region', 'tabpanel', 'table']);
const lookupPanelSelector = '[role~="region"], [role~="tabpanel"], section[aria-label], section[aria-labelledby], table';

const nativeRoles: Record<string, string> = {
  article: 'article', aside: 'complementary', button: 'button', dialog: 'dialog', fieldset: 'group',
  footer: 'contentinfo', form: 'form', header: 'banner',
  h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading', main: 'main',
  nav: 'navigation', option: 'option', output: 'status', progress: 'progressbar', summary: 'button', textarea: 'textbox',
};

const inputRoles: Record<string, string> = {
  button: 'button', checkbox: 'checkbox', image: 'button', number: 'spinbutton', radio: 'radio', range: 'slider',
  reset: 'button', search: 'searchbox', submit: 'button',
};

interface Candidate {
  element: Element;
  control: Element;
  isRegion: boolean;
  details: Omit<Evidence, 'id' | 'region'>;
}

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
}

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

function tableHeaders(element: Element): string {
  if (element.localName !== 'table') return '';
  const cells = (element as HTMLTableElement).tHead?.rows;
  if (cells?.length !== 1) return '';
  const headers = [...cells[0].cells];
  if (headers.length < 2 || headers.some(cell =>
    cell.localName !== 'th' || cell.scope === 'row' || cell.rowSpan !== 1)) return '';
  const labels = headers.map(cell => controlLabel(cell));
  // 一行表头可以把两列归在同一个名称下，列跨度也是布局的一部分。
  const signature = labels.map((label, index) =>
    headers[index].colSpan === 1 ? label : `${label} ×${headers[index].colSpan}`).join(' / ');
  return signature.length <= 120 && labels.every(Boolean) && new Set(labels).size === labels.length ? signature : '';
}

function semanticRole(element: Element): string | undefined {
  const explicit = element.getAttribute('role')?.trim().split(/\s+/)[0];
  if (explicit && observedRoles.has(explicit)) return explicit;
  switch (element.localName) {
    case 'a': return element.hasAttribute('href') ? 'link' : undefined;
    case 'li': return explicit === 'none' || explicit === 'presentation' ? undefined : 'listitem';
    case 'tr': return explicit === 'none' || explicit === 'presentation' ? undefined : 'row';
    case 'table': return explicit === 'none' || explicit === 'presentation' ? undefined : 'table';
    case 'input': {
      const type = (element as HTMLInputElement).type;
      return type === 'hidden' ? undefined : inputRoles[type] ?? 'textbox';
    }
    case 'section': return controlLabel(element, { useContents: false }) ? 'region' : undefined;
    case 'select': return (element as HTMLSelectElement).multiple || (element as HTMLSelectElement).size > 1
      ? 'listbox' : 'combobox';
    case 'option': {
      const select = element.closest('select');
      return !select || select.multiple || select.size > 1 ? 'option' : undefined;
    }
    default: return nativeRoles[element.localName];
  }
}

// 几何上位于页面视口内，还可能被内层滚动容器裁掉。
function inViewport(element: Element, view: Window): boolean {
  const box = element.getBoundingClientRect();
  let left = Math.max(box.left, 0);
  let right = Math.min(box.right, view.innerWidth);
  let top = Math.max(box.top, 0);
  let bottom = Math.min(box.bottom, view.innerHeight);
  // 整页滚动由视口负责裁剪。文档滚动元素本身的矩形会随滚动移到视口外。
  for (let node = pageParent(element); node && node !== element.ownerDocument.scrollingElement
    && right > left && bottom > top; node = pageParent(node)) {
    const style = view.getComputedStyle(node);
    const clipsX = clipsOverflow(style, 'x');
    const clipsY = clipsOverflow(style, 'y');
    if (!clipsX && !clipsY) continue;
    const bounds = node.getBoundingClientRect();
    if (clipsX) {
      left = Math.max(left, bounds.left);
      right = Math.min(right, bounds.right);
    }
    if (clipsY) {
      top = Math.max(top, bounds.top);
      bottom = Math.min(bottom, bounds.bottom);
    }
  }
  return right > left && bottom > top;
}

// display: contents 保留了正文或面板的语义，布局框由子元素提供。
function contentsInViewport(element: Element, document: Document, view: Window): boolean | undefined {
  let hasVisibleChild = false;
  for (const child of element.children) {
    const viewport = view.getComputedStyle(child).display === 'contents'
      ? contentsInViewport(child, document, view)
      : isVisibleTarget(child, document) ? inViewport(child, view) : undefined;
    if (viewport === true) return true;
    hasVisibleChild ||= viewport === false;
  }
  return hasVisibleChild ? false : undefined;
}

function ariaState(value: string | null): boolean | undefined {
  return value === 'true' ? true : value === 'false' ? false : undefined;
}

function inDescriptionList(element: Element): boolean {
  const parent = element.parentElement;
  return parent?.localName === 'dl' || (parent?.localName === 'div' && parent.parentElement?.localName === 'dl');
}

function* definitionsOf(term: Element): Iterable<Element> {
  // 一组可以有多个术语和多条解释，也可以整体包在 div 里。下一个术语组有自己的解释。
  let foundDefinition = false;
  for (let sibling = term.nextElementSibling; sibling; sibling = sibling.nextElementSibling) {
    if (sibling.localName === 'dt' && foundDefinition) return;
    if (sibling.localName === 'dd') {
      foundDefinition = true;
      yield sibling;
    }
  }
}

export function describesTerm(term: Element, content: Element): boolean {
  const definition = content.closest('dd, dl');
  return term.localName === 'dt' && inDescriptionList(term)
    && Array.from(definitionsOf(term)).some(item => item === definition);
}

function standaloneText(element: Element): boolean {
  // 一段正文可能把对象名加粗，或把切换入口放进同一句。保留整句与上下文。
  if (element.localName !== 'p' && (element.childElementCount || !element.matches('div, span') || element.closest('p'))) return false;
  for (let node = pageParent(element); node; node = pageParent(node)) {
    if (node.localName === 'label' && (node as HTMLLabelElement).control) return false;
    const role = semanticRole(node);
    if (role && !regionRoles.has(role) && !entryRoles.has(role)) return false;
  }
  return true;
}

function describe(element: Element, document: Document, includeText = false): Candidate | undefined {
  // 一些网站只画出 label，真正的单选框或开关是透明的。用 label 的位置和输入控件的状态。
  const associated = element.localName === 'label' ? (element as HTMLLabelElement).control : null;
  const control = associated?.matches('input[type="radio"], input[type="checkbox"]')
    && !associated.closest('[aria-hidden="true"]') && !isVisibleTarget(associated, document) ? associated : element;
  const scrollRange = verticalScrollRange(element);
  const descriptionRole = element.localName === 'dt' && inDescriptionList(element) ? 'term'
    : element.localName === 'dd' && !element.childElementCount && inDescriptionList(element) ? 'text' : undefined;
  // 只采集编辑能力。可编辑区的文字仍由 locator 当作输入内容跳过。
  const editor = (control.localName === 'textarea' || control.hasAttribute('contenteditable')
    && (control as HTMLElement).isContentEditable)
    && !control.matches('[readonly], [aria-readonly="true"]') && isEnabledTarget(control);
  const role = semanticRole(control) ?? (editor ? 'textbox' : undefined) ?? descriptionRole ?? (scrollRange ? 'region' : undefined)
    ?? (includeText && standaloneText(element) ? 'text' : undefined);
  const view = document.defaultView;
  if (!role || !view) return;
  const isRegion = regionRoles.has(role) || scrollRange > 0;
  const viewport = isRegion && view.getComputedStyle(element).display === 'contents'
    ? contentsInViewport(element, document, view)
    : isVisibleTarget(element, document, { asControlLabel: control !== element }) ? inViewport(element, view) : undefined;
  if (viewport === undefined) return;

  const regionHeading = isRegion ? element.querySelector(':scope > h1, :scope > h2, :scope > h3, :scope > legend') : null;
  // 行内操作可能仅在悬停时出现。它们各有自己的编号，不参与对象名称。
  const entryLabel = role === 'listitem' || control.localName === 'tr' ? listEntryLabel(control) : '';
  const tableCaption = element.localName === 'table' ? (element as HTMLTableElement).caption : null;
  const name = entryLabel || controlLabel(control, { useContents: !isRegion, excludeRowActions: objectRoles.has(role) })
    || (tableCaption ? controlLabel(tableCaption) : '')
    || (regionHeading && isVisibleTarget(regionHeading, document) ? controlLabel(regionHeading) : '')
    || tableHeaders(element)
    || (isRegion ? role : '');
  // 签名的对象名、标点和参数可能分别由内联标签组成。保留可直接搜索的标识符。
  const label = role === 'term' ? name.replace(/\s*([.(])\s*/g, '$1').replace(/\s+([,)])/g, '$1') : name;
  if ((role === 'text' || role === 'term') && !label) return;
  const popup = control.getAttribute('aria-haspopup');
  const checkboxPopup = role === 'button' && control.localName === 'input' && (control as HTMLInputElement).type === 'checkbox'
    && popup && popup !== 'false' ? (control as HTMLInputElement).checked : undefined;
  const expanded = ariaState(control.getAttribute('aria-expanded')) ?? checkboxPopup
    ?? (element.localName === 'summary' && element.parentElement?.localName === 'details'
      ? (element.parentElement as HTMLDetailsElement).open : undefined);
  const current = control.getAttribute('aria-current');
  const selected = ariaState(control.getAttribute('aria-selected'))
    ?? (current && current !== 'false' ? true : undefined)
    ?? (element.localName === 'option' ? (element as HTMLOptionElement).selected : undefined);
  const checked = ariaState(control.getAttribute('aria-checked'))
    ?? (control.localName === 'input' && (role === 'checkbox' || role === 'radio')
      ? (control as HTMLInputElement).checked : undefined);

  return {
    element, control, isRegion,
    details: {
      role, label, viewport,
      available: isEnabledTarget(element) && (control === element || isEnabledTarget(control)),
      ...(editor ? { editable: true } : {}),
      ...(expanded === undefined ? {} : { expanded }),
      ...(selected === undefined ? {} : { selected }),
      ...(checked === undefined ? {} : { checked }),
      ...(scrollRange ? {
        canScrollUp: element.scrollTop > 1,
        canScrollDown: element.scrollTop < scrollRange - 1,
      } : {}),
    },
  };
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

// 从真实点击路径找最近的控件。跨页保留名称，不保留地址、表单输入或旧编号。
export function describeClick(path: EventTarget[], document: Document, highlighted?: Evidence): RecentClick | undefined {
  function namedClick(role: string, name: string): RecentClick | undefined {
    const label = name.replace(/https?:\/\/\S+/gi, '[地址]')
      .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}\p{N}]+/gu, '[邮箱]').slice(0, 120);
    if (label) return { site: document.location.hostname, role, label };
  }
  for (const target of path) {
    if (!(target instanceof Element)) continue;
    const role = semanticRole(target);
    if (!role || !clickRoles.has(role) || !isVisibleTarget(target, document) || !isEnabledTarget(target)) continue;
    return namedClick(role, controlLabel(target));
  }
  if (highlighted?.role === 'text') return namedClick(highlighted.role, highlighted.label);
}

type EntranceContext = { entry: ScopedEntrance; panel: Evidence; witness: Evidence };
type RecalledEntrance = EntranceContext & { read: ReadResult; target: Evidence };

// 实例归属一轮。首读与补看使用同一组编号，失效的编号不能指向后来复用的节点。
export function createObservation(document: Document, focus?: Element, fontSizes?: ReturnType<typeof createFontSizeMeasurements>,
  recentChoice?: RecentChoice): {
  page(): Observation & { contextKey: string };
  read(query: ReadQuery): ReadResult;
  resolve(id: number): { element: Element; control: Element; evidence: Evidence } | undefined;
  namedControls(label: string, roles: ReadonlySet<string>): { element: Element; id: number }[];
  optionGroup(element: Element): Pick<HeadingSizeExperience, 'caption' | 'option'> | undefined;
  primaryHeading(): Evidence | undefined;
  recallOption(entries: HeadingSizeExperience[]): { choice?: ReadResult; contradicted: Set<HeadingSizeExperience> };
  namedSubject(goal: string): Evidence | undefined;
  subjectEntrance(target: Evidence, subject: Evidence): EntranceContext | undefined;
  entranceIdentity(target: Evidence, goal: string): string | undefined;
  recallEntrances(entries: ScopedEntrance[], goal: string): RecalledEntrance[];
  scopedLookup(target: Evidence, suggestion: LookupSuggestion): ScopedLookup | undefined;
  recallLookups(entries: ScopedLookup[]): { read: ReadResult; entry: ScopedLookup } | undefined;
} {
  const bindings = new Map<number, Binding>();
  const ids = new WeakMap<Element, number>();
  let nextId = 1;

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
      const candidate = describe(node, document);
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

  function evidence(candidate: Candidate, id: number, { region, object }: Context): Evidence {
    const fontSize = fontSizes?.evidence(candidate.element, candidate.details);
    return { id, ...candidate.details, ...(region === undefined ? {} : { region }),
      ...(object === undefined ? {} : { object }), ...(fontSize ? { fontSize } : {}) };
  }

  function remember(candidate: Candidate, { region, object } = contextFor(candidate.element)): Evidence {
    const { element, control, details: { role, label } } = candidate;
    const priorId = ids.get(element);
    const prior = priorId === undefined ? undefined : bindings.get(priorId);
    if (prior?.control === control && prior.role === role && prior.label === label && prior.region === region && prior.object === object) {
      return evidence(candidate, prior.id, { region, object });
    }
    if (prior) forget(prior.id, element);
    const id = nextId++;
    bindings.set(id, { id, element, control, role, label, region, object });
    ids.set(element, id);
    return evidence(candidate, id, { region, object });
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

  function resolve(id: number) {
    const previous = bindings.get(id);
    if (!previous) return;
    const { element } = previous;
    const candidate = describe(element, document, previous.role === 'text') ?? readHiddenChoice(element);
    const { region, object } = candidate ? contextFor(element) : {};
    if (!candidate || previous.control !== candidate.control || previous.role !== candidate.details.role || previous.label !== candidate.details.label
      || previous.region !== region || previous.object !== object) {
      forget(id, element);
      return;
    }
    return { element, control: candidate.control, evidence: evidence(candidate, id, { region, object }) };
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
      const target = describe(control, document) ?? (label ? describe(label, document) : undefined);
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
          .map(element => describe(element, document)).find(candidate => candidate?.details.role === 'heading');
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

  function namedControls(label: string, roles: ReadonlySet<string>, requireComplete = false) {
    if (!label) return [];
    const name = label.toLowerCase();
    const matches: { element: Element; id: number }[] = [];
    let scanned = 0;
    for (const element of descendants(document.body ?? document)) {
      if (scanned++ >= scanLimit) return requireComplete ? [] : matches;
      // 和观察器用同一套控件名称，保留滚动区域外已经渲染的可用控件。
      const candidate = describe(element, document);
      if (candidate?.details.available && roles.has(candidate.details.role)
        && candidate.details.label.toLowerCase() === name) matches.push({ element, id: remember(candidate).id });
    }
    return matches;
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
      const link = describe(element, document);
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
      const option = describe(child, document, true);
      if (!option?.details.viewport || !option.details.label || option.details.label.length > 60) return [];
      return option.details.role === 'text' || pointRoles.has(option.details.role) ? [option] : [];
    });
  }

  function optionCaption(element: Element): Candidate | undefined {
    const caption = describe(element, document, true);
    if (caption?.details.viewport && caption.details.label && caption.details.label.length <= 60
      && ['text', 'heading'].includes(caption.details.role)) return caption;
  }

  function firstDefinition(term: Element): Candidate | undefined {
    for (const definition of definitionsOf(term)) {
      const text = definition.querySelector('p') ?? definition;
      if (!describesTerm(term, text)) continue;
      const candidate = describe(text, document, true);
      if (candidate?.details.role === 'text') return candidate;
    }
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
      const candidate = describe(element, document, Boolean(keyword) || element.localName === 'p');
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
      const entry = entryRoles.has(role) ? candidate : owner && describe(owner, document);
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

  const focusCandidate = focus && describe(focus, document, true);
  const focusId = focusCandidate && remember(focusCandidate).id;

  const observation = {
    resolve,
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
          const panel = describe(element, document);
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
        if (matches.length !== 1 || !matches[0].target) continue;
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
    primaryHeading() {
      const headings = Array.from(document.querySelectorAll('h1')).filter(element => isVisibleTarget(element, document));
      if (headings.length !== 1) return;
      const heading = describe(headings[0], document);
      if (heading?.details.viewport && heading.details.role === 'heading' && heading.details.label) return remember(heading);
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
    namedControls,
    page() {
      const { heading, nodes, context, truncated } = collect(document.body ?? document, pageLimit, false, '', true);
      const focused = focusId === undefined ? undefined : resolve(focusId)?.evidence;
      // 把上一步高亮的控件放到首读前面。仍使用本轮编号，并保持原有观察上限。
      const first = new Map<number, Evidence>();
      if (focused?.viewport) first.set(focused.id, focused);
      if (recentChoice && !isVisibleTarget(recentChoice.element, document, { asControlLabel: recentChoice.element !== recentChoice.control })) {
        const hidden = readHiddenChoice(recentChoice.element);
        if (hidden) {
          const state = remember(hidden);
          first.set(state.id, state);
        }
      }
      // 带回已经补看的字号，免得用户每点击一次就需要等模型再请求一次测量。
      for (const element of fontSizes?.elements() ?? []) {
        const candidate = describe(element, document, true);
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
      const unavailable: ReadResult = { query, nodes: [], truncated: false, status: 'unavailable' };
      if (query.type === 'inspect') {
        const target = resolve(query.id);
        if (!target) return unavailable;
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
          const heading = describe(previous, document);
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
      const regionId = query.type === 'region' ? query.id : query.region;
      const region = regionId === undefined ? undefined : resolve(regionId);
      const keyword = query.type === 'search' ? compact(query.query, 120).toLowerCase() : '';
      if (region && keyword && region.evidence.expanded === false) {
        const nodes = foldedMatches(keyword, region.control);
        if (nodes.length) return { query, nodes, status: 'ok', truncated: false, expandFirst: nodes.map(node => node.id) };
      }
      if (regionId !== undefined && (!region
        || (!regionRoles.has(region.evidence.role) && !verticalScrollRange(region.element)))) return unavailable;

      if (query.type === 'search' && !keyword) return { query, nodes: [], truncated: false, status: 'empty' };
      const { nodes, truncated } = collect(region?.element ?? document.body ?? document, readLimit,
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
          const openers = foldedMatches(keyword, region?.element);
          if (openers.length) return { query, nodes: [...nodes, ...openers], truncated, status: 'ok',
            expandFirst: openers.map(node => node.id) };
        }
      }
      return { query, nodes, truncated, status: nodes.length ? 'ok' : 'empty' };
    },
  } satisfies ReturnType<typeof createObservation>;
  return observation;
}
