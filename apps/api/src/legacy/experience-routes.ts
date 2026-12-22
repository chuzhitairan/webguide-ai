import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { arrivalHintPath, isExperienceKey } from '@webguide/shared/arrival-hint';
import { experienceEvidencePath, parseExperienceEvidence } from '@webguide/shared/experience-evidence';
import { isExperienceSite } from '@webguide/shared/shared-lookup';
import type { ExperienceEvidenceStore } from './experience-evidence-store.js';
import { GovernanceError } from '../governance/catalog.js';
import { createMemoryRateLimit, replyGovernanceError } from '../http-utils.js';

/**
 * 到达线索（Arrival Hint）HTTP 路由。
 * 共享经验目录与核验已全部升级到 Phase 2 的 `/api/v2/experience/*`，
 * 此处仅保留匿名到达区域线索的查询与上报接口。
 */

/** 将单机进程内限流器包装为 Fastify onRequest 钩子，在解析请求体之前拦截超限写入。 */
function limitWritesPerMinute(limit: number, message: string) {
  const check = createMemoryRateLimit(limit, message);
  return async (_request: FastifyRequest, reply: FastifyReply) => {
    try {
      check();
    } catch (error) {
      if (error instanceof GovernanceError) return replyGovernanceError(reply, error);
      throw error;
    }
  };
}

export function registerExperienceRoutes(app: FastifyInstance, evidence?: ExperienceEvidenceStore) {
  if (!evidence) return;
  app.addHook('onClose', async () => evidence.close());
  app.get(arrivalHintPath, async (request, reply) => {
    const { site, key } = request.query as { site?: unknown; key?: unknown };
    if (!isExperienceSite(site) || !isExperienceKey(key)) return reply.code(400).send({ error: '经验查找条件不正确。' });
    return { hint: evidence.arrivalHint(site, key) ?? null };
  });
  app.post(experienceEvidencePath, {
    bodyLimit: 1024,
    onRequest: limitWritesPerMinute(120, '经验核验结果提交过多。'),
  }, async (request, reply) => {
    const body = parseExperienceEvidence(request.body);
    if (!body) return reply.code(400).send({ error: '经验核验结果格式不正确。' });
    evidence.saveEvidence(body);
    return reply.code(204).send();
  });
}
