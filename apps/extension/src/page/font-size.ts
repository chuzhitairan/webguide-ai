/**
 * 网页主标题字号测量工具（专用于「调大/调小字体」类任务的确定性效果核验）。
 * 在用户点击前后测量同一 DOM 文字节点的真实计算字号（px），确认字号确实按目标方向发生变化。
 */
import type { Evidence } from '@webguide/shared/guide-protocol';

type TextIdentity = Pick<Evidence, 'role' | 'label'>;
type Measurement = TextIdentity & { beforeActionPx?: number };

// 同一页面连接保留少量按需读取的文字节点。新一轮编号可以变，测量仍绑定原来的 DOM 节点。
export function createFontSizeMeasurements(view: Window) {
  const tracked = new Map<Element, Measurement>();
  let actionViewport: string | undefined;
  const viewport = () => `${view.innerWidth}/${view.innerHeight}/${view.devicePixelRatio}`;

  function pixels(element: Element): number | undefined {
    if (!element.isConnected) return;
    const size = view.getComputedStyle(element).fontSize;
    const value = Number(size.slice(0, -2));
    if (size.endsWith('px') && Number.isFinite(value) && value >= 0) return value;
  }

  function evidence(element: Element, { role, label }: TextIdentity): Evidence['fontSize'] {
    const entry = tracked.get(element);
    if (!entry) return;
    if (entry.role !== role || entry.label !== label || !element.isConnected) {
      tracked.delete(element);
      return;
    }
    const currentPx = pixels(element);
    if (currentPx === undefined) return;
    const beforeActionPx = actionViewport === viewport() ? entry.beforeActionPx : undefined;
    return { currentPx, ...(beforeActionPx === undefined ? {} : { beforeActionPx }) };
  }

  return {
    evidence,
    pixels,
    elements: () => tracked.keys(),
    watch(element: Element, identity: TextIdentity) {
      if (identity.role !== 'heading' && identity.role !== 'text') return;
      const existing = evidence(element, identity);
      if (existing) return existing;
      for (const node of tracked.keys()) if (!node.isConnected) tracked.delete(node);
      if (tracked.size >= 3) return;
      tracked.set(element, { role: identity.role, label: identity.label });
      return evidence(element, identity);
    },
    beforeClick(followed: boolean) {
      // 在点击事件传给网站之前取值。打开菜单、重选原值等操作不会产生字号差值。
      actionViewport = followed ? viewport() : undefined;
      for (const [element, entry] of tracked) entry.beforeActionPx = followed ? pixels(element) : undefined;
    },
    clear: () => tracked.clear(),
  };
}
