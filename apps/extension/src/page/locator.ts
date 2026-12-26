/**
 * 运行于网页 Content Script（网页注入脚本）的底层 DOM（文档对象模型）几何、可见性、滚入与安全取词工具库。
 *
 * 协作关系：snapshot.ts、page-semantics.ts、completion-proof.ts、panel-disclosure.ts、site-state.ts、entrypoints/guide-page.ts → 本模块 → 浏览器原生 DOM 接口
 * 核心职责：
 * 1. 跨组件层级溯源（pageParent / insidePageScope）：依次穿透插槽分发点、普通父节点与开放 Shadow DOM（组件隔离子树）宿主。
 * 2. 溢出裁剪与纵向滚入（clipsOverflow / fitsClientRange / verticalScrollRange / revealVertically）：容忍 1 像素取整误差，仅滚动最内层裁剪容器将目标居中。
 * 3. 可见性与可用性核验（isVisibleTarget / isEnabledTarget / isAvailableTarget）：逐层检查连接状态、尺寸、显隐样式、空裁剪、无障碍隐藏、禁用与惰性属性，并排除扩展浮层。
 * 4. 隐私安全取词（controlLabel / listEntryLabel）：借助 TreeWalker（节点树遍历器）按可访问名称与可见文本顺序起名，列表模式自动剥离行内操作与嵌套项。
 * 约束边界：严格屏蔽表单输入框、富文本区、下拉选项及脚本样式节点，防止隐私泄露；文本采集限 240 字符与 120 节点，滚入避开横向出界与固定定位元素。
 */

/**
 * 沿扁平渲染树向上找视觉父节点：依次穿透 `<slot>` 分发（`assignedSlot`）、普通 DOM 父节点
 * 以及开放 `ShadowRoot.host`，让裁剪检测、可见性检查与容器归属在 Web Components 中保持一致。
 */
export function pageParent(element: Element): Element | null {
  const root = element.getRootNode();
  return element.assignedSlot ?? element.parentElement ?? (root.nodeType === 11 ? (root as ShadowRoot).host ?? null : null);
}

export function insidePageScope(element: Element, scope: Element): boolean {
  for (let parent = pageParent(element); parent; parent = pageParent(parent)) {
    if (parent === scope) return true;
  }
  return false;
}

function overflowOnAxis(style: CSSStyleDeclaration, axis: 'x' | 'y'): string {
  const [x, y = x] = style.overflow.split(/\s+/);
  return axis === 'x' ? style.overflowX || x : style.overflowY || y;
}

export function clipsOverflow(style: CSSStyleDeclaration, axis: 'x' | 'y'): boolean {
  // 普通行内元素没有用于裁剪子元素的内容区。inline-block 则仍要检查。
  return !['inline', 'contents'].includes(style.display)
    && /^(auto|scroll|overlay|hidden|clip)$/.test(overflowOnAxis(style, axis));
}

export function fitsClientRange(start: number, end: number, clipStart: number, clipEnd: number): boolean {
  // DOMRect 保留小数，clientLeft 和 clientWidth 等指标已经取整。两次取整的边界误差最多约一像素。
  return start >= clipStart - 1 && end <= clipEnd + 1;
}

export function verticalScrollRange(element: Element): number {
  const distance = element.scrollHeight - element.clientHeight;
  const view = element.ownerDocument.defaultView;
  return view && distance > 1 && /^(auto|scroll|overlay)$/.test(overflowOnAxis(view.getComputedStyle(element), 'y'))
    ? distance : 0;
}

/**
 * 将纵向屏外元素居中滚入可见区域，遵循“只动最内层裁剪滚动容器”不变量：
 * 沿祖先链自内向外扫描，一旦遇到第一个在纵向上裁住目标的容器就锁定为滚动目标（若它本身不可滚则直接放弃，
 * 因为滚动外层容器无法解开内层裁剪）；同时避开横向出界、`position: fixed` 与文档根 `overflow: hidden/clip`。
 */
