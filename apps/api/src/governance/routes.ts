import type { FastifyInstance, FastifyRequest } from 'fastify';
import { arrivalHintPath, isExperienceKey } from '@webguide/shared/arrival-hint';
import { experienceEvidencePath, parseExperienceEvidence } from '@webguide/shared/experience-evidence';
import { isExperienceSite, parseSharedExperience } from '@webguide/shared/shared-lookup';
import type { ArrivalHintStore } from './arrival-hints.js';
import { observerFromRequest } from './auto-governance.js';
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
import { asRecord, createMemoryRateLimit, matchBearerToken, replyGovernanceError } from '../http-utils.js';

/**
 * Phase 2 经验治理 HTTP 路由层，涵盖公开读写接口与双轨治理管理接口。
 *
 * 安全隔离设计：
 * 1. **内网 CLI 与公网 Web 双前缀隔离**：
 *    - `/api/v2/admin/experience/*` 仅校验静态 Bearer 令牌，仅供容器内运维 CLI 调用；
 *    - 公网 Caddy 将浏览器发往 `/api/v2/admin/experience/*` 的请求改写为 `/api/v2/console/experience/*`，
 *      强制走 HttpOnly Cookie + CSRF + RBAC 鉴权，从网络层杜绝 CLI 令牌暴露到公网。
 * 2. **职责分离（Separation of Duties）**：
 *    - Web 侧允许 `maintainer` 与 `admin` 读取站点与历史，但审核（`POST /review`）限定 `maintainer`，
 *      发布/停用/恢复/回滚（`POST /releases`、`POST /preview`）限定 `admin`，避免单角色既审又发。
 */

export const governancePath = '/api/v2/experience';
const adminPath = '/api/v2/admin/experience';
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
type Operator = { token: string; actor: string };
export type GovernanceService = { catalog: GovernedCatalog; outcomes: ReturnType<typeof createGovernanceOutcomes>;
  arrivalHints?: ArrivalHintStore; operator?: Operator; admitWrite?: AdmitWrite; trustProxy?: boolean;
  hosted?: ReturnType<typeof createHostedService>; console?: ConsoleService; close(): Promise<void> };

function siteOf(value: unknown): string {
  if (!isExperienceSite(value)) throw new GovernanceError(400, '请选择有效站点。');
  return value;
}

function distribution(body: unknown) {
  const { site, id, versionId, installId } = asRecord(body);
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
    const query = asRecord(request.query);
    return catalog.candidates(siteOf(query.site), web ? pageOffset(query) : undefined, web ? consolePageSize : undefined);
  });
  admin.get('/releases', request => {
    const query = asRecord(request.query);
    return catalog.history(siteOf(query.site), web ? pageOffset(query) : undefined, web ? consolePageSize : undefined);
  });
  admin.post('/review', { bodyLimit: 2048 }, request => {
    const body = asRecord(request.body);
    const { candidateId, status } = body;
    if (!uuid(candidateId) || (status !== 'approved' && status !== 'rejected')) throw new GovernanceError(400, '请选择候选编号与审核结果。');
    return catalog.review(siteOf(body.site), candidateId, status, actorFor(request), reasonFor(body));
  });
  admin.post('/releases', { bodyLimit: 2048 }, request => {
    const body = asRecord(request.body);
    const { site, expectedGeneration, command } = releaseInput(body);
    return catalog.release(site, expectedGeneration, command, actorFor(request), reasonFor(body));
  });
  if (!web) return;
  admin.get('/sites', request => {
    const { after } = asRecord(request.query);
    return web.reads.sites(after === undefined ? '' : siteOf(after));
  });
  admin.get('/site', async request => {
    const query = asRecord(request.query);
    const site = siteOf(query.site);
    const [snapshot, trends, paused] = await Promise.all([catalog.read(site), web.reads.trends(site), web.reads.paused(site, pageOffset(query))]);
    return { ...snapshot, ...trends, paused, conflicts: directoryConflicts(snapshot.entries) };
  });
  admin.post('/preview', { bodyLimit: 2048 }, request => {
    const { site, expectedGeneration, command } = releaseInput(asRecord(request.body));
    return catalog.preview(site, expectedGeneration, command);
  });
}

// 未部署 Redis 时，轻量模式使用进程内分钟窗口兜底。
const writeLimit = () => createMemoryRateLimit(120, '请求过多，请稍后重试。');

