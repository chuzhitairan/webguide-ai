/**
 * 扩展后台对接 WebGuide 托管网关与诊断日志服务的鉴权及流式通信客户端。
 *
 * 协作关系：`model-client.ts`、`controller.ts`、`trace-recorder.ts`、设置界面 → 本模块 → `browser.storage.session`、弹窗标签接口、托管网关服务
 * 核心职责：
 * 1. 双套会话管理（`loadHostedSession`/`loadTraceSession`）：在 `browser.storage.session`（会话级临时存储）分别维护托管引导与诊断上报会话，并校验密钥格式及有效期。
 * 2. GitHub 登录登出（`signInHosted`/`signInTrace`/`signOutHosted`/`signOutTrace`）：基于 PKCE（授权码防截获校验）与 SHA-256（单向哈希摘要）弹窗授权并轮询 `/exchange`，异常或取消自动关窗并通知 `/cancel`。
 * 3. SSE（服务端推送流）解析（`readHostedEvents`）：按空行切分事件帧，逐条核对 `requestId`、连续序号 `sequence` 与 `accepted`/`progress`/`decision`/`done`/`error` 状态机顺序。
 * 4. 托管推理入口（`chooseHosted`）：带随机 `requestId` 与 22 秒超时发起流式请求，分类处理 401 失效、429 繁忙与 422 脱敏拒收并透传进度回调。
 * 约束边界：全部请求禁用 Cookie（浏览器登录凭证）与重定向，弹窗前核对授权地址归属 `hostedOrigin`；SSE 缓冲上限 196,608 字节且 `finally` 必释锁，401 清理前核对令牌一致防误删新会话，登出诊断立即本地生效。
 */
import { browser } from 'wxt/browser';
import { hostedAuthPath, hostedErrors, hostedGuidePath, hostedOrigin, hostedProgress, isHostedSecret } from '@webguide/shared/hosted';
import type { HostedError, HostedProgress } from '@webguide/shared/hosted';
import type { GuideRequest } from '@webguide/shared/guide-protocol';
import { traceAuthPath } from '@webguide/shared/navigation-trace';

export const hostedSessionKey = 'webguide-hosted-session';
export const traceSessionKey = 'webguide-trace-session';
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

async function loadExtensionSession(key: string): Promise<HostedSession | undefined> {
  const session = (await browser.storage.session.get(key))[key] as HostedSession | undefined;
  return session && isHostedSecret(session.accessToken) && session.expiresAt > Date.now() ? session : undefined;
}

export const loadHostedSession = () => loadExtensionSession(hostedSessionKey);
export const loadTraceSession = () => loadExtensionSession(traceSessionKey);
export const signInHosted = (signal: AbortSignal) => signInExtension(signal, hostedAuthPath, hostedSessionKey);
export const signInTrace = (signal: AbortSignal) => signInExtension(signal, traceAuthPath, traceSessionKey);

