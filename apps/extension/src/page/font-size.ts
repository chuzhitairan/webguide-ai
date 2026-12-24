/**
 * 【它是干什么的】
 * 网页文字计算字号测量器：专门记录标题或正文在点击前后的真实像素字号（`px`），用于“调大/调小字体”类任务的确定性效果核验。
 * 【谁会用到它】
 * `entrypoints/guide-page.ts`（创建实例并在点击前记录基线）与 `snapshot.ts`（按需关注节点并在首读快照中带回最新字号）。
 * 【核心做的事】
 * - 绑定节点持续测字号（`watch`、`evidence`、`pixels`）：最多追踪 3 个标题或正文 DOM（文档对象模型，网页节点）元素，跨轮次保持绑定并读取实际渲染字号。
 * - 点击前后基线比对（`beforeClick`）：在点击传给网页前先拍下字号基线；若窗口大小或屏幕缩放比（`devicePixelRatio`）改变则作废旧基线以防误判。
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
