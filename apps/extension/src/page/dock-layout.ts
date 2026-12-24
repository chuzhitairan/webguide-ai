/**
 * 浮窗与悬浮球的屏幕坐标计算、视口安全边界夹紧及响应式重排工具。
 * 负责窗口缩放时自动防出界、记住用户偏好的左右侧停靠比例，避免浮窗跑出屏幕外。
 */
export const dockPositionKey = 'webguide-dock-position';
export const guideLayoutChanged = 'webguide-guide-layout';
export const dockGutter = 12;
export const ballSize = 42;

export type DockPosition = { side: 'left' | 'right'; ratio: number; cardX?: number };
export const defaultDockPosition: DockPosition = { side: 'right', ratio: 1 };

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max));
}

export function readDockPosition(value: unknown): DockPosition {
  const position = value as Partial<DockPosition> | undefined;
  if ((position?.side !== 'left' && position?.side !== 'right') || typeof position.ratio !== 'number'
    || !Number.isFinite(position.ratio)) return defaultDockPosition;
  return { side: position.side, ratio: clamp(position.ratio, 0, 1),
    cardX: typeof position.cardX === 'number' && Number.isFinite(position.cardX) ? clamp(position.cardX, 0, 1) : undefined };
}

export function ballTravel() {
  return Math.max(0, document.documentElement.clientHeight - ballSize - 2 * dockGutter);
}

export function dockPositionFrom(bounds: DOMRect, floating: boolean): DockPosition {
  const { clientWidth } = document.documentElement;
  const centerX = bounds.left + bounds.width / 2;
  const centerY = bounds.top + bounds.height / 2;
  const travel = ballTravel();
  const horizontalTravel = clientWidth - bounds.width - 2 * dockGutter;
  return {
    side: centerX < clientWidth / 2 ? 'left' : 'right',
    ratio: travel ? clamp((centerY - dockGutter - ballSize / 2) / travel, 0, 1) : 1,
    cardX: floating && horizontalTravel > 0 ? clamp((bounds.left - dockGutter) / horizontalTravel, 0, 1) : undefined,
  };
}

export function placeDock(host: HTMLElement, position: DockPosition, floating = false) {
  const { width, height } = host.getBoundingClientRect();
  const { clientWidth, clientHeight } = document.documentElement;
  const right = Math.max(dockGutter, clientWidth - width - dockGutter);
  const edge = position.side === 'left' ? dockGutter : right;
  const preferredLeft = floating && position.cardX !== undefined ? dockGutter + position.cardX * (right - dockGutter) : edge;
  const minTop = dockGutter;
  const maxTop = Math.max(minTop, clientHeight - height - dockGutter);
  const preferredTop = clamp(dockGutter + position.ratio * ballTravel() + (ballSize - height) / 2, minTop, maxTop);
  const obstacles = document.documentElement.classList.contains('webguide-guiding')
    ? [...document.querySelectorAll('.driver-active-element, .webguide-popover:not(.webguide-popover-obstructing)')]
      .map(element => element.getBoundingClientRect()).filter(rect => rect.width > 0 && rect.height > 0)
    : [];

  let best = { left: dockGutter, top: preferredTop, score: Infinity };
  for (const left of new Set([preferredLeft, dockGutter, right])) {
    const nearby = obstacles.filter(rect => rect.right + dockGutter > left && rect.left - dockGutter < left + width);
    const options = [preferredTop, ...nearby.flatMap(rect => [rect.top - height - dockGutter, rect.bottom + dockGutter])];
    // 先找不挡住控件或提示的落点，再从中选择最靠近用户原位置的。
    for (const option of options) {
      const top = clamp(option, minTop, maxTop);
      const conflicts = nearby.filter(rect => rect.top - dockGutter < top + height && rect.bottom + dockGutter > top).length;
      const horizontalCost = floating && position.cardX !== undefined ? Math.abs(left - preferredLeft) : left === edge ? 0 : 80;
      const score = conflicts * (clientWidth + clientHeight + 100) + Math.abs(top - preferredTop) + horizontalCost;
      if (score < best.score) best = { left, top, score };
    }
  }
  host.style.left = `${best.left}px`;
  host.style.top = `${best.top}px`;
}

export function watchDockLayout(layout: () => void) {
  const listeners = new AbortController();
  let frame = 0;
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; layout(); });
  };
  const options = { signal: listeners.signal };
  window.addEventListener('resize', schedule, options);
  document.addEventListener(guideLayoutChanged, schedule, options);
  document.addEventListener('scroll', () => {
    if (document.documentElement.classList.contains('webguide-guiding')) schedule();
  }, { ...options, capture: true, passive: true });
  return () => { listeners.abort(); cancelAnimationFrame(frame); };
}
