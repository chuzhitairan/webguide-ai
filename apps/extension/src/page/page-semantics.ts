/**
 * 【它是干什么的】
 * 单节点语义翻译器：负责把单个网页元素翻译成引导协议能看懂的候选证据（角色、名称、可见性与交互状态），
 * 并在用户点击后生成不含隐私的最近点击摘要；整页遍历与编号则交给 `snapshot.ts` 统一管理。
 *
 * 【上下游关系】
 * - 上游：`snapshot.ts`（扫描页面与补看时逐节点调用 `describeElement` 等函数）与 `entrypoints/guide-page.ts`（点击时调用 `describeClick`）。
 * - 下游：调用 `locator.ts` 判断可见性、可用性、溢出裁剪与隐私安全取词，并遵循 `@webguide/shared/guide-protocol` 的数据结构。
 *
 * 【文件内部主要干哪几件事】
 * 1. 语义角色识别（`semanticRole`、`resolveElementRole`、`standaloneText`）：
 *    按“显式 ARIA（无障碍富互联网应用属性，用于向辅助工具说明控件用途）`role` → 网页原生标签（链接、输入框、表头等）
 *    → 可编辑区 → 定义列表 `<dt>/<dd>`（术语与解释标签）→ 纵向可滚动容器 → 独立正文段落”的顺序确定控件类型。
 * 2. 真实视口可见性判定（`inViewport`、`contentsInViewport`）：
 *    结合元素位置与每一层设置 `overflow`（CSS 层叠样式表的内容溢出裁剪属性）的祖先容器，判断元素是否真的露在视口（当前可见窗口）内，
 *    同时兼容 `display: contents`（本身不占盒子、由子元素呈现布局的样式属性）。
 * 3. 分级起名与表头签名（`resolveElementName`、`tableHeaders`）：
 *    按“列表行短标签 → 可访问名称 → 表格标题 `<caption>` → 区域主标题 → 表头列签名 → 区域角色兜底”的优先级提取清晰名称。
 * 4. 单节点完整画像（`describeElement`）：
 *    兼容“隐藏原生输入框 `<input>` + 可见关联标签 `<label>`”自定义开关，统一采集可用、可编辑、展开、选中、勾选及上下可滚动状态。
 * 5. 点击摘要隐私脱敏（`describeClick`）：
 *    从真实点击路径找到最近的可点击控件，将名称中的网址替换为 `[地址]`、邮箱替换为 `[邮箱]` 并限长 120 字符。
 *
 * 【关键防坑与边界】
 * - 隐私脱敏双保险：表单输入值已由 `locator.ts` 屏蔽，跨页点击摘要在此再做网址与邮箱脱敏，不附带完整网址路径或旧节点编号。
 * - 可见壳与真实控件分离：自定义单选/复选框用可见 `<label>` 做视口判定和高亮定位，用隐藏 `<input>` 读取真实勾选与禁用态，避免定位偏差。
 */
import type { Evidence, RecentClick } from '@webguide/shared/guide-protocol';
import { clipsOverflow, controlLabel, isEnabledTarget, isVisibleTarget, listEntryLabel, pageParent, verticalScrollRange } from './locator.js';

export const regionRoles = new Set([
  'alertdialog', 'application', 'article', 'banner', 'complementary', 'contentinfo', 'dialog', 'form', 'grid', 'group',
  'listbox', 'main', 'menu', 'menubar', 'navigation', 'region', 'search', 'table', 'tablist', 'tabpanel', 'toolbar', 'tree', 'treegrid',
]);

const observedRoles = new Set([
  ...regionRoles, 'alert', 'button', 'checkbox', 'combobox', 'gridcell', 'heading', 'link', 'listitem', 'menuitem',
  'menuitemcheckbox', 'menuitemradio', 'option', 'progressbar', 'radio', 'row', 'searchbox', 'slider',
  'spinbutton', 'status', 'switch', 'tab', 'textbox', 'treeitem',
]);

export const entryRoles = new Set(['listitem', 'row']);

export const objectRoles = new Set([...entryRoles, 'treeitem', 'option']);

const clickRoles = new Set(['link', 'button', 'option', 'menuitem', 'menuitemradio', 'radio', 'tab', 'treeitem', 'row']);

const nativeRoles: Record<string, string> = {
  article: 'article', aside: 'complementary', button: 'button', dialog: 'dialog', fieldset: 'group',
  footer: 'contentinfo', form: 'form', header: 'banner',
  h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading', main: 'main',
  nav: 'navigation', option: 'option', output: 'status', progress: 'progressbar', summary: 'button', textarea: 'textbox',
};
const nativeCheckedRoles = new Set(['checkbox', 'radio', 'switch', 'menuitemcheckbox', 'menuitemradio', 'option']);

