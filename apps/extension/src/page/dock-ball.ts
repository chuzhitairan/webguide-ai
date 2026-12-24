/**
 * 【它是干什么的】
 * 品牌悬浮球的共享 CSS（层叠样式表，控制界面外观的样式代码）片段，用于统一主浮窗折叠球与引导状态球的视觉样式。
 * 【谁会用到它】
 * `compact-guide.ts` 和 `entrypoints/dock-page.ts`——它们会把这段样式注入各自的 Shadow DOM（影子 DOM，隔离网页样式的封装容器）中。
 * 【核心做的事】
 * - 复用主题颜色变量（`theme.css`）与 `ballSize`，定义圆形渐变底座、悬停光晕、拖拽光标和键盘聚焦外框。
 * - 绘制品牌双圆角方块徽标，按状态属性切换待确认/暂停/完成配色，并在系统允许动态效果时提供按压与拖拽缩放反馈。
 */
import { ballSize } from './dock-layout.js';
import theme from '../ui/theme.css?raw';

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
