import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { hostedAuthPath, hostedGuidePath, hostedOrigin, isHostedRequestId, isHostedSecret } from '@webguide/shared/hosted';
import type { HostedEvent, HostedEventData } from '@webguide/shared/hosted';
import { isGuideRequest } from '@webguide/shared/guide-protocol';
import { isExtensionOrigin } from '../config.js';
import { GovernanceError } from '../governance/catalog.js';
import { HostedCallError } from './gateway.js';
import { oauthCookie } from './identity.js';
import { prepareHostedObservation } from './privacy.js';
import type { createHostedService } from './service.js';
import { cookieFlags as cookieOptions, readCookie, sameSecret } from './github-oauth.js';
import { webOAuthCookie, webSessionMs } from '../console/identity.js';
import { consoleLoginResult } from '../console/routes.js';
import type { ConsoleService } from '../console/service.js';
import { isTraceBatch, traceAuthPath, traceBatchPath } from '@webguide/shared/navigation-trace';
import { TraceConflict } from '../trace/store.js';

type HostedService = ReturnType<typeof createHostedService>;
type ExtensionLogin = Pick<HostedService, 'identity' | 'admitLogin' | 'admitPoll'>;
const traceCookie = '__Host-wg-trace-oauth';
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : {};

function allowOrigin(request: FastifyRequest, reply: FastifyReply) {
  const origin = request.headers.origin;
  if (!origin) return true;
  if (origin !== hostedOrigin && !isExtensionOrigin(origin)) return false;
  reply.header('access-control-allow-origin', origin).header('vary', 'origin');
  return true;
}

