/**
 * 悬浮球与浮窗标题栏的统一拖拽交互控制器，处理单击与拖拽分流、指针拖移、吸边回弹及键盘微调。
 *
 * 调用方：compact-guide.ts、entrypoints/dock-page.ts
 * 核心能力：导出 wireDockDrag，仅响应 isTrusted（浏览器真实交互）的主指针与方向键事件，位移超 6 像素后进入拖拽并锁定指针捕获；松手后计算新停靠位并按系统动效偏好播放贴边动画，按 Escape 或中断时恢复原位。
 */
import { ballTravel, clamp, dockGutter, dockPositionFrom } from './dock-layout.js';
import type { DockPosition } from './dock-layout.js';
import { dockMotion } from './dock-motion.js';

export function wireDockDrag(host: HTMLElement, handle: HTMLButtonElement, actions: {
  anchor(): DockPosition;
  pin(position: DockPosition, save?: boolean): void;
  open?(keyboard: boolean): void;
  cancelMotion(): void;
  onDragStart?(): void;
}) {
  const floating = !actions.open;
  let press: { id: number; x: number; y: number; bounds: DOMRect; moved: boolean } | undefined;
  let snap: Animation | undefined;
  const motion = matchMedia(dockMotion);

  function move(bounds: DOMRect, x: number, y: number) {
    const { clientWidth, clientHeight } = document.documentElement;
    host.style.left = `${clamp(bounds.left + x, dockGutter, clientWidth - bounds.width - dockGutter)}px`;
    host.style.top = `${clamp(bounds.top + y, dockGutter, clientHeight - bounds.height - dockGutter)}px`;
  }

  function finish(save: boolean) {
    const active = press;
    press = undefined;
    if (!active) return;
    if (handle.hasPointerCapture(active.id)) handle.releasePointerCapture(active.id);
    handle.classList.remove('dragging');
    if (!active.moved) return;
    const before = host.getBoundingClientRect();
    actions.pin(save ? dockPositionFrom(before, floating) : actions.anchor(), save);
    if (!motion.matches || handle.hidden) return;
    const after = host.getBoundingClientRect();
    // 先从松手的位置起步，紧接着减速贴边，避免直接跳到边缘。
    const x = before.left - after.left;
    const y = before.top - after.top;
    if (Math.hypot(x, y) < 1) return;
    snap = host.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }],
      { duration: 230, easing: 'cubic-bezier(.18,.82,.25,1)' });
  }

  handle.addEventListener('pointerdown', event => {
    if (!event.isTrusted || !event.isPrimary || event.button !== 0) return;
    actions.cancelMotion();
    const bounds = host.getBoundingClientRect();
    snap?.cancel();
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, bounds, moved: false };
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener('pointermove', event => {
    if (press?.id !== event.pointerId) return;
    const dx = event.clientX - press.x;
    const dy = event.clientY - press.y;
    if (!press.moved && Math.hypot(dx, dy) < 6) return;
    if (!press.moved) actions.onDragStart?.();
    press.moved = true;
    handle.classList.add('dragging');
    move(press.bounds, dx, dy);
  });
  handle.addEventListener('pointerup', event => {
    if (!event.isTrusted || press?.id !== event.pointerId) return;
    const tapped = !press.moved;
    finish(true);
    // 触屏拖动后浏览器可能省略合成 click，按下和松手已经足以认出轻点。
    if (tapped) actions.open?.(false);
  });
  handle.addEventListener('pointercancel', event => { if (press?.id === event.pointerId) finish(false); });
  handle.addEventListener('lostpointercapture', event => { if (press?.id === event.pointerId) finish(false); });
  handle.addEventListener('click', event => {
    // 键盘和辅助工具的激活只有 click，鼠标和触屏已在 pointerup 处理。
    if (event.isTrusted && event.detail === 0) actions.open?.(true);
  });
  handle.addEventListener('keydown', event => {
    if (!event.isTrusted) return;
    const delta = { ArrowLeft: [-48, 0], ArrowRight: [48, 0], ArrowUp: [0, -48], ArrowDown: [0, 48] }
      [event.key as 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'];
    if (event.key === 'Escape' && press) finish(false);
    else if (!delta) return;
    else if (floating) {
      actions.cancelMotion();
      move(host.getBoundingClientRect(), delta[0], delta[1]);
      actions.pin(dockPositionFrom(host.getBoundingClientRect(), true));
    } else {
      const { side, ratio } = actions.anchor();
      actions.pin({ side: delta[0] < 0 ? 'left' : delta[0] > 0 ? 'right' : side,
        ratio: clamp(ratio + delta[1] / Math.max(1, ballTravel()), 0, 1) });
    }
    event.preventDefault();
  });

  motion.addEventListener('change', () => snap?.cancel());
  return {
    get dragging() { return press?.moved === true; },
    reset() { finish(false); snap?.cancel(); },
  };
}
