import { clamp } from './dock-layout.js';

export type DockSurface = { element: HTMLElement; shape: 'ball' | 'card' | 'status' };

export const dockMotion = '(prefers-reduced-motion: no-preference)';

export function createDockMotion(plate: HTMLElement) {
  let morph: Animation | undefined;
  let reveal: Animation | undefined;
  const motion = matchMedia(dockMotion);
  function clear() {
    morph?.cancel();
    reveal?.cancel();
    morph = undefined;
    reveal = undefined;
    plate.hidden = true;
  }
  motion.addEventListener('change', clear);

  return {
    clear,
    between(from: DockSurface, start: DOMRect, to: DockSurface) {
      clear();
      const end = to.element.getBoundingClientRect();
      if (!motion.matches || !start.width || !end.width) return;
      const left = Math.min(start.left, end.left);
      const top = Math.min(start.top, end.top);
      const right = Math.max(start.right, end.right);
      const bottom = Math.max(start.bottom, end.bottom);
      Object.assign(plate.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
      const clip = (rect: DOMRect, radii: string) =>
        `inset(${rect.top - top}px ${right - rect.right}px ${bottom - rect.bottom}px ${rect.left - left}px round ${radii})`;
      const expansion = from.shape === 'ball' || (from.shape === 'status' && to.shape === 'card');
      // 宽高在中段以不同速度变化，圆形会先拉成水滴般的弧面，再铺成卡片。
      const mix = (a: number, b: number, fraction: number) => a + (b - a) * fraction;
      const middle = new DOMRect(mix(start.left, end.left, .45), mix(start.top, end.top, .45),
        mix(start.width, end.width, expansion ? .55 : .36), mix(start.height, end.height, expansion ? .33 : .62));
      const curved = new DOMRect(clamp(middle.left, left, right - middle.width),
        clamp(middle.top, top, bottom - middle.height), middle.width, middle.height);
      const duration = expansion ? 320 : 280;
      const radius = (shape: DockSurface['shape']) => shape === 'ball' ? '22px' : '14px';
      const tone = (shape: DockSurface['shape']) => shape === 'card' ? '#f3f6f3' : '#1a493c';
      const smallerBounds = expansion ? start : end;
      const towardRight = smallerBounds.left + smallerBounds.width / 2 < (right + left) / 2;
      const flowingCorners = towardRight ? '25px 46px 46px 25px' : '46px 25px 25px 46px';
      const restingClip = clip(end, radius(to.shape));
      plate.hidden = false;
      const animation = plate.animate([
        { clipPath: clip(start, radius(from.shape)), backgroundColor: tone(from.shape) },
        { clipPath: clip(curved, flowingCorners), backgroundColor: '#619a81', offset: .42 },
        { clipPath: restingClip, backgroundColor: tone(to.shape), opacity: .9, offset: .82 },
        { clipPath: restingClip, backgroundColor: tone(to.shape), opacity: 0 },
      ], { duration, easing: 'cubic-bezier(.24,.72,.24,1)', fill: 'both' });
      // 轮廓快到位时再显出内容，避免两层边缘同时出现。留一点透明度可保留 iframe 的点击区域。
      reveal = to.element.animate([{ opacity: .02 }, { opacity: .02, offset: .38 }, { opacity: 1, offset: .87 }, { opacity: 1 }], { duration });
      morph = animation;
      animation.onfinish = () => { if (morph === animation) clear(); };
    },
  };
}
