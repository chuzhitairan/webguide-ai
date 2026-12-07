import { timingSafeEqual } from 'node:crypto';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isExtensionOrigin } from './config.js';
import { experienceForSite } from './experience.js';
import { isGuideRequest } from './guide-protocol.js';
import { ModelRequestError, validateDecision } from './guide.js';
import type { GuideService, ModelFailure } from './guide.js';
import { parseTrialRecord, parseTrialSnapshot, trialRecordPath, trialTraceLimits } from './trial-record.js';
import type { TrialStore } from './trial-store.js';
import { isExperienceSite, parseSharedExperience, sharedLookupLegacyVersion, sharedLookupPath, sharedLookupSite,
  sharedLookupVersion } from './shared-lookup.js';
import type { SharedLookupStore } from './shared-lookup-store.js';

const guidePath = '/api/v1/guide';
// 比扩展的 15 秒多留一点时间。收到浏览器断开通知时会立即中止上游。
const guideTimeoutMs = 18_000;

type GuideOutcome = ModelFailure
  | { outcome: 'ok' | 'decision-rejected' | 'client-disconnected' | 'service-deadline' | 'service-error' };
type GuideDiagnostic = GuideOutcome & { elapsedMs: number; experienceVersion?: string; experienceEntries?: string[] };

function allowOrigin(request: FastifyRequest, reply: FastifyReply, service: GuideService): boolean {
  const { host, origin } = request.headers;
  if (!/^(127\.0\.0\.1|localhost)(?::\d{1,5})?$/i.test(host ?? '') || !isExtensionOrigin(origin)
    || (service.origins.length > 0 && !service.origins.includes(origin))) return false;
  reply.header('Access-Control-Allow-Origin', origin).header('Vary', 'Origin');
  return true;
}

function hasToken(authorization: string | undefined, token: string): boolean {
  if (!token || !authorization) return false;
  const received = Buffer.from(authorization);
  const expected = Buffer.from('Bearer ' + token);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

// 将建服务和监听端口分开，测试可以直接向服务发请求。
export function createApp(service?: GuideService, report?: (diagnostic: GuideDiagnostic) => void,
  trials?: TrialStore, sharedLookups?: SharedLookupStore): FastifyInstance {
  const app = Fastify();
  app.get('/health', async () => ({ status: 'ok' }));

  if (sharedLookups) {
    app.addHook('onClose', async () => sharedLookups.close());
    app.get(sharedLookupPath, async (request, reply) => {
      const { site, version } = request.query as { site?: string; version?: string };
      const legacy = version === String(sharedLookupLegacyVersion) && site === sharedLookupSite;
      if (!isExperienceSite(site) || (!legacy && version !== String(sharedLookupVersion))) {
        return reply.code(400).send({ error: '站点或经验目录版本不受支持。' });
      }
      const entries = sharedLookups.list(site);
      return { version: legacy ? sharedLookupLegacyVersion : sharedLookupVersion, site, entries: legacy
        ? entries.filter(entry => !('kind' in entry) && entry.panel.role === 'table'
          && entry.panel.label.split(' / ').length >= 2 && entry.panel.label.split(' / ').every(label =>
            /^[\p{L}\p{N}][\p{L}\p{N} -]*(?: ×[2-9]\d*)?$/u.test(label) && label === label.trim()))
        : entries };
    });
    let minute = -1;
    let submissions = 0;
    app.post(sharedLookupPath, { bodyLimit: 4_096, onRequest: async (_request, reply) => {
      const current = Math.floor(Date.now() / 60_000);
      if (minute !== current) { minute = current; submissions = 0; }
      if (++submissions > 120) return reply.code(429).send({ error: '经验提交过多。' });
    } }, async (request, reply) => {
      const experience = parseSharedExperience(request.body);
      if (!experience) return reply.code(400).send({ error: '经验格式不正确。' });
      return { id: sharedLookups.save(experience) };
    });
  }

  if (trials) {
    app.addHook('onClose', async () => trials.close());
    // 组内试用接口允许直接写入，每分钟最多接收 600 次，读取仍走服务器 SQLite。
    let minute = -1;
    let writes = 0;
    app.post(trialRecordPath, {
      bodyLimit: trialTraceLimits.bytes,
      onRequest: async (_request, reply) => {
        const current = Math.floor(Date.now() / 60_000);
        if (minute !== current) { minute = current; writes = 0; }
        if (++writes > 600) return reply.code(429).send({ error: '试用记录请求过多。' });
      },
    }, async (request, reply) => {
      const snapshot = parseTrialSnapshot(request.body);
      if (snapshot) {
        trials.saveProgress(snapshot);
        return { id: snapshot.id };
      }
      const record = parseTrialRecord(request.body);
      if (!record) return reply.code(400).send({ error: '试用记录格式不正确。' });
      const saved = trials.save(record);
      if (saved === 'conflict') return reply.code(409).send({ error: '试用记录编号已被使用。' });
      return reply.code(saved === 'created' ? 201 : 200).send({ id: record.id });
    });
  }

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
      if (!hasToken(request.headers.authorization, service.token)) {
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

    const disconnect = new AbortController();
    const abort = () => disconnect.abort();
    // 请求体已读完后浏览器仍可能取消等待。监听响应关闭以中止上游。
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
