/**
 * 【它是干什么的】
 * 网页高亮框与文字气泡渲染器：基于 Driver.js（轻量网页引导高亮库）在目标控件周围画蓝色高亮与操作提示，只做视觉指引、不代用户点击。
 * 【谁会用到它】
 * `entrypoints/guide-page.ts`（高亮当前步骤的目标元素、动态刷新提示文案或在结束/暂停时清除高亮）。
 * 【核心做的事】
 * - 高亮绘制与焦点保护（`createRenderer().show` / `clear`）：以纯文本渲染提示防注入，在重绘前后保留用户原输入框焦点并派发布局变化事件。
 * - 侧栏避让检测（`watchSidebarPlacement`）：用 `MutationObserver`（节点属性变化监听器）与 `ResizeObserver`（尺寸变化监听器）判断气泡是否压住侧栏。
 * - 零副作用隔离（`highlightWithoutChangingPageAria`）：临时屏蔽库改动元素 ARIA（无障碍属性）和滚动容器样式的行为，完整保留网页交互。
 */
import { driver } from 'driver.js';
import { guideLayoutChanged } from './dock-layout.js';

interface Renderer {
  show(element: Element, copy: { title: string; instruction: string }): void;
  clear(): void;
}

// Driver 负责画出高亮。点击和键盘操作都交给原网页。
export function createRenderer(): Renderer {
  let ownerDocument: Document | undefined;
  let activeElement: Element | undefined;
  let labels: { title: HTMLElement; description: HTMLElement } | undefined;
  let stopCheckingPlacement: (() => void) | undefined;
  const guide = driver({
    animate: false, allowScroll: true, allowClose: false, allowKeyboardControl: false,
    advanceOn: false, overlayClickBehavior: 'none', disableActiveInteraction: false,
    showButtons: [], showProgress: false, overlayOpacity: 0.12,
    stageRadius: 5, stagePadding: 4, popoverClass: 'webguide-popover',
  });
  return {
    show(element, copy) {
      if (activeElement === element && labels?.title.isConnected) {
        // 目标相同但模型换了措辞时，直接更新文字，保留正在显示的提示框。
        labels.title.textContent = copy.title;
        labels.description.textContent = copy.instruction;
        ownerDocument?.dispatchEvent(new Event(guideLayoutChanged));
        return;
      }
      ownerDocument = element.ownerDocument;
      activeElement = element;
      // 站内切页可能重写 body 的类名，遮罩样式通过根元素上的标记继续生效。
      ownerDocument.documentElement.classList.add('webguide-guiding');
      const focused = pageFocus(ownerDocument);
      const sidebar = element.closest('aside, [role="complementary"], [aria-label="Left sidebar"], [aria-label="Right sidebar"]');
      const bounds = sidebar?.getBoundingClientRect();
      const towardRight = bounds && bounds.left + bounds.right <= window.innerWidth;
      const target = element.getBoundingClientRect();
      // 让气泡越过栏的边缘，给同栏控件留出空间。
      const inset = bounds ? (towardRight ? bounds.right - target.right : target.left - bounds.left) : 0;
      guide.setConfig({ ...guide.getConfig(), popoverOffset: bounds ? Math.max(0, inset) + 10 : undefined });
      highlightWithoutChangingPageAria(element, () => guide.highlight({
        element,
        // 保留整页普通操作，用户可以按自己的路线继续。
        allowedElements: [element.ownerDocument.body],
        popover: {
          side: bounds ? (towardRight ? 'right' : 'left') : undefined,
          // 库接受 HTML；提示只作为纯文本写入。
          title: ' ', description: ' ',
          onPopoverRender(popover) {
            labels = popover;
            popover.title.textContent = copy.title;
            popover.description.textContent = copy.instruction;
            stopCheckingPlacement?.();
            stopCheckingPlacement = sidebar ? watchSidebarPlacement(popover.wrapper, sidebar) : undefined;
          },
        },
      }));
      // Driver 会临时把目标的滚动父容器改成 overflow:hidden，导致观察器误判控件换了区域。
      // WebGuide 已单独处理滚动和点击，此处恢复网页原有的滚动方式，再继续核对高亮。
      element.parentElement?.classList.remove('driver-active-element-parent-no-scroll');
      ownerDocument.dispatchEvent(new Event(guideLayoutChanged));
      focused?.focus({ preventScroll: true });
    },
    clear() {
      const focused = pageFocus(ownerDocument);
      stopCheckingPlacement?.();
      stopCheckingPlacement = undefined;
      guide.destroy();
      ownerDocument?.documentElement.classList.remove('webguide-guiding');
      ownerDocument?.dispatchEvent(new Event(guideLayoutChanged));
      focused?.focus({ preventScroll: true });
      ownerDocument = undefined;
      activeElement = undefined;
      labels = undefined;
    },
  };
}

function highlightWithoutChangingPageAria(element: Element, highlight: () => void) {
  // Driver 见到网页已有的 ARIA 属性就不会接管它们。
  // 缺省值 false 可防止气泡被误认成网页菜单已经展开。
  const hadAria = ['aria-haspopup', 'aria-expanded', 'aria-controls'].some(name => element.hasAttribute(name));
  if (!hadAria) element.setAttribute('aria-haspopup', 'false');
  try {
    highlight();
  } finally {
    if (!hadAria && element.getAttribute('aria-haspopup') === 'false') element.removeAttribute('aria-haspopup');
  }
}

function watchSidebarPlacement(popover: HTMLElement, sidebar: Element): () => void {
  const update = () => {
    if (!popover.isConnected) return;
    const card = popover.getBoundingClientRect();
    const panel = sidebar.getBoundingClientRect();
    const overlaps = card.left < panel.right && card.right > panel.left
      && card.top < panel.bottom && card.bottom > panel.top;
    if (popover.classList.contains('webguide-popover-obstructing') !== overlaps) {
      popover.classList.toggle('webguide-popover-obstructing', overlaps);
      popover.ownerDocument.dispatchEvent(new Event(guideLayoutChanged));
    }
  };
  // 窄窗口里 Driver 可能把气泡移回栏内。检查实际位置，文字仍可在扩展侧栏查看。
  const position = new MutationObserver(update);
  position.observe(popover, { attributes: true, attributeFilter: ['style'] });
  const size = new ResizeObserver(update);
  size.observe(popover);
  size.observe(sidebar);
  queueMicrotask(update);
  return () => {
    position.disconnect();
    size.disconnect();
  };
}

// 提示重画后，把焦点还给用户刚刚使用的网页控件。
function pageFocus(document?: Document): HTMLElement | undefined {
  const element = document?.activeElement;
  if (element?.matches('input, select, textarea, button, summary, a[href], [contenteditable="true"]')
    && !element.closest('.webguide-popover')) return element as HTMLElement;
}
