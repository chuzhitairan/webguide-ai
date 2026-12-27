/**
 * 悬浮球共享 CSS（层叠样式表）样式模板，供主浮窗折叠球与引导态悬浮球复用以保持视觉一致。
 *
 * 调用方：compact-guide.ts、entrypoints/dock-page.ts
 * 核心能力：导出注入 Shadow DOM（样式隔离容器）的 dockBallStyle，组合 theme.css 变量与 ballSize 定义球体外观、品牌双块徽标、状态配色及悬停拖拽反馈，并遵循系统减少动效偏好。
 */
import { ballSize } from './dock-layout.js';
import theme from '@webguide/shared/theme.css?raw';

export const dockBallStyle = `
  ${theme}
  .ball { display: grid; place-items: center; position: relative; width: ${ballSize}px; height: ${ballSize}px;
    box-sizing: border-box; padding: 0; border-radius: 50%; color: var(--wg-mark-front);
    background: radial-gradient(ellipse at 35% 15%, #4777f3, var(--wg-brand) 60%, var(--wg-blue-deep));
    border: 1px solid var(--wg-mark-back); box-shadow: 0 5px 16px #153aab55, inset 0 1px 1px #ffffff4d;
    cursor: grab; touch-action: none; user-select: none; -webkit-tap-highlight-color: transparent; }
  .ball:hover { box-shadow: 0 5px 16px #153aab55, 0 0 0 4px #376bff33, inset 0 1px 1px #ffffff4d; }
  .ball.dragging { cursor: grabbing; }
  .ball:focus-visible { outline: 2px solid var(--wg-focus); outline-offset: 3px; }
  /* 球形底座与浮窗共享同一对圆角方块。暂停时用状态标志替换方块。 */
  .ball[data-brand]:not([data-task-paused])::before, .ball[data-brand]:not([data-task-paused])::after {
    content: ''; position: absolute; width: 13px; height: 13px; border-radius: 4px; }
  .ball[data-brand]:not([data-task-paused])::before { left: 10px; bottom: 10px; background: var(--wg-mark-back); }
  .ball[data-brand]:not([data-task-paused])::after { right: 10px; top: 10px; background: var(--wg-mark-front); }
  .ball:is([data-task-paused], [data-kind="asking"], [data-kind="confirm"], [data-kind="paused"]) { color: var(--wg-attention-mark); }
  .ball[data-kind="complete"] { color: var(--wg-success-mark); }
  @media (prefers-reduced-motion: no-preference) {
    .ball { transition: box-shadow 140ms, scale 150ms cubic-bezier(.2,.8,.2,1); }
    .ball:active { scale: .92; }
    .ball.dragging { scale: 1.06; }
  }
`;
