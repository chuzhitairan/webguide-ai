/**
 * 【它是干什么的】
 * 按需注入到普通网页的浮窗宿主脚本，属于 Content Script（内容脚本，能直接向目标网页挂载界面元素）。
 * 它负责在网页最顶层撑起一个隔离容器，在「展开浮窗卡片 / 悬浮球 / 降级小窗提示」几种外观之间平滑切换，并支持鼠标与键盘拖拽定位。
 *
 * 【上下游关系】
 * - 上游触发：由后台 `src/guide/window-dock.ts` 在需要展示浮窗或悬浮球时按需注入，并通过 `dockMessage` 指令远程驱动。
 * - 下游协作：内部通过 `iframe`（网页内嵌子窗口）加载 `dock.html`（`entrypoints/dock/main.tsx`），调用 `src/page/dock-layout.ts`、`dock-drag.ts`、`dock-motion.ts`、`dock-ball.ts` 完成定位、拖拽与动画，并把用户点击事件发回 `entrypoints/background.ts`。
 *
 * 【文件内部主要干哪几件事】
 * 1. 创建隔离容器：向网页插入自定义标签并挂载 Shadow DOM（影子文档树，把扩展样式与原网页样式彻底隔开），构建 `iframe` 卡片、降级提示框、悬浮球与标题栏拖拽热区（`grip`）。
 * 2. 一次性凭据交接：等待 `iframe` 加载完毕后，用 `postMessage`（跨窗口安全传话机制）把随机登记口令只发给扩展自身源（即本扩展专属协议与标识），避免口令暴露在网页可见的 `iframe` 网址属性里。
 * 3. 拖拽与位置记忆：把拖拽事件同时绑定到标题栏热区和悬浮球，位置变更写入 `storage.local`（浏览器本地持久存储）并在多标签页间同步。
 * 4. 界面形态切换与过渡（`resolveSurface`、`render`）：根据折叠态、加载态以及页面是否存在紧凑状态球（由 `MutationObserver`（网页节点变动监听器）监测），切换当前可见元素并播放过渡动画、维护键盘焦点。
 * 5. 承接后台指令（`runtime.onMessage`）：响应展开、收起、同步高度与热区（`size`）、更新跨标签暂停状态、探活检查（`check-card`）以及隐藏/关闭清理。
 *
 * 【关键防坑与边界】
 * - CSP（内容安全策略，网站限制外部子窗口嵌入的安全规则）降级兜底：卡片加载 2 秒仍未回报尺寸时自动切到降级提示框，引导用户一键改开独立小窗口。
 * - 防脚本伪造与拖拽漂移：只响应 `event.isTrusted`（真实用户触发）的点击和加载事件，并监控卡片是否被意外跳转；拖拽热区放在外层容器而非 `iframe` 内部，避免移动卡片时指针坐标系跟着漂移。
 */
import { browser } from 'wxt/browser';
import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { dockClose, dockFallback, dockMessage, dockRegister, dockRestore } from '../src/guide/control-messages.js';
import type { DockGrip, DockPageUpdate } from '../src/guide/control-messages.js';
import { compactGuideTag, dockGuideTag } from '../src/guide/page-messages.js';
import { clamp, defaultDockPosition, dockGutter, dockPositionKey, placeDock, readDockPosition, watchDockLayout } from '../src/page/dock-layout.js';
import type { DockPosition } from '../src/page/dock-layout.js';
import { wireDockDrag } from '../src/page/dock-drag.js';
import { createDockMotion } from '../src/page/dock-motion.js';
import type { DockSurface } from '../src/page/dock-motion.js';
import { dockBallStyle } from '../src/page/dock-ball.js';

