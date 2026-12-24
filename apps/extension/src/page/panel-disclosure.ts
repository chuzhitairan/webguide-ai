/**
 * 触发控件与展开面板之间的关联解析工具（基于 `aria-controls`、`aria-expanded` 与站点语义）。
 * 帮助判断点击按钮后对应的抽屉/菜单面板是否真正展开，用于状态核验与自动补看。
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
