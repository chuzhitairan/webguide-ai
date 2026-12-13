import type { Evidence, RecentClick } from '../../../api/src/guide-protocol.js';
import { clipsOverflow, controlLabel, isEnabledTarget, isVisibleTarget, listEntryLabel, pageParent, verticalScrollRange } from './locator.js';

// 将单个 DOM 元素解释成引导所需的角色、名称和可操作状态。
// 本文件处理浏览器页面的实际结构，观察编号和取样范围由 snapshot.ts 管理。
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

export function describeElement(element: Element, document: Document, includeText = false): Candidate | undefined {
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
