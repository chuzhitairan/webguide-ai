export const dockPositionKey = 'webguide-dock-position';
export const guideLayoutChanged = 'webguide-guide-layout';
export const dockGutter = 12;
export const ballSize = 42;

export type DockPosition = { side: 'left' | 'right'; ratio: number };
export const defaultDockPosition: DockPosition = { side: 'right', ratio: 1 };

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max));
}

export function readDockPosition(value: unknown): DockPosition {
  const position = value as Partial<DockPosition> | undefined;
  if ((position?.side === 'left' || position?.side === 'right') && typeof position.ratio === 'number'
    && Number.isFinite(position.ratio)) return { side: position.side, ratio: clamp(position.ratio, 0, 1) };
  return defaultDockPosition;
}

export function ballTravel() {
  return Math.max(0, document.documentElement.clientHeight - ballSize - 2 * dockGutter);
}

export function placeDock(host: HTMLElement) {
  const { width, height } = host.getBoundingClientRect();
  const { clientWidth, clientHeight } = document.documentElement;
  const position = readDockPosition({ side: host.dataset.edge, ratio: Number(host.dataset.ratio) });
  const minTop = dockGutter;
  const maxTop = Math.max(minTop, clientHeight - height - dockGutter);
  const preferredTop = clamp(dockGutter + position.ratio * ballTravel() + (ballSize - height) / 2, minTop, maxTop);
  const obstacles = document.documentElement.classList.contains('webguide-guiding')
    ? [...document.querySelectorAll('.driver-active-element, .webguide-popover:not(.webguide-popover-obstructing)')]
      .map(element => element.getBoundingClientRect()).filter(rect => rect.width > 0 && rect.height > 0)
    : [];

  let best = { left: dockGutter, top: preferredTop, score: Infinity };
  for (const side of ['left', 'right'] as const) {
    const left = side === 'left' ? dockGutter : Math.max(dockGutter, clientWidth - width - dockGutter);
    const nearby = obstacles.filter(rect => rect.right + dockGutter > left && rect.left - dockGutter < left + width);
    const options = [preferredTop, ...nearby.flatMap(rect => [rect.top - height - dockGutter, rect.bottom + dockGutter])];
    // 先找不挡住控件或提示的落点，再从中选择最靠近用户原位置的。
    for (const option of options) {
      const top = clamp(option, minTop, maxTop);
      const conflicts = nearby.filter(rect => rect.top - dockGutter < top + height && rect.bottom + dockGutter > top).length;
      const score = conflicts * (clientHeight + 100) + Math.abs(top - preferredTop) + (side === position.side ? 0 : 80);
      if (score < best.score) best = { left, top, score };
    }
  }
  host.style.left = `${best.left}px`;
  host.style.top = `${best.top}px`;
}

export function setDockPosition(host: HTMLElement, position: DockPosition) {
  host.dataset.edge = position.side;
  host.dataset.ratio = String(position.ratio);
  placeDock(host);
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