export default defineUnlistedScript(() => {
  const page = globalThis as typeof globalThis & { webGuideDockInstalled?: boolean };
  if (page.webGuideDockInstalled) return;
  page.webGuideDockInstalled = true;
  const host = document.createElement(dockGuideTag);
  host.hidden = true;
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; position: fixed; width: min(328px, calc(100% - ${dockGutter * 2}px));
      display: block; z-index: 2147483647; }
    :host([data-folded]) { width: max-content; }
    :host([hidden]) { display: none; }
    iframe { display: block; width: 100%; height: 236px; max-height: calc(100dvh - 24px); box-sizing: border-box;
      border: 1px solid var(--wg-line); border-radius: 14px; box-shadow: 0 14px 40px var(--wg-shadow); background: var(--wg-paper); }
    iframe[data-loading] { position: absolute; inset: 0 0 auto; visibility: hidden; pointer-events: none; }
    .fallback { display: grid; gap: 7px; padding: 12px; border: 1px solid var(--wg-line); border-radius: 10px;
      background: var(--wg-paper); color: var(--wg-ink); box-shadow: 0 8px 22px var(--wg-shadow);
      font: 500 13px/1.4 system-ui, sans-serif; }
    .fallback-actions { display: flex; flex-wrap: wrap; gap: 6px; }
    .fallback button { width: max-content; padding: 4px 9px; border: 1px solid var(--wg-line); border-radius: 6px;
      background: var(--wg-surface); color: var(--wg-blue-deep); font: inherit; cursor: pointer; }
    .fallback button:hover { background: var(--wg-blue-pale); }
    ${dockBallStyle}
    .ball[data-task-paused]::before { content: 'Ⅱ'; font: 700 20px/1 system-ui, sans-serif; }
    .grip { position: absolute; display: block; z-index: 1; appearance: none; padding: 0; border: 0;
      border-radius: 5px; background: transparent; cursor: grab; touch-action: none; max-width: calc(100% - 62px); }
    .grip.dragging { cursor: grabbing; }
    .grip:focus-visible, .fallback button:focus-visible { outline: 2px solid var(--wg-focus); outline-offset: 3px; }
    [hidden] { display: none !important; }
  `;
  const frame = document.createElement('iframe');
  frame.title = 'WebGuide AI';
  frame.hidden = true;
  const fallback = document.createElement('div');
  fallback.className = 'fallback';
  fallback.textContent = '此页面无法嵌入 WebGuide 卡片。';
  const open = document.createElement('button');
  open.type = 'button';
  open.textContent = '打开小窗口';
  function requestClose(event: Event) {
    if (event.isTrusted) void browser.runtime.sendMessage({ type: dockClose }).catch(() => {});
  }
  const fallbackActions = document.createElement('div');
  fallbackActions.className = 'fallback-actions';
  const closeFallback = document.createElement('button');
  closeFallback.type = 'button';
  closeFallback.textContent = '关闭';
  closeFallback.addEventListener('click', requestClose);
  fallbackActions.append(open, closeFallback);
  fallback.append(fallbackActions);
  const ball = document.createElement('button');
  ball.className = 'ball';
  ball.setAttribute('data-brand', '');
  ball.type = 'button';
  ball.title = '点击展开，拖动调整位置';
  ball.setAttribute('aria-label', '展开 WebGuide AI');
  ball.setAttribute('aria-description', '可以拖动，或用方向键调整位置');
  const grip = document.createElement('button');
  grip.type = 'button';
  grip.className = 'grip';
  grip.title = '拖动标题栏移动卡片';
  grip.setAttribute('aria-label', '移动 WebGuide 卡片');
  grip.setAttribute('aria-description', '也可以使用方向键移动');
  root.append(style, frame, fallback, ball, grip);
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
  let previousUrl = '';
  let registration: string | undefined;
  let folded = false;
  let cardNavigated = false;
  let frameState: 'loading' | 'ready' | 'failed' = 'loading';
  let position = defaultDockPosition;
  let visible: DockSurface | undefined;
  let lastBounds: DOMRect | undefined;
  let keyboardRestore = false;
  let gripBounds: DockGrip | undefined;
  const motion = createDockMotion();
  const extensionOrigin = `chrome-extension://${browser.runtime.id}`;
  frame.addEventListener('load', event => {
    // 登记凭据只交给 iframe 中的扩展页面，不随 src 属性公开。
    if (event.isTrusted && registration && frameState === 'loading') {
      frame.contentWindow?.postMessage({ type: dockRegister, registration }, extensionOrigin);
    }
    if (event.isTrusted && frameState === 'ready') cardNavigated = true;
  });
  const dragActions = {
    anchor: () => position,
    pin(next: DockPosition, save = true) {
      position = next;
      layout();
      if (save) void browser.storage.local.set({ [dockPositionKey]: next }).catch(() => {});
    },
    cancelMotion: motion.clear,
  };
  const cardDrag = wireDockDrag(host, grip, dragActions);
  const ballDrag = wireDockDrag(host, ball, {
    ...dragActions,
    open(keyboard) {
      keyboardRestore = keyboard;
      void browser.runtime.sendMessage({ type: dockRestore }).then(accepted => {
        if (!accepted) keyboardRestore = false;
      }, () => { keyboardRestore = false; });
    },
  });
  const ready = browser.storage.local.get(dockPositionKey).then(values => {
    position = readDockPosition(values[dockPositionKey]);
  }).catch(() => {});

  function layout() {
    if (host.hidden || ballDrag.dragging || cardDrag.dragging || !visible || visible.shape === 'status') return;
    placeDock(host, position, visible.shape === 'card');
  }

  function updateGrip() {
    // drag 区由外层页面接收指针。移动 iframe 时，坐标系不会跟着指针基准一起移动。
    grip.hidden = visible?.element !== frame || !gripBounds;
    if (grip.hidden || !gripBounds) return;
    const [x, y, width, height] = gripBounds;
    const top = clamp(y, 0, frame.clientHeight);
    const bottom = clamp(y + height, 0, frame.clientHeight);
    grip.hidden = top >= bottom;
    Object.assign(grip.style, { left: `${x + frame.clientLeft}px`, top: `${top + frame.clientTop}px`,
      width: `${width}px`, height: `${bottom - top}px` });
  }

  function resolveSurface(status: HTMLElement | null, before: DockSurface | undefined,
    loading: boolean, waitingOnBall: boolean): DockSurface | undefined {
    if (host.hidden) return undefined;
    if (status) return { element: status, shape: 'status' };
    if (folded) return { element: ball, shape: 'ball' };
    if (waitingOnBall) return before;
    if (loading) return undefined;
    return { element: frameState === 'failed' ? fallback : frame, shape: 'card' };
  }

  function render() {
    const status = folded ? document.querySelector<HTMLElement>(compactGuideTag) : null;
    const before = visible;
    const loading = !host.hidden && !folded && Boolean(previousUrl) && frameState === 'loading';
    const waitingOnBall = loading && before?.shape === 'ball';
    const next = resolveSurface(status, before, loading, waitingOnBall);
    const changed = before?.element !== next?.element;
    const from = changed && before?.element.getBoundingClientRect();
    const start = from && from.width ? from : lastBounds;
    const focusWasInCard = document.activeElement === frame;
    if (changed) { ballDrag.reset(); cardDrag.reset(); }
    visible = next;
    host.toggleAttribute('data-folded', Boolean(folded || waitingOnBall));
    // iframe 先在不可见状态完成布局，收到内部尺寸后才显示。
    frame.toggleAttribute('data-loading', loading);
    frame.hidden = next?.element !== frame && !loading;
    fallback.hidden = next?.element !== fallback;
    ball.hidden = next?.element !== ball;
    layout();
    updateGrip();
    if (changed) {
      if (start && before && next && before.shape !== next.shape) motion.between(before, start, next);
      else if (!before && next?.shape === 'card') motion.enter(next.element);
      else motion.clear();
      if (next?.element === ball && focusWasInCard) ball.focus({ preventScroll: true });
      if (next?.element === frame && keyboardRestore) {
        keyboardRestore = false;
        frame.focus({ preventScroll: true });
      }
    }
    lastBounds = next?.element.getBoundingClientRect();
  }

  const observeStatus = new MutationObserver(render);
  let stopLayout: (() => void) | undefined;

  open.addEventListener('click', event => {
    if (event.isTrusted) void browser.runtime.sendMessage({ type: dockFallback }).catch(() => {});
  });
  browser.runtime.onMessage.addListener((message: DockPageUpdate | undefined, sender, respond) => {
    if (sender.id !== browser.runtime.id || message?.type !== dockMessage) return;
    if (message.kind === 'check-card') {
      respond(frameState === 'ready' && !cardNavigated);
      return;
    }
    void ready.then(() => {
      if (message.kind === 'fold' || message.kind === 'task-status') {
        const paused = message.taskPaused === true;
        ball.toggleAttribute('data-task-paused', paused);
        ball.title = paused ? '原任务已暂停，点击查看' : '点击展开，拖动调整位置';
        ball.setAttribute('aria-description', (paused ? '原任务已暂停。' : '') + '可以拖动，或用方向键调整位置');
      }
      if (message.kind === 'show' || message.kind === 'fold') {
        folded = message.kind === 'fold';
        if (!host.isConnected) document.documentElement.append(host);
        host.hidden = false;
        stopLayout ??= watchDockLayout(layout);
        observeStatus.disconnect();
        // 任务结束、状态球撤走以后，仍然留一个球可以打开结果。
        if (folded) observeStatus.observe(document.documentElement, { childList: true });
        if (message.kind === 'show' && registration !== message.registration) {
          previousUrl = message.url;
          registration = message.registration;
          cardNavigated = false;
          clearTimeout(fallbackTimer);
          frameState = 'loading';
          gripBounds = undefined;
          frame.src = message.url;
          fallbackTimer = setTimeout(() => { frameState = 'failed'; render(); }, 2_000);
        }
      } else if (message.kind === 'size') {
        clearTimeout(fallbackTimer);
        frameState = 'ready';
        const bounds = message.grip;
        gripBounds = Array.isArray(bounds) && bounds.length === 4 && bounds.every(Number.isFinite) && bounds[2] > 0 && bounds[3] > 0
          ? [bounds[0], bounds[1], bounds[2], bounds[3]] : undefined;
        frame.style.height = `${Math.round(message.height)}px`;
      } else if (message.kind === 'hide' || message.kind === 'close') {
        host.hidden = true;
        observeStatus.disconnect();
        stopLayout?.();
        stopLayout = undefined;
        if (message.kind === 'close') {
          clearTimeout(fallbackTimer);
          previousUrl = '';
          registration = undefined;
          frame.removeAttribute('src');
        }
      }
      render();
      respond(true);
    });
    return true;
  });

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[dockPositionKey]) return;
    position = readDockPosition(changes[dockPositionKey].newValue);
    layout();
  });
});
