import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isExperienceKey } from '@webguide/shared/arrival-hint';
import { isExperienceSite, parseSharedExperience } from '@webguide/shared/shared-lookup';
import type { GovernedCatalog } from './catalog.js';
import { GovernanceError } from './catalog.js';
import type { createGovernanceOutcomes } from './outcomes.js';
import type { AdmitWrite } from './rate-limit.js';
import type { createHostedService } from '../hosted/service.js';

export const governancePath = '/api/v2/experience';
const adminPath = '/api/v2/admin/experience';
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
type Operator = { token: string; actor: string };
export type GovernanceService = { catalog: GovernedCatalog; outcomes: ReturnType<typeof createGovernanceOutcomes>;
  operator?: Operator; admitWrite?: AdmitWrite; trustProxy?: boolean; hosted?: ReturnType<typeof createHostedService>; close(): Promise<void> };

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function siteOf(value: unknown): string {
  if (!isExperienceSite(value)) throw new GovernanceError(400, '请选择有效站点。');
  return value;
}

function distribution(body: unknown) {
  const { site, id, versionId, installId } = object(body);
  if (!isExperienceKey(id) || !uuid(versionId) || !uuid(installId)) {
    throw new GovernanceError(400, '分发或安装编号无效。');
  }
  return { site: siteOf(site), id, versionId, installId };
}

function reasonFor(body: Record<string, unknown>) {
  if (typeof body.reason !== 'string' || !body.reason.trim() || body.reason.length > 200) {
    throw new GovernanceError(400, '请填写本次操作的原因，最多 200 字。');
  }
  return body.reason.trim();
}

function admitsOperator(request: FastifyRequest, operator?: Operator) {
  const header = request.headers.authorization;
  if (!operator || !header) return false;
  const actual = Buffer.from(header);
  const expected = Buffer.from('Bearer ' + operator.token);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// 未部署 Redis 时，轻量模式仍可单实例运行。
function writeLimit() {
  let window = -1;
  let requests = 0;
  return () => {
    const minute = Math.floor(Date.now() / 60_000);
    if (minute !== window) { window = minute; requests = 0; }
    if (++requests > 120) throw new GovernanceError(429, '请求过多，请稍后重试。');
  };
}

export function registerGovernanceRoutes(app: FastifyInstance, service: GovernanceService) {
  app.addHook('onClose', () => service.close());
  // 封装在插件内，旧版 API 沿用自己的错误响应。
  void app.register(async routes => {
    routes.setErrorHandler((error, request, reply) => {
      if (error instanceof GovernanceError) {
        if (error.retryAfter) reply.header('retry-after', error.retryAfter);
        return reply.code(error.statusCode).send({ error: error.message });
      }
      const status = (error as { statusCode?: number }).statusCode;
      if (status !== undefined && status < 500) return reply.code(status).send({ error: '请求内容不符合要求。' });
      request.log.error({ code: (error as { code?: string }).code }, '经验治理服务暂时不可用');
      return reply.code(503).send({ error: '经验治理服务暂时不可用。' });
    });

    routes.get(governancePath + '/catalog', request => service.catalog.read(siteOf(object(request.query).site)));
    const limitCandidates = writeLimit();
    routes.post(governancePath + '/candidates', { bodyLimit: 8192 }, async (request, reply) => {
      if (service.admitWrite) await service.admitWrite('candidate', request.ip);
      else limitCandidates();
      const entry = parseSharedExperience(request.body);
      if (!entry) throw new GovernanceError(400, '经验格式不正确。');
      const candidate = await service.catalog.submit(entry, 'public');
      return reply.code(202).send(candidate);
    });
    const limitDistributions = writeLimit();
    routes.post(governancePath + '/distributions', { bodyLimit: 1024 }, async request => {
      if (service.admitWrite) await service.admitWrite('distribution', request.ip);
      else limitDistributions();
      return service.outcomes.issue(distribution(request.body));
    });
    const limitOutcomes = writeLimit();
    routes.post(governancePath + '/outcomes', { bodyLimit: 1024 }, async (request, reply) => {
      if (service.admitWrite) await service.admitWrite('outcome', request.ip);
      else limitOutcomes();
      const { credential, outcome } = object(request.body);
      if (!isExperienceKey(credential) || (outcome !== 'matched' && outcome !== 'mismatch')) {
        throw new GovernanceError(400, '经验核验结果无效。');
      }
      await service.outcomes.record({ ...distribution(request.body), credential, outcome });
      return reply.code(204).send();
    });

    // 维护接口先用于可信网络中的命令行。账号与角色在托管身份模块接入后替换这里。
    await routes.register(async admin => {
      admin.addHook('onRequest', (request, reply, next) => {
        if (!admitsOperator(request, service.operator)) { void reply.code(401).send({ error: '需要维护权限。' }); return; }
        next();
      });
      admin.get('/candidates', request => service.catalog.candidates(siteOf(object(request.query).site)));
      admin.get('/releases', request => service.catalog.history(siteOf(object(request.query).site)));
      admin.post('/review', { bodyLimit: 2048 }, request => {
        const body = object(request.body);
        const { candidateId, status } = body;
        if (!uuid(candidateId) || (status !== 'approved' && status !== 'rejected')) {
          throw new GovernanceError(400, '请选择候选编号与审核结果。');
        }
        return service.catalog.review(siteOf(body.site), candidateId, status, service.operator!.actor, reasonFor(body));
      });
      admin.post('/releases', { bodyLimit: 2048 }, request => {
        const body = object(request.body);
        const { expectedGeneration, action } = body;
        if (typeof expectedGeneration !== 'number' || !Number.isSafeInteger(expectedGeneration) || expectedGeneration < 0) {
          throw new GovernanceError(400, '请提供当前的目录世代。');
        }
        const site = siteOf(body.site);
        const actor = service.operator!.actor;
        const reason = reasonFor(body);
        if (action === 'publish' && uuid(body.candidateId)) {
          return service.catalog.release(site, expectedGeneration, { action, candidateId: body.candidateId }, actor, reason);
        }
        if (action === 'rollback' && uuid(body.releaseId)) {
          return service.catalog.release(site, expectedGeneration, { action, releaseId: body.releaseId }, actor, reason);
        }
        if ((action === 'pause' || action === 'restore') && isExperienceKey(body.experienceId)) {
          return service.catalog.release(site, expectedGeneration, { action, experienceId: body.experienceId }, actor, reason);
        }
        throw new GovernanceError(400, '请选择有效的发布、停用、恢复或回滚操作。');
      });
    }, { prefix: adminPath });
  });
}
