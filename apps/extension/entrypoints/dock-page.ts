import { browser } from 'wxt/browser';
import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { dockFallback, dockMessage, dockRestore } from '../src/guide/control-messages.js';
import type { DockFold, DockGrip } from '../src/guide/control-messages.js';
import { compactGuideTag, dockGuideTag } from '../src/guide/page-messages.js';
import { ballSize, clamp, defaultDockPosition, dockGutter, dockPositionKey, placeDock, readDockPosition, watchDockLayout } from '../src/page/dock-layout.js';
import type { DockPosition } from '../src/page/dock-layout.js';
import { wireDockDrag } from '../src/page/dock-drag.js';
import { createDockMotion } from '../src/page/dock-motion.js';
import type { DockSurface } from '../src/page/dock-motion.js';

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
      border: 1px solid #cfded5; border-radius: 14px; box-shadow: 0 14px 40px #223a3330; background: #fff; }
    .fallback { display: grid; gap: 7px; padding: 12px; border-radius: 10px; background: #183b33; color: #fff;
      font: 500 13px/1.4 system-ui, sans-serif; }
    .fallback button { width: max-content; border-radius: 6px; padding: 4px 9px; cursor: pointer; }
    .ball { display: grid; place-items: center; width: ${ballSize}px; height: ${ballSize}px; box-sizing: border-box;
      padding: 0; border-radius: 50%; color: #f1fff7;
      background: radial-gradient(ellipse at 36% 15%, #518f76, #1d503f 56%, #14382e);
      border: 1px solid #a3c9b7; box-shadow: 0 5px 16px #1a372b55, inset 0 1px 1px #ffffff4d;
      cursor: grab; touch-action: none; user-select: none; -webkit-tap-highlight-color: transparent; }
    .ball::before { content: ''; width: 10px; height: 10px; border: 2px solid currentColor; border-radius: 4px; }
    .ball:hover { box-shadow: 0 5px 16px #1a372b55, 0 0 0 4px #6ac3a33d, inset 0 1px 1px #ffffff4d; }
    .grip { position: absolute; display: block; z-index: 1; appearance: none; padding: 0; border: 0;
      border-radius: 5px; background: transparent; cursor: grab; touch-action: none; max-width: calc(100% - 62px); }
    :is(.ball,.grip).dragging { cursor: grabbing; }
    :is(.ball,.grip):focus-visible { outline: 2px solid #1d684f; outline-offset: 3px; }
    @media (prefers-reduced-motion: no-preference) {
      .ball { transition: box-shadow 140ms, scale 150ms cubic-bezier(.2,.8,.2,1); }
      .ball:active { scale: .92; }
      .ball.dragging { scale: 1.06; }
    }
    iframe[hidden], .fallback[hidden], .ball[hidden], .grip[hidden] { display: none !important; }
  `;
  const frame = document.createElement('iframe');
  frame.title = 'WebGuide AI';
  const fallback = document.createElement('div');
  fallback.className = 'fallback';
  fallback.textContent = '此页面无法嵌入 WebGuide 卡片。';
  const open = document.createElement('button');
  open.type = 'button';
  open.textContent = '打开小窗口';
  fallback.append(open);
  const ball = document.createElement('button');
  ball.className = 'ball';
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
  let folded: DockFold | undefined;
  let frameFailed = false;
  let position = defaultDockPosition;
  let visible: DockSurface | undefined;
  let lastBounds: DOMRect | undefined;
  let keyboardRestore = false;
  let gripBounds: DockGrip | undefined;
  const motion = createDockMotion();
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
      void browser.runtime.sendMessage({ type: dockRestore }).catch(() => {}).finally(() => { keyboardRestore = false; });
    },
  });
  const ready = browser.storage.local.get(dockPositionKey).then(values => {
    position = readDockPosition(values[dockPositionKey]);
  }).catch(() => {});

  function layout() {
    if (host.hidden || ballDrag.dragging || cardDrag.dragging || visible?.shape === 'status') return;
    placeDock(host, position, visible?.shape === 'card');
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

  function render() {
    const status = folded === 'status' ? document.querySelector<HTMLElement>(compactGuideTag) : null;
    const before = visible;
    const next: DockSurface | undefined = host.hidden ? undefined : status ? { element: status, shape: 'status' }
      : folded ? { element: ball, shape: 'ball' } : { element: frameFailed ? fallback : frame, shape: 'card' };
    const changed = before?.element !== next?.element;
    const from = changed && before?.element.getBoundingClientRect();
    const start = from && from.width ? from : lastBounds;
    const focusWasInCard = document.activeElement === frame;
    if (changed) { ballDrag.reset(); cardDrag.reset(); }
    visible = next;
    host.toggleAttribute('data-folded', Boolean(folded));
    frame.hidden = next?.element !== frame;
    fallback.hidden = next?.element !== fallback;
    ball.hidden = next?.element !== ball;
    layout();
    updateGrip();
    if (changed) {
      if (start && before && next && before.shape !== next.shape) motion.between(before, start, next);
      else motion.clear();
      if (next?.element === ball && focusWasInCard) ball.focus({ preventScroll: true });
      if (next?.element === frame && keyboardRestore) frame.focus({ preventScroll: true });
    }
    lastBounds = next?.element.getBoundingClientRect();
  }

  const observeStatus = new MutationObserver(render);
  let stopLayout: (() => void) | undefined;

  open.addEventListener('click', event => {
    if (event.isTrusted) void browser.runtime.sendMessage({ type: dockFallback }).catch(() => {});
  });
  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== browser.runtime.id || message?.type !== dockMessage) return;
    void ready.then(() => {
      if (message.kind === 'show' || message.kind === 'fold') {
        folded = message.kind === 'fold' ? message.mode : undefined;
        if (!host.isConnected) document.documentElement.append(host);
        host.hidden = false;
        stopLayout ??= watchDockLayout(layout);
        observeStatus.disconnect();
        // 状态条撤掉后回到原先的球形入口。
        if (folded === 'status') observeStatus.observe(document.documentElement, { childList: true });
        if (message.kind === 'show' && previousUrl !== message.url) {
          previousUrl = message.url;
          clearTimeout(fallbackTimer);
          frameFailed = false;
          gripBounds = undefined;
          frame.src = message.url;
          fallbackTimer = setTimeout(() => { frameFailed = true; render(); }, 2_000);
        }
      } else if (message.kind === 'size') {
        clearTimeout(fallbackTimer);
        frameFailed = false;
        const bounds = message.grip;
        gripBounds = Array.isArray(bounds) && bounds.length === 4 && bounds.every(Number.isFinite) && bounds[2] > 0 && bounds[3] > 0
          ? [bounds[0], bounds[1], bounds[2], bounds[3]] : undefined;
        frame.style.height = `${Math.round(message.height)}px`;
      } else if (message.kind === 'hide') {
        host.hidden = true;
        observeStatus.disconnect();
        stopLayout?.();
        stopLayout = undefined;
      }
      render();
      respond(true);
    });
    return true;
  });
});