async function signInExtension(cancel: AbortSignal, path: string, key: string) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(5 * 60_000)]);
  const verifier = urlBase64(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = urlBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const opened = await post(path + '/begin', { challenge }, signal);
  if (!opened.ok) throw new Error('暂时无法开启 GitHub 登录。');
  const { loginId, authorizeUrl } = await opened.json() as { loginId?: unknown; authorizeUrl?: unknown };
  if (!isHostedSecret(loginId) || authorizeUrl !== `${hostedOrigin}${path}/authorize?login=${loginId}`) {
    throw new Error('托管服务返回了无效的登录地址。');
  }
  const proof = { loginId, verifier };
  let redeemed = false;
  let windowId: number | undefined;
  const popupClosed = new AbortController();
  const activeSignal = AbortSignal.any([signal, popupClosed.signal]);
  const onWindowRemoved = (closedId: number) => {
    if (windowId !== undefined && closedId === windowId) {
      windowId = undefined;
      popupClosed.abort(new Error('登录窗口已关闭，可以重新登录。'));
    }
  };
  browser.windows.onRemoved?.addListener(onWindowRemoved);
  try {
    // 单独开窗，原来的浮窗保持在当前标签，登录期间还能显示状态和取消按钮。
    const popup = await browser.windows.create({ url: 'about:blank', type: 'popup', width: 760, height: 740 });
    windowId = popup?.id;
    if (windowId === undefined) throw new Error('无法打开 GitHub 登录窗口。');
    const [tab] = await browser.tabs.query({ windowId });
    if (tab?.id === undefined) throw new Error('无法打开 GitHub 登录页面。');
    activeSignal.throwIfAborted();
    await browser.tabs.update(tab.id, { url: authorizeUrl });
    while (!activeSignal.aborted) {
      const response = await post(path + '/exchange', proof, activeSignal);
      if (response.status === 202 || response.status === 429) {
        const delay = Number(response.headers.get('retry-after')) || 3;
        await wait(Math.min(60, Math.max(3, delay)) * 1000, activeSignal);
        continue;
      }
      if (response.status === 403) throw new Error('此 GitHub 账号暂未开通。');
      if (!response.ok) throw new Error('登录已失效，请重新登录。');
      const session = await response.json() as HostedSession;
      if (!isHostedSecret(session.accessToken) || !Number.isSafeInteger(session.expiresAt) || session.expiresAt <= Date.now()) {
        throw new Error('托管服务返回了无效的会话。');
      }
      activeSignal.throwIfAborted();
      await browser.storage.session.set({ [key]: { accessToken: session.accessToken, expiresAt: session.expiresAt } });
      redeemed = true;
      return;
    }
    activeSignal.throwIfAborted();
  } catch (error) {
    if (popupClosed.signal.aborted && !signal.aborted) throw new Error('登录窗口已关闭，可以重新登录。');
    throw error;
  } finally {
    browser.windows.onRemoved?.removeListener(onWindowRemoved);
    if (!redeemed) void post(path + '/cancel', proof, AbortSignal.timeout(3_000)).catch(() => {});
    if (windowId !== undefined) await browser.windows.remove(windowId).catch(() => {});
  }
}

export const signOutHosted = () => signOutExtension(hostedAuthPath, hostedSessionKey);
export async function signOutTrace() {
  const session = await loadTraceSession();
  // 关闭上传立即在本机生效。服务端会话失败时仍按原期限过期。
  await browser.storage.session.remove(traceSessionKey);
  if (session) void post(traceAuthPath + '/logout', {}, AbortSignal.timeout(4_000), session.accessToken).catch(() => {});
}

async function signOutExtension(path: string, key: string) {
  const session = await loadExtensionSession(key);
  if (!session) return;
  const response = await post(path + '/logout', {}, AbortSignal.timeout(4_000), session.accessToken);
  if (!response.ok) throw new Error('退出失败，请稍后重试。');
  const current = await loadExtensionSession(key);
  if (current?.accessToken === session.accessToken) await browser.storage.session.remove(key);
}

async function readHostedEvents(stream: ReadableStream<Uint8Array>, requestId: string,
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
  allowOpenPage: boolean; onProgress?: (stage: HostedProgress) => void; onRequestId?: (id: string) => void }) {
  const session = await loadHostedSession();
  if (!session) throw new HostedAuthenticationError('请先在模型设置中登录托管服务。');
  const requestId = crypto.randomUUID();
  const { useExperience, allowOpenPage, onProgress } = options;
  const response = await post(hostedGuidePath, { requestId, guide: input, useExperience, allowOpenPage }, signal, session.accessToken);
  if (response.status === 401) {
    const current = await loadHostedSession();
    if (current?.accessToken === session.accessToken) await browser.storage.session.remove(hostedSessionKey);
    throw new HostedAuthenticationError('托管登录已失效，请重新登录。');
  }
  if (response.status === 429) throw new Error(errorText.capacity);
  if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
    throw new Error(response.status === 422 ? '脱敏后无法核对目标，请换成简短描述。' : errorText.unavailable);
  }
  options.onRequestId?.(requestId);
  return await readHostedEvents(response.body, requestId, onProgress);
}
