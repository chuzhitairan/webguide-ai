import { browser } from 'wxt/browser';
import { hostedAuthPath, hostedErrors, hostedGuidePath, hostedOrigin, hostedProgress, isHostedSecret } from '@webguide/shared/hosted';
import type { HostedError, HostedProgress } from '@webguide/shared/hosted';
import type { GuideRequest } from '@webguide/shared/guide-protocol';

export const hostedSessionKey = 'webguide-hosted-session';
type HostedSession = { accessToken: string; expiresAt: number };
const errorText: Record<HostedError, string> = {
  capacity: '托管服务暂时繁忙，可以稍后继续。', budget: '已达到今天的托管模型额度。',
  timeout: '等待托管模型超时，可以重试。', rejected: '托管模型没有给出可核对的指引，可以重新观察。',
  upstream: '暂时无法连接托管模型。', unavailable: '托管服务暂时不可用。',
};
export class HostedAuthenticationError extends Error {}

function post(path: string, body: unknown, signal?: AbortSignal, accessToken?: string) {
  return fetch(hostedOrigin + path, { method: 'POST', credentials: 'omit', redirect: 'error', signal,
    headers: { 'content-type': 'application/json', ...(accessToken ? { authorization: 'Bearer ' + accessToken } : {}) },
    body: JSON.stringify(body) });
}

function urlBase64(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function wait(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    function abort() { clearTimeout(timer); reject(signal.reason); }
    signal.addEventListener('abort', abort, { once: true });
  });
}

export async function loadHostedSession(): Promise<HostedSession | undefined> {
  const session = (await browser.storage.session.get(hostedSessionKey))[hostedSessionKey] as HostedSession | undefined;
  return session && isHostedSecret(session.accessToken) && session.expiresAt > Date.now() ? session : undefined;
}

export async function signInHosted(cancel: AbortSignal) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(5 * 60_000)]);
  const verifier = urlBase64(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = urlBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const opened = await post(hostedAuthPath + '/begin', { challenge }, signal);
  if (!opened.ok) throw new Error('暂时无法开启托管登录。');
  const { loginId, authorizeUrl } = await opened.json() as { loginId?: unknown; authorizeUrl?: unknown };
  if (!isHostedSecret(loginId) || authorizeUrl !== `${hostedOrigin}${hostedAuthPath}/authorize?login=${loginId}`) {
    throw new Error('托管服务返回了无效的登录地址。');
  }
  const proof = { loginId, verifier };
  let redeemed = false;
  let windowId: number | undefined;
  try {
    // 单独开窗，原来的浮窗保持在当前标签，登录期间还能显示状态和取消按钮。
    const popup = await browser.windows.create({ url: 'about:blank', type: 'popup', width: 760, height: 740 });
    windowId = popup?.id;
    if (windowId === undefined) throw new Error('无法打开 GitHub 登录窗口。');
    const [tab] = await browser.tabs.query({ windowId });
    if (tab?.id === undefined) throw new Error('无法打开 GitHub 登录页面。');
    signal.throwIfAborted();
    await browser.tabs.update(tab.id, { url: authorizeUrl });
    while (!signal.aborted) {
      const response = await post(hostedAuthPath + '/exchange', proof, signal);
      if (response.status === 202 || response.status === 429) {
        const delay = Number(response.headers.get('retry-after')) || 3;
        await wait(Math.min(60, Math.max(3, delay)) * 1000, signal);
        continue;
      }
      if (response.status === 403) throw new Error('此 GitHub 账号暂未开放托管。');
      if (!response.ok) throw new Error('登录已失效，请重新登录。');
      const session = await response.json() as HostedSession;
      if (!isHostedSecret(session.accessToken) || !Number.isSafeInteger(session.expiresAt) || session.expiresAt <= Date.now()) {
        throw new Error('托管服务返回了无效的会话。');
      }
      signal.throwIfAborted();
      await browser.storage.session.set({ [hostedSessionKey]: { accessToken: session.accessToken, expiresAt: session.expiresAt } });
      redeemed = true;
      return;
    }
    signal.throwIfAborted();
  } finally {
    if (!redeemed) void post(hostedAuthPath + '/cancel', proof, AbortSignal.timeout(3_000)).catch(() => {});
    if (windowId !== undefined) await browser.windows.remove(windowId).catch(() => {});
  }
}