function browserResult(reply: FastifyReply, success: boolean, cookie = oauthCookie) {
  // 回调页只显示结果，不从地址、GitHub 用户名或上游错误拼接 HTML。
  const text = success ? '登录成功。回到 WebGuide AI 继续。' : '无法完成登录。请确认所选账号有权使用此功能，再从扩展重试。';
  return reply.header('set-cookie', cookie + '=; Max-Age=0' + cookieOptions)
    .header('content-security-policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'")
    .header('referrer-policy', 'no-referrer').type('text/html; charset=utf-8')
    .code(success ? 200 : 403).send(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>WebGuide AI</title><h1>WebGuide AI</h1><p>${text}</p></html>`);
}

// GitHub 只有一个回调地址。靠各自的短效 Cookie 和一次性 state 识别原登录流程。
export function registerGitHubCallback(app: FastifyInstance, hosted?: HostedService, console?: ConsoleService) {
  if (!hosted && !console) return;
  app.get(hostedAuthPath + '/callback', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    if (!allowOrigin(request, reply)) return reply.code(403).send({ error: '来源无效。' });
    const { state, code } = object(request.query);
    const web = readCookie(request.headers.cookie, webOAuthCookie);
    const extension = readCookie(request.headers.cookie, oauthCookie);
    const trace = readCookie(request.headers.cookie, traceCookie);
    const authorization = typeof code === 'string' && /^[\w-]{1,256}$/.test(code) ? code : undefined;
    try {
      if (console && isHostedSecret(state) && isHostedSecret(web) && sameSecret(state, web)) {
        await console.admitLogin(request.ip);
        const session = await console.identity.callback(state, authorization);
        return consoleLoginResult(reply, session, webSessionMs / 1000);
      }
      if (console && isHostedSecret(state) && isHostedSecret(trace) && sameSecret(state, trace)) {
        await console.trace.admitLogin(request.ip);
        return browserResult(reply, await console.trace.identity.callback(state, trace, authorization), traceCookie);
      }
      if (hosted) {
        await hosted.admitLogin(request.ip);
        const allowed = isHostedSecret(state) && isHostedSecret(extension) && await hosted.identity.callback(state, extension, authorization);
        return browserResult(reply, allowed);
      }
      return reply.code(403).send({ error: '登录已失效，请重新开始。' });
    } catch (error) {
      return reply.code(error instanceof GovernanceError ? error.statusCode : 503).send({ error: '暂时无法完成登录。' });
    }
  });
}

function extensionRoutes(app: FastifyInstance, register: (routes: FastifyInstance) => void) {
  void app.register(async routes => {
    routes.addHook('onRequest', async (request, reply) => {
      reply.header('cache-control', 'no-store');
      if (!allowOrigin(request, reply)) return reply.code(403).send({ error: '来源无效。' });
    });
    routes.setErrorHandler((error, _request, reply) => {
      if (error instanceof GovernanceError) {
        if (error.retryAfter) reply.header('retry-after', error.retryAfter);
        return reply.code(error.statusCode).send({ error: error.message });
      }
      const status = (error as { statusCode?: number }).statusCode;
      return reply.code(status && status < 500 ? status : 503).send({ error: '托管服务暂时无法处理请求。' });
    });

    register(routes);
  });
}

function extensionPreflight(routes: FastifyInstance, path: string) {
  routes.options(path, (_request, reply) => reply.header('access-control-allow-methods', 'POST')
    .header('access-control-allow-headers', 'content-type, authorization').code(204).send());
}

function registerExtensionLogin(routes: FastifyInstance, service: ExtensionLogin, path: string, cookie: string) {
  for (const name of ['begin', 'exchange', 'cancel', 'logout']) extensionPreflight(routes, path + '/' + name);
  routes.post(path + '/begin', { bodyLimit: 512 }, async (request, reply) => {
    await service.admitLogin(request.ip);
    const { challenge } = object(request.body);
    if (!isHostedSecret(challenge)) return reply.code(400).send({ error: '登录校验值无效。' });
    return service.identity.begin(challenge);
  });
  routes.get(path + '/authorize', async (request, reply) => {
    await service.admitLogin(request.ip);
    const { login } = object(request.query);
    const authorization = isHostedSecret(login) && await service.identity.authorize(login);
    if (!authorization) return browserResult(reply, false, cookie);
    return reply.header('set-cookie', `${cookie}=${authorization.state}; Max-Age=300${cookieOptions}`)
      .header('referrer-policy', 'no-referrer').redirect(authorization.redirect);
  });
  routes.post(path + '/exchange', { bodyLimit: 512 }, async (request, reply) => {
    await service.admitPoll(request.ip);
    const { loginId, verifier } = object(request.body);
    if (!isHostedSecret(loginId) || !isHostedSecret(verifier)) return reply.code(400).send({ error: '登录凭据无效。' });
    const result = await service.identity.exchange(loginId, verifier);
    if (result.status === 200) return { accessToken: result.accessToken, expiresAt: result.expiresAt };
    if (result.status === 202) return reply.code(202).send({ status: 'pending' });
    return reply.code(result.status).send({ error: result.status === 403 ? '此 GitHub 账号暂未开通。' : '登录已失效，请重新登录。' });
  });
  routes.post(path + '/cancel', { bodyLimit: 512 }, async (request, reply) => {
    await service.admitLogin(request.ip);
    const { loginId, verifier } = object(request.body);
    if (isHostedSecret(loginId) && isHostedSecret(verifier)) await service.identity.cancel(loginId, verifier);
    return reply.code(204).send();
  });
  routes.post(path + '/logout', async (request, reply) => {
    await service.admitLogin(request.ip);
    const user = await service.identity.authenticate(request.headers.authorization);
    if (user) await service.identity.revoke(user.id);
    return reply.code(204).send();
  });
}

export function registerTraceUploadRoutes(app: FastifyInstance, service: ConsoleService['trace']) {
  extensionRoutes(app, routes => {
    registerExtensionLogin(routes, service, traceAuthPath, traceCookie);
    extensionPreflight(routes, traceBatchPath);
    routes.post(traceBatchPath, { bodyLimit: 16 * 1024 }, async (request, reply) => {
      const owner = await service.identity.authenticate(request.headers.authorization);
      if (!owner) return reply.code(401).send({ error: '诊断连接已失效。' });
      await service.admitBatch(owner.githubId);
      if (!isTraceBatch(request.body)) return reply.code(400).send({ error: '诊断事件字段无效。' });
      try {
        await service.store.store(owner.githubId, request.body);
        return reply.code(204).send();
      } catch (error) {
        if (error instanceof TraceConflict) return reply.code(409).send({ error: '诊断记录与当前会话不匹配。' });
        throw error;
      }
    });
  });
}

export function registerHostedRoutes(app: FastifyInstance, service: HostedService) {
  extensionRoutes(app, routes => {
    registerExtensionLogin(routes, service, hostedAuthPath, oauthCookie);
    extensionPreflight(routes, hostedGuidePath);

    routes.post(hostedGuidePath, { bodyLimit: 96 * 1024 }, async (request, reply) => {
      const user = await service.identity.authenticate(request.headers.authorization);
      if (!user) return reply.code(401).send({ error: '请登录具备托管资格的 GitHub 账号。' });
      await service.admitCall(user.githubId, request.ip);
      const { guide, requestId, useExperience, allowOpenPage, ...extra } = object(request.body);
      if (Object.keys(extra).length || !isHostedRequestId(requestId) || !isGuideRequest(guide)
        || typeof useExperience !== 'boolean' || typeof allowOpenPage !== 'boolean') {
        return reply.code(400).send({ error: '托管请求格式无效。' });
      }
      const sanitized = prepareHostedObservation(guide);
      if (!sanitized) return reply.code(422).send({ error: '脱敏后无法核对目标，请使用简短描述。' });
      if (!await service.meter.begin({ requestId, githubId: user.githubId, nodes: guide.page.nodes.length, reads: guide.reads.length,
        redactions: sanitized.redactions })) return reply.code(409).send({ error: '这次判断已被接收，请重新观察页面。' });
      const free = await service.slot(user.githubId, requestId, service.deadlineMs + 7_000).catch(async error => {
        await service.meter.finish(requestId, 'unavailable', 0).catch(() => {});
        throw error;
      });
      if (!free) {
        await service.meter.finish(requestId, 'capacity', 0);
        return reply.header('retry-after', 3).code(429).send({ error: '托管请求较多，请稍后重试。' });
      }

      const started = performance.now();
      const disconnected = new AbortController();
      const onClose = () => disconnected.abort();
      const deadline = AbortSignal.timeout(service.deadlineMs);
      const signal = AbortSignal.any([disconnected.signal, deadline]);
      const socket = reply.raw;
      socket.once('close', onClose);
      let sequence = 0;
      let result = 'cancelled';
      const emit = (data: HostedEventData) => {
        if (socket.destroyed || socket.writableEnded) return;
        const event: HostedEvent = { ...data, requestId, sequence: ++sequence };
        socket.write(`event: ${event.kind}\ndata: ${JSON.stringify(event)}\n\n`);
      };
      reply.hijack();
      try {
        if (socket.destroyed) disconnected.abort();
        signal.throwIfAborted();
        const origin = reply.getHeader('access-control-allow-origin');
        socket.writeHead(200, { ...(typeof origin === 'string' ? { 'access-control-allow-origin': origin, vary: 'origin' } : {}),
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-store, no-transform' });
        emit({ kind: 'accepted' });
        const decision = await service.guide({ requestId, githubId: user.githubId, request: sanitized.request,
          signal, useExperience, allowOpenPage, report: stage => emit({ kind: 'progress', stage }) });
        signal.throwIfAborted();
        emit({ kind: 'decision', decision });
        emit({ kind: 'done' });
        result = 'ok';
      } catch (error) {
        if (!disconnected.signal.aborted) {
          const code = deadline.aborted ? 'timeout' : error instanceof HostedCallError ? error.code : 'unavailable';
          result = code;
          emit({ kind: 'error', code });
        }
      } finally {
        socket.off('close', onClose);
        if (!socket.writableEnded && !socket.destroyed) socket.end();
        await Promise.allSettled([free(), service.meter.finish(requestId, result, Math.round(performance.now() - started))]);
      }
    });
  });
}
