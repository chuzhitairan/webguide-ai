import { browser } from 'wxt/browser';
import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { dockFallback, dockMessage } from '../src/guide/control-messages.js';
import { dockGuideTag } from '../src/guide/page-messages.js';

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
    :host([hidden]) { display: none; }
    iframe { display: block; width: 100%; height: 236px; max-height: calc(100dvh - 24px); box-sizing: border-box;
      border: 1px solid #cfded5; border-radius: 14px; box-shadow: 0 14px 40px #223a3330; background: #fff; }
    .fallback { display: grid; gap: 7px; padding: 12px; border-radius: 10px; background: #183b33; color: #fff;
      font: 500 13px/1.4 system-ui, sans-serif; }
    [hidden] { display: none; }
    button { width: max-content; border-radius: 6px; padding: 4px 9px; cursor: pointer; }
  `;
  const frame = document.createElement('iframe');
  frame.title = 'WebGuide AI';
  const fallback = document.createElement('div');
  fallback.className = 'fallback';
  fallback.textContent = '此页面无法嵌入 WebGuide 卡片。';
  fallback.hidden = true;
  const open = document.createElement('button');
  open.type = 'button';
  open.textContent = '打开小窗口';
  fallback.append(open);
  root.append(style, frame, fallback);
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
  let previousUrl = '';

  open.addEventListener('click', event => {
    if (event.isTrusted) void browser.runtime.sendMessage({ type: dockFallback }).catch(() => {});
  });

  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== browser.runtime.id || message?.type !== dockMessage) return;
    if (message.kind === 'show') {
      if (!host.isConnected) document.documentElement.append(host);
      host.hidden = false;
      if (previousUrl !== message.url) {
        previousUrl = message.url;
        clearTimeout(fallbackTimer);
        fallback.hidden = true;
        frame.hidden = false;
        frame.src = message.url;
        fallbackTimer = setTimeout(() => { frame.hidden = true; fallback.hidden = false; }, 2_000);
      }
    } else if (message.kind === 'size') {
      clearTimeout(fallbackTimer);
      fallback.hidden = true;
      frame.hidden = false;
      frame.style.height = `${Math.round(message.height)}px`;
    } else if (message.kind === 'hide') host.hidden = true;
    respond(true);
  });
});
