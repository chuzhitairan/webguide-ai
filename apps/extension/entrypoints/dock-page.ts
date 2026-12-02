import { browser } from 'wxt/browser';
import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { dockFallback, dockMessage, dockRestore } from '../src/guide/control-messages.js';
import type { DockFold } from '../src/guide/control-messages.js';
import { compactGuideTag, dockGuideTag } from '../src/guide/page-messages.js';

export default defineUnlistedScript(() => {
  const page = globalThis as typeof globalThis & { webGuideDockInstalled?: boolean };
  if (page.webGuideDockInstalled) return;
  page.webGuideDockInstalled = true;
  const host = document.createElement(dockGuideTag);
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; position: fixed; right: 12px; bottom: 12px; width: min(328px, calc(100vw - 24px));
      z-index: 2147483647; }
    :host([data-side="left"]) { left: 12px; right: auto; }
    :host([data-vertical="top"]) { top: 12px; bottom: auto; }
    :host([data-folded]) { width: auto; }
    :host([hidden]) { display: none; }
    iframe { display: block; width: 100%; height: 236px; max-height: calc(100dvh - 24px); box-sizing: border-box;
      border: 1px solid #cfded5; border-radius: 14px; box-shadow: 0 14px 40px #223a3330; background: #fff; }
    .fallback { display: grid; gap: 7px; padding: 12px; border-radius: 10px; background: #183b33; color: #fff;
      font: 500 13px/1.4 system-ui, sans-serif; }
    .fallback button { width: max-content; border-radius: 6px; padding: 4px 9px; cursor: pointer; }
    .ball { display: grid; place-items: center; width: 42px; height: 42px; padding: 0; border-radius: 50%;
      color: #d6f4e5; background: #183b33; border: 1px solid #8db8a4; box-shadow: 0 4px 14px #223a3340;
      cursor: pointer; }
    .ball::before { content: ''; width: 10px; height: 10px; border: 2px solid currentColor; border-radius: 3px; }
    .ball:hover { background: #24584a; }
    .ball:focus-visible { outline: 2px solid #27805d; outline-offset: 3px; }
    iframe[hidden], .fallback[hidden], .ball[hidden] { display: none; }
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
  ball.title = '展开 WebGuide AI';
  ball.setAttribute('aria-label', ball.title);
  root.append(style, frame, fallback, ball);
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
  let previousUrl = '';
  let folded: DockFold | undefined;
  let frameFailed = false;

  function render() {
    host.toggleAttribute('data-folded', Boolean(folded));
    frame.hidden = Boolean(folded) || frameFailed;
    fallback.hidden = Boolean(folded) || !frameFailed;
    // 自动收起期间由状态条反馈进度。状态条撤掉后，悬浮球仍能打开卡片。
    ball.hidden = !folded || (folded === 'status' && Boolean(document.querySelector(compactGuideTag)));
  }

  const observeStatus = new MutationObserver(render);

  open.addEventListener('click', event => {
    if (event.isTrusted) void browser.runtime.sendMessage({ type: dockFallback }).catch(() => {});
  });
  ball.addEventListener('click', event => {
    if (event.isTrusted) void browser.runtime.sendMessage({ type: dockRestore }).catch(() => {});
  });

  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== browser.runtime.id || message?.type !== dockMessage) return;
    if (message.kind === 'show' || message.kind === 'fold') {
      folded = message.kind === 'fold' ? message.mode : undefined;
      if (!host.isConnected) document.documentElement.append(host);
      host.hidden = false;
      observeStatus.disconnect();
      if (folded === 'status') observeStatus.observe(document.documentElement, { childList: true });
      if (message.kind === 'show' && previousUrl !== message.url) {
        previousUrl = message.url;
        clearTimeout(fallbackTimer);
        frameFailed = false;
        frame.src = message.url;
        fallbackTimer = setTimeout(() => { frameFailed = true; render(); }, 2_000);
      }
    } else if (message.kind === 'size') {
      clearTimeout(fallbackTimer);
      frameFailed = false;
      frame.style.height = `${Math.round(message.height)}px`;
    } else if (message.kind === 'hide') {
      host.hidden = true;
      observeStatus.disconnect();
    }
    render();
    respond(true);
  });
});
