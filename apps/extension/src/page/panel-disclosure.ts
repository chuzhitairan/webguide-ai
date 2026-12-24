/**
 * 【它是干什么的】
 * 控件与受控面板的关联解析器：找出按钮或链接对应的抽屉、菜单或弹窗面板，并判断该面板当前是否真实展开可见。
 * 【谁会用到它】
 * `snapshot.ts`（为未标 `aria-expanded` 展开属性的按钮补充关联面板与状态）以及 `site-state.ts`（复用 `PanelForControl` 类型）。
 * 【核心做的事】
 * - 查找受控面板（`linkedPanel`）：优先解析 `popovertarget`（原生弹出层目标属性）或 `aria-controls`（无障碍受控元素编号），
 *   在当前文档或 Shadow DOM（影子 DOM，组件内部独立子树）中定位面板并提取名称，未命中时回退到站点自定义规则。
 * - 判定展开状态（`panelExpanded`）：调用 `locator.ts` 的 `isVisibleTarget` 核实面板在页面中是否真正可见。
 */
import { controlLabel, isVisibleTarget } from './locator.js';

export type LinkedPanel = { element: Element; label: string };
export type PanelForControl = (control: Element) => LinkedPanel | undefined;

const panelSelector = 'section, aside, dialog, [popover], [role="region"], [role="dialog"], [role="menu"], [role="group"], [role="complementary"]';

export function linkedPanel(control: Element, sitePanel?: PanelForControl): LinkedPanel | undefined {
  const id = (control.getAttribute('popovertarget') ?? control.getAttribute('aria-controls'))?.trim();
  if (id && !/\s/u.test(id)) {
    const panel = (control.getRootNode() as Document | ShadowRoot).getElementById?.(id);
    if (panel?.matches(panelSelector) && panel !== control) {
      const heading = panel.querySelector(':scope > h1, :scope > h2, :scope > h3, :scope > header > h2');
      const label = controlLabel(panel, { useContents: false, includeHiddenLabel: true })
        || (heading ? controlLabel(heading, { includeHiddenLabel: true }) : '');
      if (label) return { element: panel, label };
    }
  }
  return sitePanel?.(control);
}

export function panelExpanded(panel: LinkedPanel, document: Document): boolean {
  return isVisibleTarget(panel.element, document);
}
