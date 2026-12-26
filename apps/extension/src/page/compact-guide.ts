/**
 * 运行于网页 Content Script（网页注入脚本）的引导态极简悬浮球与快捷操作菜单，在主浮窗收起后常驻页边反馈进度。
 *
 * 协作关系：entrypoints/guide-page.ts → 本模块 → dock-ball.ts、dock-drag.ts、dock-layout.ts、wxt/browser
 * 核心职责：
 * 1. 样式隔离挂载（createCompactGuide）：创建自定义标签并挂载开放 Shadow DOM（样式隔离容器）置于顶层，内置无障碍状态播报、悬浮球与控制卡。
 * 2. 状态驱动渲染（show）：根据 CompactState 的 7 种阶段切换图标、加载动效与操作按钮，收到空状态时撤销监听并卸载节点。
 * 3. 防遮挡布局与菜单展开（layout / placeControls / setOpen）：调用 placeDock 避让高亮框，按左右余量自适应展开方向，支持点击外部或按 Escape 收起。
 * 4. 拖拽与停靠持久化（wireDockDrag）：支持指针拖移与方向键微调，松手吸边并将停靠坐标写入扩展本地存储。
 * 约束边界：所有按钮交互均校验 event.isTrusted（浏览器真实交互标记）以防宿主伪造；暂停撤除高亮时保持原位防误触，关闭菜单时以 AbortController（事件统一中止控制器）释放监听。
 */
import { browser } from 'wxt/browser';
import { compactGuideTag } from '../guide/page-messages.js';
import type { CompactState } from '../guide/control-messages.js';
import { dockBallStyle } from './dock-ball.js';
import { wireDockDrag } from './dock-drag.js';
import { clamp, defaultDockPosition, dockGutter, dockPositionKey, placeDock, readDockPosition, watchDockLayout } from './dock-layout.js';

const appearances: Record<CompactState['kind'], { label: string; icon: string }> = {
  reading: { label: '正在判断', icon: '' },
  guiding: { label: '等你操作', icon: '' },
  waiting: { label: '等待中', icon: '···' },
  asking: { label: '待补充', icon: '?' },
  confirm: { label: '待确认', icon: '!' },
  paused: { label: '已暂停', icon: 'Ⅱ' },
  complete: { label: '已完成', icon: '✓' },
};

