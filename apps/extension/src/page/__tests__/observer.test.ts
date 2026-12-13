// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { watchPage } from '../observer.js';

it('观察开放 Shadow DOM 内的内容变化', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = host.attachShadow({ mode: 'open' });
  const button = document.createElement('button');
  root.append(button);
  const check = vi.fn();
  const stop = watchPage(document, check, () => {}, () => false);
  try {
    button.textContent = 'New option';
    await Promise.resolve();
    expect(check).toHaveBeenCalledOnce();
  } finally {
    stop();
    host.remove();
  }
});

it('区分同文档地址变化和离开文档，停止后取消订阅', async () => {
  const checkTarget = vi.fn();
  const notify = vi.fn();
  const button = document.createElement('button');
  document.body.append(button);
  const stop = watchPage(document, checkTarget, notify, () => false);
  try {
    button.textContent = 'Next';
    await Promise.resolve();
    expect(checkTarget).toHaveBeenCalledOnce();

    window.dispatchEvent(new PopStateEvent('popstate'));
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    window.dispatchEvent(new Event('pagehide'));
    expect(notify.mock.calls).toEqual([['page-route'], ['page-route'], ['page-left']]);

    stop();
    button.remove();
    window.dispatchEvent(new PopStateEvent('popstate'));
    await Promise.resolve();
    expect(checkTarget).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledTimes(3);
  } finally {
    stop();
    button.remove();
  }
});
