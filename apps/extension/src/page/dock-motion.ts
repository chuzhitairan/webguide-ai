/**
 * 悬浮球与浮窗卡片之间平滑变形过渡动画控制器。
 * 遵循系统无障碍设置（`prefers-reduced-motion`），在关闭动态效果的设备上自动跳过动画直接切换。
 */
import { clamp } from './dock-layout.js';

export type DockSurface = { element: HTMLElement; shape: 'ball' | 'card' | 'status' };
export const dockMotion = '(prefers-reduced-motion: no-preference)';

export function createDockMotion() {
  let effect: Animation | undefined;
  const motion = matchMedia(dockMotion);
  function clear() {
    effect?.cancel();
    effect = undefined;
  }
  motion.addEventListener('change', clear);

  return {
    clear,
    enter(element: HTMLElement) {
      clear();
      if (!motion.matches) return;
      // 初次展开只淡入，让跨 iframe 的点击位置从第一帧起就固定。
      effect = element.animate([{ opacity: .05 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
    },
    between(from: DockSurface, start: DOMRect, to: DockSurface) {
      clear();
      const end = to.element.getBoundingClientRect();
      if (!motion.matches || !start.width || !end.width) return;

      // 只给当前实际显示的控件做动画。旧窗口立即隐藏，不需要另画一层轮廓。
      if (from.shape === 'ball' && to.shape === 'card') {
        const width = Math.min(start.width, end.width);
        const height = Math.min(start.height, end.height);
        const x = clamp(start.left - end.left, 0, end.width - width);
        const y = clamp(start.top - end.top, 0, end.height - height);
        const dx = start.left - end.left - x;
        const dy = start.top - end.top - y;
        const clip = (scale: number, radius: number) =>
          `inset(${y * scale}px ${(end.width - x - width) * scale}px ${(end.height - y - height) * scale}px ${x * scale}px round ${radius}px)`;
        effect = to.element.animate([
          { clipPath: clip(1, 22), transform: `translate(${dx}px, ${dy}px)`, opacity: .25 },
          { clipPath: clip(.42, 30), transform: `translate(${dx * .3}px, ${dy * .3}px)`, opacity: .82, offset: .48 },
          { clipPath: clip(0, 14), transform: 'none', opacity: 1 },
        ], { duration: 240, easing: 'cubic-bezier(.22,.75,.25,1)' });
      } else if (to.shape === 'ball') {
        const x = clamp(start.left + start.width / 2 - end.left - end.width / 2, -32, 32);
        const y = clamp(start.top + start.height / 2 - end.top - end.height / 2, -20, 20);
        effect = to.element.animate([
          { transform: `translate(${x}px, ${y}px) scale(.70,.93)`, opacity: .7 },
          { transform: 'translate(0, 0) scale(1.06)', opacity: 1, offset: .72 },
          { transform: 'none', opacity: 1 },
        ], { duration: 185, easing: 'cubic-bezier(.18,.74,.32,1)' });
      } else {
        effect = to.element.animate([{ opacity: .65 }, { opacity: 1 }], { duration: 140, easing: 'ease-out' });
      }
    },
  };
}