export function revealVertically(element: Element): boolean {
  const document = element.ownerDocument;
  const view = document.defaultView;
  if (!view) return false;
  const rect = element.getBoundingClientRect();
  if (rect.left < 0 || rect.right > view.innerWidth) return false;

  let top = 0;
  let bottom = view.innerHeight;
  let container: Element | undefined;
  let fixed = view.getComputedStyle(element).position === 'fixed';
  for (let parent = pageParent(element); parent && parent !== document.scrollingElement; parent = pageParent(parent)) {
    const style = view.getComputedStyle(parent);
    fixed ||= style.position === 'fixed';
    const box = parent.getBoundingClientRect();
    const clipLeft = box.left + parent.clientLeft;
    if (clipsOverflow(style, 'x') && !fitsClientRange(rect.left, rect.right, clipLeft, clipLeft + parent.clientWidth)) return false;
    if (!clipsOverflow(style, 'y')) continue;
    const clipTop = box.top + parent.clientTop;
    const clipBottom = clipTop + parent.clientHeight;
    if (!container && !fitsClientRange(rect.top, rect.bottom, clipTop, clipBottom)) {
      // 只移动最先裁住目标的容器。外层滚动无法解开内层的裁剪。
      if (!verticalScrollRange(parent)) return false;
      container = parent;
    }
    if (container) {
      top = Math.max(top, clipTop);
      bottom = Math.min(bottom, clipBottom);
    }
  }

  if ((rect.top >= top && rect.bottom <= bottom) || bottom - top < rect.height) return false;
  const scroller = container ?? document.scrollingElement;
  if (!scroller || (!container && (fixed || [scroller, document.body].some(node => node
    && /^(hidden|clip)$/.test(overflowOnAxis(view.getComputedStyle(node), 'y')))))) return false;
  const range = scroller.scrollHeight - scroller.clientHeight;
  if (range <= 1) return false;
  const position = scroller.scrollTop;
  const desired = position + (rect.top + rect.bottom - top - bottom) / 2;
  const next = Math.round(Math.min(Math.max(0, desired), range));
  const delta = next - position;
  if (!delta || rect.top - delta < top - 1 || rect.bottom - delta > bottom + 1) return false;
  scroller.scrollTo({ top: next, behavior: 'instant' });
  return true;
}

function hasEmptyClip(style: CSSStyleDeclaration): boolean {
  // 绝对定位的控件可能仍占有可测量的矩形，但整个绘制区域已被 clip 裁掉。
  if (style.position !== 'absolute' && style.position !== 'fixed') return false;
  const clip = /^rect\(([^)]+)\)$/.exec(style.clip)?.[1];
  if (!clip) return false;
  const [top, right, bottom, left] = clip.trim().split(/[\s,]+/).map(coordinate => Number.parseFloat(coordinate));
  return right <= left || bottom <= top;
}

// 节点移除或所在区域被隐藏后，原目标失效。开放 Shadow DOM 也要检查宿主。
export function isVisibleTarget(element: Element, root: Document, { asControlLabel = false } = {}): boolean {
  const view = root.defaultView;
  if (!element.isConnected || element.ownerDocument !== root || !view) return false;
  const box = element.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return false;
  const visibility = view.getComputedStyle(element).visibility;
  if (visibility === 'hidden' || visibility === 'collapse') return false;
  for (let node: Element | null = element; node; node = pageParent(node)) {
    const style = view.getComputedStyle(node);
    // 控件已经提供语义时，网站可以只把重复的图形标签从读屏树隐藏。
    const hiddenFromAccessibility = node.getAttribute('aria-hidden') === 'true' && !(asControlLabel && node === element);
    if (hiddenFromAccessibility || node.matches('[hidden], .webguide-popover, .driver-overlay')
      || style.display === 'none' || style.opacity === '0'
      || style.contentVisibility === 'hidden' || hasEmptyClip(style)) return false;
  }
  return true;
}

export function isEnabledTarget(element: Element): boolean {
  // :disabled 由浏览器判定，包含 fieldset 的规则和 legend 的例外。
  if (element.matches(':disabled')) return false;
  for (let node: Element | null = element; node; node = pageParent(node)) {
    if (node.matches('[aria-disabled="true"], [inert]')) return false;
  }
  return true;
}