const inputRoles: Record<string, string> = {
  button: 'button', checkbox: 'checkbox', image: 'button', number: 'spinbutton', radio: 'radio', range: 'slider',
  reset: 'button', search: 'searchbox', submit: 'button',
};

export interface Candidate {
  element: Element;
  control: Element;
  isRegion: boolean;
  details: Omit<Evidence, 'id' | 'region'>;
}

export function tableHeaders(element: Element): string {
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

export function semanticRole(element: Element): string | undefined {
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

export function* definitionsOf(term: Element): Iterable<Element> {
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

export function standaloneText(element: Element): boolean {
  // 一段正文可能把对象名加粗，或把切换入口放进同一句。保留整句与上下文。
  if (element.localName !== 'p' && (element.childElementCount || !element.matches('div, span') || element.closest('p'))) return false;
  for (let node = pageParent(element); node; node = pageParent(node)) {
    if (node.localName === 'label' && (node as HTMLLabelElement).control) return false;
    const role = semanticRole(node);
    if (role && !regionRoles.has(role) && !entryRoles.has(role)) return false;
  }
  return true;
}

function resolveElementRole(control: Element, element: Element, editor: boolean,
  descriptionRole: string | undefined, scrollRange: number, includeText: boolean): string | undefined {
  const explicit = semanticRole(control);
  if (explicit) return explicit;
  if (editor) return 'textbox';
  if (descriptionRole) return descriptionRole;
  if (scrollRange) return 'region';
  if (includeText && standaloneText(element)) return 'text';
}

/**
 * 按精确度从高到低提取元素对外展示的名称：
 * 1. 列表项/表格行专用短标签（自动剥离行内操作按钮和嵌套条目，避免把整行杂项拼进名字）；
 * 2. 标准可访问名称（`aria-labelledby` → `aria-label` → 关联 `<label>` → 可见文本 → `title`）；
 * 3. 表格 `<caption>`；4. 区域直接子标题（`h1`–`h3`/`legend`）；5. 表格表头签名；6. 区域角色名兜底。
 */
function resolveElementName(element: Element, control: Element, role: string, isRegion: boolean, document: Document): string {
  if (role === 'listitem' || control.localName === 'tr') {
    const entryLabel = listEntryLabel(control);
    if (entryLabel) return entryLabel;
  }
  const accessibleName = controlLabel(control, { useContents: !isRegion, excludeRowActions: objectRoles.has(role) });
  if (accessibleName) return accessibleName;
  const tableCaption = element.localName === 'table' ? (element as HTMLTableElement).caption : null;
  if (tableCaption) {
    const captionLabel = controlLabel(tableCaption);
    if (captionLabel) return captionLabel;
  }
  const regionHeading = isRegion ? element.querySelector(':scope > h1, :scope > h2, :scope > h3, :scope > legend') : null;
  if (regionHeading && isVisibleTarget(regionHeading, document)) {
    const headingLabel = controlLabel(regionHeading);
    if (headingLabel) return headingLabel;
  }
  const headerSignature = tableHeaders(element);
  if (headerSignature) return headerSignature;
  return isRegion ? role : '';
}

export function describeElement(element: Element, document: Document, includeText = false): Candidate | undefined {
  // 隐藏 <input> + 可见 <label> 置换模式：很多自定义开关/单选框会把原生 input 藏起来只画 label。
  // 这里保留 element 指向可见 <label>（供视口判定和高亮框绘制），把 control 换成隐藏 <input>（读取真实角色、禁用与 checked 状态）。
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
  const role = resolveElementRole(control, element, editor, descriptionRole, scrollRange, includeText);
  const view = document.defaultView;
  if (!role || !view) return;
  const isRegion = regionRoles.has(role) || scrollRange > 0;
  const viewport = isRegion && view.getComputedStyle(element).display === 'contents'
    ? contentsInViewport(element, document, view)
    : isVisibleTarget(element, document, { asControlLabel: control !== element }) ? inViewport(element, view) : undefined;
  if (viewport === undefined) return;

  const name = resolveElementName(element, control, role, isRegion, document);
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
  const input = control.localName === 'input' ? control as HTMLInputElement : undefined;
  // 角色说明控件的用途。原生复选框即使显示成开关，真实状态仍来自 checked 属性。
  const checked = nativeCheckedRoles.has(role) && (input?.type === 'checkbox' || input?.type === 'radio')
    ? input.checked : ariaState(control.getAttribute('aria-checked'));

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

/**
 * 从真实点击路径提取可跨页保留的最近点击摘要，并在这里做隐私脱敏：
 * 只取最近的可见可用控件，将网址替换为 `[地址]`、邮箱替换为 `[邮箱]` 并限制 120 字符，
 * 不带页面完整路径、表单输入内容或旧观察编号。
 */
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