export function createCompactGuide(document: Document, actions: { expand(): void; close(): void; pause(): void; resume(): void; stop(): void }) {
  const host = document.createElement(compactGuideTag);
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; display: block; position: fixed; z-index: 2147483647; }
    ${dockBallStyle}
    .ball { font: 700 21px/1 system-ui, sans-serif; }
    .ball[data-kind="reading"] .icon { width: 15px; height: 15px; box-sizing: border-box;
      border: 2px solid #edf4ff53; border-top-color: var(--wg-mark-front); border-radius: 50%; }
    @media (prefers-reduced-motion: no-preference) {
      .ball[data-kind="reading"] .icon { animation: spin .95s linear infinite; }
      @keyframes spin { to { transform: rotate(360deg); } }
    }
    .sr-only { position: absolute; overflow: hidden; width: 1px; height: 1px; clip-path: inset(50%); }
    .controls { position: absolute; box-sizing: border-box; display: grid; gap: 6px; padding: 10px;
      border: 1px solid var(--wg-line); border-radius: 12px; color: var(--wg-ink); background: var(--wg-paper);
      box-shadow: 0 8px 26px var(--wg-shadow); font: 500 13px/1.4 system-ui, sans-serif; }
    .controls[data-inward="right"] { left: calc(100% + 8px); }
    .controls[data-inward="left"] { right: calc(100% + 8px); }
    strong, p { margin: 0; }
    p { color: var(--wg-muted); overflow: auto; overflow-wrap: anywhere; max-height: 4.2em; }
    .actions { display: flex; flex-wrap: wrap; gap: 4px; }
    .actions button { padding: 4px 7px; border: 1px solid var(--wg-control-line); border-radius: 6px; background: var(--wg-surface);
      color: inherit; font: 600 12px/1.4 system-ui, sans-serif; cursor: pointer; }
    .actions button:hover { background: var(--wg-blue-pale); }
    .controls button:focus-visible { outline: 2px solid var(--wg-focus); outline-offset: 1px; }
    .controls-footer { border-top: 1px solid var(--wg-line); padding-top: 4px; }
    .close { padding: 5px 7px; min-height: 28px; border: 0; border-radius: 5px;
      background: transparent; color: var(--wg-danger); font: 600 12px/1.4 system-ui, sans-serif; cursor: pointer; }
    .close:hover { background: var(--wg-danger-bg); }
    .actions .toggle { background: var(--wg-blue); color: #fff; border-color: var(--wg-blue); }
    .actions .toggle:hover { background: var(--wg-blue-deep); }
    [hidden] { display: none !important; }
  `;
  const group = document.createElement('div');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'WebGuide AI 引导状态');
  const status = document.createElement('span');
  status.className = 'sr-only';
  status.id = 'guide-status';
  status.setAttribute('role', 'status');
  const ball = document.createElement('button');
  ball.type = 'button';
  ball.className = 'ball';
  ball.setAttribute('aria-label', '引导操作');
  ball.setAttribute('aria-describedby', status.id);
  ball.setAttribute('aria-expanded', 'false');
  ball.setAttribute('aria-controls', 'guide-controls');
  const icon = document.createElement('span');
  icon.className = 'icon';
  icon.setAttribute('aria-hidden', 'true');
  ball.append(icon);
  const controls = document.createElement('div');
  controls.id = 'guide-controls';
  controls.className = 'controls';
  controls.hidden = true;
  const label = document.createElement('strong');
  const footer = document.createElement('div');
  footer.className = 'controls-footer';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'close';
  close.addEventListener('click', event => { if (event.isTrusted) actions.close(); });
  footer.append(close);
  const text = document.createElement('p');
  const row = document.createElement('div');
  row.className = 'actions';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'toggle';
  const expand = document.createElement('button');
  expand.type = 'button';
  const stop = document.createElement('button');
  stop.type = 'button';
  stop.textContent = '停止';
  toggle.addEventListener('click', event => {
    if (!event.isTrusted || !last?.active) return;
    if (last.pausedByUser) actions.resume();
    else if (last.kind !== 'paused') actions.pause();
  });
  expand.addEventListener('click', event => { if (event.isTrusted) actions.expand(); });
  stop.addEventListener('click', event => { if (event.isTrusted) actions.stop(); });
  row.append(toggle, expand, stop);
  controls.append(label, text, row, footer);
  group.append(status, ball, controls);
  root.append(style, group);

  let last: CompactState | undefined;
  let stopLayout: (() => void) | undefined;
  let outside: AbortController | undefined;
  let position = defaultDockPosition;
  let moved = false;
  void browser.storage.local.get(dockPositionKey).then(values => {
    if (moved) return;
    position = readDockPosition(values[dockPositionKey]);
    layout();
  }).catch(() => {});

  function placeControls() {
    if (controls.hidden) return;
    const { clientWidth, clientHeight } = document.documentElement;
    const bounds = ball.getBoundingClientRect();
    const spaceRight = clientWidth - bounds.right;
    controls.dataset.inward = spaceRight >= bounds.left ? 'right' : 'left';
    controls.style.width = `${Math.min(220, Math.max(0, Math.max(spaceRight, bounds.left) - dockGutter - 8))}px`;
    const height = controls.getBoundingClientRect().height;
    controls.style.top = `${clamp(bounds.top + (bounds.height - height) / 2, dockGutter, clientHeight - height - dockGutter) - bounds.top}px`;
  }

  function layout(reposition = false) {
    if (!host.isConnected || drag.dragging) return;
    // 暂停会撤掉高亮。留在原来的位置，球和菜单都不会跳到用户刚要点的控件上。
    if (reposition || !host.style.left || (controls.hidden && !last?.pausedByUser)) placeDock(host, position);
    else {
      const { width, height } = host.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      host.style.left = `${clamp(parseFloat(host.style.left), dockGutter, clientWidth - width - dockGutter)}px`;
      host.style.top = `${clamp(parseFloat(host.style.top), dockGutter, clientHeight - height - dockGutter)}px`;
    }
    placeControls();
  }

  function setOpen(open: boolean) {
    controls.hidden = !open;
    ball.setAttribute('aria-expanded', String(open));
    outside?.abort();
    if (!open) return;
    placeControls();
    outside = new AbortController();
    document.addEventListener('pointerdown', event => {
      if (!event.composedPath().includes(host)) setOpen(false);
    }, { capture: true, signal: outside.signal });
  }

  const drag = wireDockDrag(host, ball, {
    anchor: () => position,
    pin(next, save = true) {
      position = next;
      layout(true);
      if (save) {
        moved = true;
        void browser.storage.local.set({ [dockPositionKey]: next }).catch(() => {});
      }
    },
    open: () => setOpen(controls.hidden),
    cancelMotion: () => host.getAnimations().forEach(animation => animation.cancel()),
    onDragStart: () => setOpen(false),
  });
  group.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.key !== 'Escape' || controls.hidden) return;
    setOpen(false);
    ball.focus({ preventScroll: true });
    event.preventDefault();
  });

  return {
    show(state?: CompactState) {
      if (!state) {
        if (host.isConnected) {
          drag.reset();
          setOpen(false);
          stopLayout?.();
          host.remove();
        }
        last = undefined;
        return;
      }
      if (host.isConnected && last?.kind === state.kind && last.text === state.text
        && last.active === state.active && last.pausedByUser === state.pausedByUser) return;
      if (!host.isConnected) {
        document.documentElement.append(host);
        stopLayout = watchDockLayout(layout);
      }
      last = state;
      const appearance = appearances[state.kind];
      ball.dataset.kind = state.kind;
      ball.toggleAttribute('data-brand', state.kind === 'guiding');
      ball.title = appearance.label;
      icon.textContent = appearance.icon;
      if (status.textContent !== appearance.label) status.textContent = appearance.label;
      label.textContent = appearance.label;
      close.textContent = state.active ? '关闭并结束引导' : '关闭 WebGuide AI';
      text.textContent = state.text;
      toggle.hidden = !state.active || (state.kind === 'paused' && !state.pausedByUser);
      toggle.textContent = state.pausedByUser ? '继续' : '暂停';
      expand.textContent = state.kind === 'asking' ? '补充' : state.kind === 'confirm' ? '去确认'
        : state.kind === 'complete' ? '查看结果' : '展开';
      stop.hidden = !state.active;
      layout();
    },
  };
}