export function isAvailableTarget(element: Element, root: Document): boolean {
  return isVisibleTarget(element, root) && isEnabledTarget(element);
}

// 隐私与噪声隔离边界：以下节点（表单输入、富文本编辑区、脚本/样式/模板）的内容永不进入控件文本，
// 防止用户填写的密码、邮箱、表单草稿或网页源码被采集进 Evidence 发往模型。
const privateContent = 'input, textarea, [contenteditable]:not([contenteditable="false"]), script, style, template';
const toggle = 'input[type="checkbox"], [role="checkbox"], [role="switch"]';
// 表格可能把开关和它的标签放在同一格，标签文字也属于行内操作。
const rowActions = `button, [role="button"], [role="tooltip"], ${toggle}, :is(td, th, [role="cell"], [role="gridcell"]):has(${toggle})`;
const nestedItems = 'li, tr, [role="listitem"], [role="row"]';

function compact(value?: string | null): string {
  return value?.replace(/\s+/g, ' ').trim().slice(0, 120) ?? '';
}

/**
 * 提取元素对外公开的可见文本，严格排除 `privateContent` 和 `<select>` 选项值。
 * 用于生成安全可控的 `Evidence.label`，既避免泄露用户输入，也按字符数（240）与节点数（120）设限防止大段正文拖慢观察。
 */
function publicText(element: Element, excludeRowActions = false, excludeNestedItems = false, includeHiddenLabel = false): string {
  const view = element.ownerDocument.defaultView;
  if (element.matches('select') || element.closest(privateContent) || !view) return '';
  const parts: string[] = [];
  let length = 0;
  let visited = 0;
  let previous: Node | null = null;
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === 1) {
        const child = node as Element;
        if (child.matches(`${privateContent}, select, [hidden], [aria-hidden="true"]`)
          || (excludeRowActions && child.matches(rowActions))
          || (excludeNestedItems && child.matches(nestedItems))) return NodeFilter.FILTER_REJECT;
        const style = view.getComputedStyle(child);
        if (!includeHiddenLabel && (style.display === 'none' || style.opacity === '0' || style.contentVisibility === 'hidden')) {
          return NodeFilter.FILTER_REJECT;
        }
      }
      const parent = node.nodeType === 3 && node.parentElement;
      if (!includeHiddenLabel && parent && parent !== element && /^(hidden|collapse)$/.test(view.getComputedStyle(parent).visibility)) {
        return NodeFilter.FILTER_SKIP;
      }
      return node.nodeType === 3 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  for (let node = walker.nextNode(); node && length < 240 && visited < 120; node = walker.nextNode()) {
    // 连续文本可以被模板注释隔开。保留原来的分隔，避免把「#」和「1」拼成「# 1」。
    let sibling = node.previousSibling;
    while (sibling?.nodeType === Node.COMMENT_NODE) sibling = sibling.previousSibling;
    const text = node.textContent?.slice(0, 240) ?? '';
    if (sibling !== previous) parts.push(' ');
    parts.push(text);
    previous = node;
    length += text.length;
    visited += 1;
  }
  return compact(parts.join(''));
}

export function listEntryLabel(element: Element): string {
  return publicText(element, true, true);
}

export function controlLabel(element: Element, { useContents = true, excludeRowActions = false, includeHiddenLabel = false } = {}): string {
  // 开放 Shadow DOM 内的标签引用在原树内解析；表单的当前值不会进入名称。
  const root = element.getRootNode() as Document | ShadowRoot;
  const referenced = element.getAttribute('aria-labelledby')?.trim().split(/\s+/).slice(0, 8)
    .map(id => root.getElementById?.(id)).map(label => label ? publicText(label, false, false, includeHiddenLabel) : '').join(' ');
  const labels = (element as HTMLInputElement).labels;
  const associated = labels ? [...labels].slice(0, 8).map(label => publicText(label, false, false, includeHiddenLabel)).join(' ') : '';
  return compact(referenced) || compact(element.getAttribute('aria-label'))
    || compact(associated) || (useContents && excludeRowActions ? publicText(element, true) : '')
    || (useContents ? publicText(element) : '')
    || compact(element.getAttribute('title'));
}
