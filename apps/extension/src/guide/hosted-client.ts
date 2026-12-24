/**
 * 【它是干什么的】
 * 扩展端对接「WebGuide 托管网关」与「诊断日志服务」的认证和流式通信客户端。它负责让用户通过 GitHub
 * 安全登录并保存短期登录态，以及在托管模式下接收后端实时推送的引导进度和最终决策。
 *
 * 【上下游关系】
 * - 上游：`model-client.ts` 调用 `chooseHosted` 发起托管推理；`controller.ts` 和 `trace-recorder.ts` 读取登录态；设置页触发登录/退出函数。
 * - 下游：调用 `browser.storage.session`（浏览器关闭即清空的临时存储）与弹窗标签 API（浏览器窗口接口），并经 HTTP/SSE（服务器事件流）连接托管后端。
 *
 * 【文件内部主要干哪几件事】
 * 1. 双套会话管理（`loadHostedSession` / `loadTraceSession`）：分别读写「托管引导」和「诊断轨迹」两份独立会话，
 *    每次读取都会校验通行证（Token）格式合法且尚未过期。
 * 2. GitHub PKCE（防授权码被截获的一次性校验机制）弹窗登录与登出（`signInHosted` / `signInTrace` / `signOutHosted` / `signOutTrace`）：
 *    生成随机校验码和 SHA-256（不可逆哈希摘要）挑战值，用独立小窗打开授权页并轮询 `/exchange` 换取会话，取消或超时自动关窗并通知 `/cancel`。
 * 3. SSE 流式事件解析（`readHostedEvents`）：持续解码服务器推送的数据块，按 `\n\n` 切分事件帧，逐条核对 `requestId`、
 *    连续序号 `sequence` 和状态机顺序（`accepted` → `progress` → `decision` → `done`/`error`）。
 * 4. 托管推理入口（`chooseHosted`）：生成随机 `requestId`、套上 22 秒总超时向托管接口发请求，处理 401 失效/429 繁忙/422 脱敏拒收并透传阶段进度。
 *
 * 【关键防坑与边界】
 * - 通信与登录安全：所有请求不携带浏览器 Cookie（登录状态凭证，`credentials: 'omit'`）且禁用自动重定向（`redirect: 'error'`）；
 *   弹窗前严格核对授权地址必须属于官方 `hostedOrigin` 且匹配当前 `loginId`；关闭诊断上传时立刻清除本机会话，不依赖远端登出结果。
 * - 流式与并发边界：SSE 文本缓冲上限 196,608 字节防撑爆内存，并在 `finally` 中释放流锁；遇 401 删除会话前先比对当前通行证是否一致，避免误删用户刚重新登录的新会话。
 */
import { browser } from 'wxt/browser';
import { hostedAuthPath, hostedErrors, hostedGuidePath, hostedOrigin, hostedProgress, isHostedSecret } from '@webguide/shared/hosted';
import type { HostedError, HostedProgress } from '@webguide/shared/hosted';
import type { GuideRequest } from '@webguide/shared/guide-protocol';
import { traceAuthPath } from '@webguide/shared/navigation-trace';

export const hostedSessionKey = 'webguide-hosted-session';
const traceSessionKey = 'webguide-trace-session';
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
      const response = await post(path + '/exchange', proof, signal);
      if (response.status === 202 || response.status === 429) {
        const delay = Number(response.headers.get('retry-after')) || 3;
        await wait(Math.min(60, Math.max(3, delay)) * 1000, signal);
        continue;
      }
      if (response.status === 403) throw new Error('此 GitHub 账号暂未开通。');
      if (!response.ok) throw new Error('登录已失效，请重新登录。');
      const session = await response.json() as HostedSession;
      if (!isHostedSecret(session.accessToken) || !Number.isSafeInteger(session.expiresAt) || session.expiresAt <= Date.now()) {
        throw new Error('托管服务返回了无效的会话。');
      }
      signal.throwIfAborted();
      await browser.storage.session.set({ [key]: { accessToken: session.accessToken, expiresAt: session.expiresAt } });
      redeemed = true;
      return;
    }
    signal.throwIfAborted();
  } finally {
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
    options.onRequestId?.(requestId);
    return await readHostedEvents(response.body, requestId, onProgress);
  } catch (error) {
    signal.throwIfAborted();
    if (requestSignal.aborted) throw new Error(errorText.timeout);
    throw error;
  }
}
