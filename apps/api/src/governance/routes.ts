import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isExperienceKey } from '@webguide/shared/arrival-hint';
import { isExperienceSite, parseSharedExperience } from '@webguide/shared/shared-lookup';
import type { GovernedCatalog } from './catalog.js';
import type { ReleaseAction } from './catalog.js';
import { GovernanceError } from './catalog.js';
import type { createGovernanceOutcomes } from './outcomes.js';
import type { AdmitWrite } from './rate-limit.js';
import type { createHostedService } from '../hosted/service.js';
import { consoleApi } from '@webguide/shared/console';
import { consoleAccess } from '../console/routes.js';
import { consolePageSize, directoryConflicts } from '../console/read-model.js';
import type { ConsoleService } from '../console/service.js';

export const governancePath = '/api/v2/experience';
const adminPath = '/api/v2/admin/experience';
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
type Operator = { token: string; actor: string };
export type GovernanceService = { catalog: GovernedCatalog; outcomes: ReturnType<typeof createGovernanceOutcomes>;
  operator?: Operator; admitWrite?: AdmitWrite; trustProxy?: boolean; hosted?: ReturnType<typeof createHostedService>;
  console?: ConsoleService; close(): Promise<void> };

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

function releaseInput(body: Record<string, unknown>) {
  const { action, expectedGeneration } = body;
  if (typeof expectedGeneration !== 'number' || !Number.isSafeInteger(expectedGeneration) || expectedGeneration < 0) {
    throw new GovernanceError(400, '请提供当前的目录世代。');
  }
  const site = siteOf(body.site);
  let command: ReleaseAction;
  if (action === 'publish' && uuid(body.candidateId)) command = { action, candidateId: body.candidateId };
  else if (action === 'rollback' && uuid(body.releaseId)) command = { action, releaseId: body.releaseId };
  else if ((action === 'pause' || action === 'restore') && isExperienceKey(body.experienceId)) command = { action, experienceId: body.experienceId };
  else throw new GovernanceError(400, '请选择有效的发布、停用、恢复或回滚操作。');
  return { site, expectedGeneration, command };
}

function pageOffset(query: Record<string, unknown>) {
  if (query.page === undefined) return 0;
  if (typeof query.page !== 'string' || !/^[1-9]\d{0,3}$/.test(query.page)) throw new GovernanceError(400, '页码格式不正确。');
  return (Number(query.page) - 1) * consolePageSize;
}

function adminHandlers(admin: FastifyInstance, catalog: GovernedCatalog, actorFor: (request: FastifyRequest) => string, web?: ConsoleService) {
  admin.get('/candidates', request => {
    const query = object(request.query);
    return catalog.candidates(siteOf(query.site), web ? pageOffset(query) : undefined, web ? consolePageSize : undefined);
  });
  admin.get('/releases', request => {
    const query = object(request.query);
    return catalog.history(siteOf(query.site), web ? pageOffset(query) : undefined, web ? consolePageSize : undefined);
  });
  admin.post('/review', { bodyLimit: 2048 }, request => {
    const body = object(request.body);
    const { candidateId, status } = body;
    if (!uuid(candidateId) || (status !== 'approved' && status !== 'rejected')) throw new GovernanceError(400, '请选择候选编号与审核结果。');
    return catalog.review(siteOf(body.site), candidateId, status, actorFor(request), reasonFor(body));
  });
  admin.post('/releases', { bodyLimit: 2048 }, request => {
    const body = object(request.body);
    const { site, expectedGeneration, command } = releaseInput(body);
    return catalog.release(site, expectedGeneration, command, actorFor(request), reasonFor(body));
  });
  if (!web) return;
  admin.get('/sites', request => {
    const { after } = object(request.query);
    return web.reads.sites(after === undefined ? '' : siteOf(after));
  });
  admin.get('/site', async request => {
    const query = object(request.query);
    const site = siteOf(query.site);
    const [snapshot, trends, paused] = await Promise.all([catalog.read(site), web.reads.trends(site), web.reads.paused(site, pageOffset(query))]);
    return { ...snapshot, ...trends, paused, conflicts: directoryConflicts(snapshot.entries) };
  });
  admin.post('/preview', { bodyLimit: 2048 }, request => {
    const { site, expectedGeneration, command } = releaseInput(object(request.body));
    return catalog.preview(site, expectedGeneration, command);
  });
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

    // 命令行入口继续只在容器内使用。公网由 Caddy 转发到仅接收 Web 会话的入口。
    await routes.register(async admin => {
      admin.addHook('onRequest', (request, reply, next) => {
        if (!admitsOperator(request, service.operator)) { void reply.code(401).send({ error: '需要维护权限。' }); return; }
        next();
      });
      adminHandlers(admin, service.catalog, () => service.operator!.actor);
    }, { prefix: adminPath });
    const web = service.console;
    if (web) await routes.register(async admin => {
      const actors = new WeakMap<FastifyRequest, string>();
      admin.addHook('onRequest', async (request, reply) => {
        const reads = request.method === 'GET' || request.method === 'HEAD';
        const review = request.routeOptions.url?.endsWith('/review');
        const current = await consoleAccess(request, reply, web, reads ? ['maintainer', 'admin'] : review ? ['maintainer'] : ['admin']);
        if (current) actors.set(request, 'github:' + current.githubId);
      });
      adminHandlers(admin, service.catalog, request => actors.get(request)!, web);
    }, { prefix: consoleApi + '/experience' });
  });
}