/** 注册匿名跨页到达线索的查询与上报路由（MySQL 生产环境自动接入 Redis 限流，单测/E2E 使用内存兜底）。 */
export function registerArrivalHintRoutes(app: FastifyInstance, arrivalHints?: ArrivalHintStore, admitWrite?: AdmitWrite) {
  if (!arrivalHints) return;
  const limitEvidence = createMemoryRateLimit(120, '经验核验结果提交过多。');
  void app.register(async routes => {
    routes.setErrorHandler((error, request, reply) => {
      if (error instanceof GovernanceError) return replyGovernanceError(reply, error);
      const status = (error as { statusCode?: number }).statusCode;
      if (status !== undefined && status < 500) return reply.code(status).send({ error: '请求内容不符合要求。' });
      request.log.error({ code: (error as { code?: string }).code }, '到达线索服务暂时不可用');
      return reply.code(503).send({ error: '到达线索服务暂时不可用。' });
    });

    routes.get(arrivalHintPath, async (request, reply) => {
      const { site, key } = asRecord(request.query);
      if (!isExperienceSite(site) || !isExperienceKey(key)) return reply.code(400).send({ error: '经验查找条件不正确。' });
      return { hint: (await arrivalHints.arrivalHint(site, key)) ?? null };
    });

    routes.post(experienceEvidencePath, {
      bodyLimit: 1024,
      onRequest: async request => {
        if (admitWrite) await admitWrite('arrival', request.ip);
        else limitEvidence();
      },
    }, async (request, reply) => {
      const body = parseExperienceEvidence(request.body);
      if (!body) return reply.code(400).send({ error: '经验核验结果格式不正确。' });
      await arrivalHints.saveEvidence(body);
      return reply.code(204).send();
    });
  });
}

export function registerGovernanceRoutes(app: FastifyInstance, service: GovernanceService) {
  app.addHook('onClose', () => service.close());
  // 封装在独立插件内，使这里的统一错误处理器不影响同级 `/api/v1/guide` 等路由的响应格式。
  void app.register(async routes => {
    routes.setErrorHandler((error, request, reply) => {
      if (error instanceof GovernanceError) return replyGovernanceError(reply, error);
      const status = (error as { statusCode?: number }).statusCode;
      if (status !== undefined && status < 500) return reply.code(status).send({ error: '请求内容不符合要求。' });
      request.log.error({ code: (error as { code?: string }).code }, '经验治理服务暂时不可用');
      return reply.code(503).send({ error: '经验治理服务暂时不可用。' });
    });

    routes.get(governancePath + '/catalog', request => service.catalog.read(siteOf(asRecord(request.query).site)));
    const limitCandidates = writeLimit();
    routes.post(governancePath + '/candidates', { bodyLimit: 8192 }, async (request, reply) => {
      if (service.admitWrite) await service.admitWrite('candidate', request.ip);
      else limitCandidates();
      const entry = parseSharedExperience(request.body);
      if (!entry) throw new GovernanceError(400, '经验格式不正确。');
      const headerInstall = request.headers['x-webguide-install-id'];
      const installId = typeof headerInstall === 'string' && uuid(headerInstall) ? headerInstall : undefined;
      const { id, candidateId, status } = await service.catalog.submit(
        entry, 'public', observerFromRequest(request.ip, installId),
      );
      return reply.code(202).send({ id, candidateId, status });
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
      const { credential, outcome } = asRecord(request.body);
      if (!isExperienceKey(credential) || (outcome !== 'matched' && outcome !== 'mismatch')) {
        throw new GovernanceError(400, '经验核验结果无效。');
      }
      await service.outcomes.record({ ...distribution(request.body), credential, outcome });
      return reply.code(204).send();
    });

    // 命令行入口只在容器内通过静态令牌使用；公网流量由 Caddy 改写到下方仅接受 Web 会话的前缀。
    await routes.register(async admin => {
      admin.addHook('onRequest', (request, reply, next) => {
        if (!service.operator || !matchBearerToken(request.headers.authorization, service.operator.token)) {
          void reply.code(401).send({ error: '需要维护权限。' });
          return;
        }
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
        // 职责分离：只读放行维护者与管理员；审核候选仅限 maintainer；预览/发布/停用/回滚仅限 admin。
        const current = await consoleAccess(request, reply, web, reads ? ['maintainer', 'admin'] : review ? ['maintainer'] : ['admin']);
        if (current) actors.set(request, 'github:' + current.githubId);
      });
      adminHandlers(admin, service.catalog, request => actors.get(request)!, web);
    }, { prefix: consoleApi + '/experience' });
  });
}
