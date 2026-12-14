import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isExtensionOrigin } from './config.js';
import { experienceForSite } from '@webguide/shared/experience-catalog';
import type { ExperienceCatalog } from '@webguide/shared/experience-catalog';
import { isGuideRequest } from '@webguide/shared/guide-protocol';
import { ModelRequestError } from '@webguide/model-client/guide';
import type { ModelFailure, ModelGuide } from '@webguide/model-client/guide';
import { validateDecision } from '@webguide/shared/decision';
import type { ExperienceEvidenceStore } from './legacy/experience-evidence-store.js';
import type { SharedLookupStore } from './legacy/shared-lookup-store.js';
import { registerExperienceRoutes } from './legacy/experience-routes.js';
import { registerGovernanceRoutes } from './governance/routes.js';
import type { GovernanceService } from './governance/routes.js';
import { registerGitHubCallback, registerHostedRoutes, registerTraceUploadRoutes } from './hosted/routes.js';
import { registerConsoleRoutes } from './console/routes.js';
import { matchBearerToken } from './http-utils.js';

/**
 * Fastify 应用装配工厂（将建实例与监听端口分离，便于测试直接 `app.inject()`）。
 *
 * 路由挂载矩阵（全部按依赖是否配置按需挂载）：
 * - `/health`：存活探针，始终开启。
 * - `/api/v1/experience/*`、`/api/v1/trial-records`：旧版兼容层（SQLite 或透明桥接到治理目录）。
 * - `/api/v2/experience/*`、`/api/v2/admin/experience/*`：Phase 2 经验治理公开/运维接口。
 * - `/api/v2/hosted/*`：Phase 2 邀请制托管登录与 SSE 引导网关。
 * - `/api/v2/console/*`、`/api/v2/trace/*`：Phase 3 Web 控制台与扩展诊断上传接口。
 * - `/api/v2/hosted/auth/callback`：统一 GitHub OAuth 回调，按短效 Cookie 区分 3 条登录流。
 * - `/api/v1/guide`：本机直连代理接口，仅允许回环地址上的授权扩展调用。
 */

export interface GuideService {
  token: string;
  origins: string[];
  catalog?: ExperienceCatalog;
  decide: ModelGuide;
}

const guidePath = '/api/v1/guide';
// 比扩展的 15 秒多留一点时间。收到浏览器断开通知时会立即中止上游。
const guideTimeoutMs = 18_000;

type GuideOutcome = ModelFailure
  | { outcome: 'ok' | 'decision-rejected' | 'client-disconnected' | 'service-deadline' | 'service-error' };
type GuideDiagnostic = GuideOutcome & { elapsedMs: number; experienceVersion?: string; experienceEntries?: string[] };

/**
 * 校验本机 `/api/v1/guide` 的请求来源：
 * 1. Host 必须是 `127.0.0.1` 或 `localhost`，防止恶意网页利用 DNS Rebinding 访问本机代理；
 * 2. Origin 必须是合法 `chrome-extension://<32位ID>`，且在白名单（若配置）内。
 */
function allowOrigin(request: FastifyRequest, reply: FastifyReply, service: GuideService): boolean {
  const { host, origin } = request.headers;
  if (!/^(127\.0\.0\.1|localhost)(?::\d{1,5})?$/i.test(host ?? '') || !isExtensionOrigin(origin)
    || (service.origins.length > 0 && !service.origins.includes(origin))) return false;
  reply.header('Access-Control-Allow-Origin', origin).header('Vary', 'Origin');
  return true;
}