export async function signOutHosted() {
  const session = await loadHostedSession();
  if (!session) return;
  const response = await post(hostedAuthPath + '/logout', {}, AbortSignal.timeout(4_000), session.accessToken);
  if (!response.ok) throw new Error('退出失败，请稍后重试。');
  const current = await loadHostedSession();
  if (current?.accessToken === session.accessToken) await browser.storage.session.remove(hostedSessionKey);
}

export async function readHostedEvents(stream: ReadableStream<Uint8Array>, requestId: string,
  progress?: (stage: HostedProgress) => void): Promise<unknown> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let input = '';
  let sequence = 0;
  let decision: unknown;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      input += decoder.decode(value, { stream: true }).replace(/\r/g, '');
      if (input.length > 196_608) throw new Error('托管指引超过大小上限。');
      let boundary: number;
      while ((boundary = input.indexOf('\n\n')) >= 0) {
        const frame = input.slice(0, boundary);
        input = input.slice(boundary + 2);
        const payload = frame.split('\n').find(line => line.startsWith('data:'))?.slice(5);
        if (!payload) continue;
        const event = JSON.parse(payload) as { requestId?: unknown; sequence?: unknown; kind?: unknown; stage?: unknown;
          code?: unknown; decision?: unknown };
        if (!event || event.requestId !== requestId || event.sequence !== ++sequence || (sequence === 1) !== (event.kind === 'accepted')) {
          throw new Error('托管事件顺序无效。');
        }
        if (event.kind === 'accepted') continue;
        if (event.kind === 'progress' && hostedProgress.some(stage => stage === event.stage)) {
          progress?.(event.stage as HostedProgress);
        } else if (event.kind === 'decision' && decision === undefined && event.decision !== undefined) {
          decision = event.decision;
        } else if (event.kind === 'done' && decision !== undefined) {
          return decision;
        } else if (event.kind === 'error' && hostedErrors.some(code => code === event.code)) {
          throw new Error(errorText[event.code as HostedError]);
        } else {
          throw new Error('托管服务返回了无效的指引事件。');
        }
      }
    }
    throw new Error('托管连接在返回完整指引前结束，可以继续引导。');
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function chooseHosted(input: GuideRequest, signal: AbortSignal, options: { useExperience: boolean;
  allowOpenPage: boolean; onProgress?: (stage: HostedProgress) => void }) {
  const session = await loadHostedSession();
  if (!session) throw new HostedAuthenticationError('请先在模型设置中登录托管服务。');
  const requestId = crypto.randomUUID();
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(22_000)]);
  const { useExperience, allowOpenPage, onProgress } = options;
  try {
    const response = await post(hostedGuidePath, { requestId, guide: input, useExperience, allowOpenPage }, requestSignal, session.accessToken);
    if (response.status === 401) {
      const current = await loadHostedSession();
      if (current?.accessToken === session.accessToken) await browser.storage.session.remove(hostedSessionKey);
      throw new HostedAuthenticationError('托管登录已失效，请重新登录。');
    }
    if (response.status === 429) throw new Error(errorText.capacity);
    if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
      throw new Error(response.status === 422 ? '脱敏后无法核对目标，请换成简短描述。' : errorText.unavailable);
    }
    return await readHostedEvents(response.body, requestId, onProgress);
  } catch (error) {
    signal.throwIfAborted();
    if (requestSignal.aborted) throw new Error(errorText.timeout);
    throw error;
  }
}
