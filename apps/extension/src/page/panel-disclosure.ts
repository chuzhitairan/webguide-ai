/**
 * 控件与受控面板的关联及展开态解析器，为未标注标准展开属性的按钮补齐抽屉、菜单或弹窗归属。
 *
 * 调用方：snapshot.ts、site-state.ts
 * 核心能力：导出 linkedPanel 与 panelExpanded，优先依据 popovertarget（原生弹出层目标）或 aria-controls（受控元素编号）在文档或 Shadow DOM（组件隔离子树）内定位面板并提取名称，未命中时回退站点适配器，并结合 isVisibleTarget 判定真实展开态。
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