// 将建服务和监听端口分开，测试可以直接向服务发请求。
export function createApp(service?: GuideService, report?: (diagnostic: GuideDiagnostic) => void,
  evidence?: ExperienceEvidenceStore, sharedLookups?: SharedLookupStore, governance?: GovernanceService): FastifyInstance {
  // 生产环境前置单层 Caddy 反代：`hop === 0` 表示只信任最外层代理写入的客户端 IP，防止伪造 X-Forwarded-For 绕过限流。
  const app = Fastify({ trustProxy: governance?.trustProxy ? (_address, hop) => hop === 0 : false });
  app.get('/health', async () => ({ status: 'ok' }));

  // 按模块配置装配路由矩阵，未启用的子系统不暴露端点。
  registerExperienceRoutes(app, sharedLookups, evidence, governance?.catalog, governance?.admitWrite);
  if (governance) registerGovernanceRoutes(app, governance);
  if (governance?.hosted) registerHostedRoutes(app, governance.hosted);
  if (governance?.console) {
    registerConsoleRoutes(app, governance.console);
    registerTraceUploadRoutes(app, governance.console.trace);
  }
  registerGitHubCallback(app, governance?.hosted, governance?.console);

  app.options(guidePath, (request, reply) => {
    if (!service || !allowOrigin(request, reply, service)) {
      return reply.code(403).send({ error: '本机服务未允许此扩展来源。' });
    }
    return reply.header('Access-Control-Allow-Methods', 'POST')
      .header('Access-Control-Allow-Headers', 'Content-Type, Authorization').code(204).send();
  });

  app.post(guidePath, {
    bodyLimit: 96 * 1024,
    onRequest: async (request, reply) => {
      if (!service) return reply.code(503).send({ error: '本机服务还没有配置导航模型和访问令牌。' });
      if (!allowOrigin(request, reply, service)) {
        return reply.code(403).send({ error: '本机服务未允许此扩展来源。' });
      }
      if (!matchBearerToken(request.headers.authorization, service.token)) {
        return reply.code(401).send({ error: '本机访问令牌不正确。' });
      }
    },
    errorHandler: (error, _request, reply) => {
      const status = error.statusCode ?? 500;
      const message = status === 413 ? '引导请求超过大小上限。'
        : status < 500 ? '引导请求格式不正确。' : '本机服务处理引导请求失败。';
      return reply.code(status).send({ error: message });
    },
  }, async (request, reply) => {
    if (!service) return reply.code(503).send({ error: '本机服务还没有配置导航模型和访问令牌。' });
    if (!isGuideRequest(request.body)) return reply.code(400).send({ error: '引导请求中的证据格式不正确。' });

    // 把“浏览器主动断开”和“服务端 18 秒总超时”合成为同一个 AbortSignal 传给上游模型请求。
    const disconnect = new AbortController();
    const abort = () => disconnect.abort();
    // 请求体已读完后浏览器仍可能取消等待。监听底层响应流关闭以立即中止上游。
    reply.raw.once('close', abort);
    const deadline = AbortSignal.timeout(guideTimeoutMs);
    const signal = AbortSignal.any([disconnect.signal, deadline]);
    const started = performance.now();
    const experience = experienceForSite(service.catalog, request.body.page.site);
    const experienceDiagnostic = service.catalog && {
      experienceVersion: service.catalog.version,
      experienceEntries: experience.map(entry => `${entry.id}@${entry.revision}`),
    };
    const record = (outcome: GuideOutcome) => report?.({ ...outcome, ...experienceDiagnostic,
      elapsedMs: Math.round(performance.now() - started) });
    let onAbort: (() => void) | undefined;
    try {
      if (reply.raw.destroyed) disconnect.abort();
      signal.throwIfAborted();
      const cancelled = new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
      });
      const result = await Promise.race([service.decide(request.body, signal, experience), cancelled]);
      signal.throwIfAborted();
      const decision = validateDecision(result, request.body);
      if (decision) {
        record({ outcome: 'ok' });
        return decision;
      }
      record({ outcome: 'decision-rejected' });
      return reply.code(502).send({ error: '模型没有返回可用的引导决定，请重试。' });
    } catch (error) {
      if (disconnect.signal.aborted) {
        record({ outcome: 'client-disconnected' });
        // 连接已由客户端关闭，调用 reply.hijack() 接管生命周期，阻止 Fastify 继续往已关闭的 socket 写响应。
        return reply.hijack();
      }
      if (deadline.aborted) {
        record({ outcome: 'service-deadline' });
        return reply.code(504).send({ error: '模型判断超时，请重试。' });
      }
      const failure = error instanceof ModelRequestError ? error.failure : { outcome: 'service-error' as const };
      record(failure);
      if (failure.outcome === 'model-empty' || failure.outcome === 'model-json' || failure.outcome === 'model-truncated') {
        return reply.code(502).send({ error: '模型没有返回可用的引导决定，请重试。' });
      }
      return reply.code(502).send({ error: '本机服务暂时无法调用模型，请重试。' });
    } finally {
      if (onAbort) signal.removeEventListener('abort', onAbort);
      reply.raw.off('close', abort);
    }
  });

  return app;
}
