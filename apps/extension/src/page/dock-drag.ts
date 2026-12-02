import { ballSize, ballTravel, clamp, dockGutter } from './dock-layout.js';
import type { DockPosition } from './dock-layout.js';
import { dockMotion } from './dock-motion.js';

export function wireDockBall(host: HTMLElement, ball: HTMLButtonElement, actions: {
  anchor(): DockPosition;
  pin(position: DockPosition, save?: boolean): void;
  open(keyboard: boolean): void;
  cancelMorph(): void;
}) {
  let press: { id: number; x: number; y: number; bounds: DOMRect; moved: boolean } | undefined;
  let snap: Animation | undefined;
  const motion = matchMedia(dockMotion);

  function finish(save: boolean) {
    const active = press;
    press = undefined;
    if (!active) return;
    if (ball.hasPointerCapture(active.id)) ball.releasePointerCapture(active.id);
    ball.classList.remove('dragging');
    if (!active.moved) return;
    const before = host.getBoundingClientRect();
    const travel = ballTravel();
    const side = before.left + ballSize / 2 < document.documentElement.clientWidth / 2 ? 'left' : 'right';
    const ratio = travel ? clamp((before.top - dockGutter) / travel, 0, 1) : actions.anchor().ratio;
    actions.pin(save ? { side, ratio } : actions.anchor(), save);
    if (!motion.matches || ball.hidden) return;
    const after = host.getBoundingClientRect();
    // 先从松手的位置起步，紧接着减速贴边，避免直接跳到边缘。
    const x = before.left - after.left;
    const y = before.top - after.top;
    snap = host.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }],
      { duration: 230, easing: 'cubic-bezier(.18,.82,.25,1)' });
  }

  ball.addEventListener('pointerdown', event => {
    if (!event.isTrusted || !event.isPrimary || event.button !== 0) return;
    actions.cancelMorph();
    const bounds = host.getBoundingClientRect();
    snap?.cancel();
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, bounds, moved: false };
    ball.setPointerCapture(event.pointerId);
  });
  ball.addEventListener('pointermove', event => {
    if (press?.id !== event.pointerId) return;
    const dx = event.clientX - press.x;
    const dy = event.clientY - press.y;
    if (!press.moved && Math.hypot(dx, dy) < 6) return;
    press.moved = true;
    ball.classList.add('dragging');
    const right = document.documentElement.clientWidth - ballSize - dockGutter;
    host.style.left = `${clamp(press.bounds.left + dx, dockGutter, right)}px`;
    host.style.top = `${dockGutter + clamp(press.bounds.top + dy - dockGutter, 0, ballTravel())}px`;
  });
  ball.addEventListener('pointerup', event => {
    if (!event.isTrusted || press?.id !== event.pointerId) return;
    const tapped = !press.moved;
    finish(true);
    // 触屏拖动后浏览器可能省略合成 click，按下和松手已经足以认出轻点。
    if (tapped) actions.open(false);
  });
  ball.addEventListener('pointercancel', event => { if (press?.id === event.pointerId) finish(false); });
  ball.addEventListener('lostpointercapture', event => { if (press?.id === event.pointerId) finish(false); });
  ball.addEventListener('click', event => {
    // 键盘和辅助工具的激活只有 click，鼠标和触屏已在 pointerup 处理。
    if (event.isTrusted && event.detail === 0) actions.open(true);
  });
  ball.addEventListener('keydown', event => {
    if (!event.isTrusted) return;
    const current = actions.anchor();
    const step = 48 / Math.max(1, ballTravel());
    switch (event.key) {
      case 'Escape':
        if (!press) return;
        finish(false);
        break;
      case 'ArrowLeft': actions.pin({ ...current, side: 'left' }); break;
      case 'ArrowRight': actions.pin({ ...current, side: 'right' }); break;
      case 'ArrowUp': actions.pin({ ...current, ratio: clamp(current.ratio - step, 0, 1) }); break;
      case 'ArrowDown': actions.pin({ ...current, ratio: clamp(current.ratio + step, 0, 1) }); break;
      default: return;
    }
    event.preventDefault();
  });

  motion.addEventListener('change', () => snap?.cancel());
  return {
    get dragging() { return press?.moved === true; },
    reset() { finish(false); snap?.cancel(); },
  };
}
