/**
 * 网页标题与正文计算像素字号测量器，用于字体缩放类任务的确定性前后对比核验。
 *
 * 调用方：entrypoints/guide-page.ts、snapshot.ts
 * 核心能力：导出 createFontSizeMeasurements（watch/evidence/pixels/beforeClick/clear），跨轮次绑定最多 3 个 DOM（文档对象模型）文字节点记录点击前后字号；当视口尺寸或 devicePixelRatio（设备像素比）变化时自动作废旧基线以防误判。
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
