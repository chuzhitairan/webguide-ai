import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { arrivalHintPath, isExperienceKey } from '@webguide/shared/arrival-hint';
import { experienceEvidencePath, parseExperienceEvidence } from '@webguide/shared/experience-evidence';
import {
  isExperienceSite, isLegacyPythonLookup, isSharedInteraction, isSharedNavigation, legacySharedLookupSite, parseSharedExperience, sharedInteractionCapability, sharedLookupLegacyVersion,
  sharedLookupPath, sharedLookupVersion,
} from '@webguide/shared/shared-lookup';
import type { SharedExperience } from '@webguide/shared/shared-lookup';
import type { SharedLookupStore } from './shared-lookup-store.js';
import { parseTrialRecord, parseTrialSnapshot, trialRecordPath, trialTraceLimits } from './trial-record.js';
import type { ExperienceEvidenceStore } from './experience-evidence-store.js';
import type { GovernedCatalog } from '../governance/catalog.js';
import { GovernanceError } from '../governance/catalog.js';
import type { AdmitWrite } from '../governance/rate-limit.js';
import { createMemoryRateLimit, replyGovernanceError } from '../http-utils.js';

/**
 * 旧版 v1 经验目录、到达线索与试用记录 HTTP 兼容路由。
 * 当部署启用了 Phase 2 治理目录（governed）时，v1 目录读请求自动改从治理目录读取、
 * 写请求自动落入候选池等待审核；未启用治理时则回退到本地 SQLite 存储。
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

export function registerExperienceRoutes(app: FastifyInstance, catalog?: SharedLookupStore, evidence?: ExperienceEvidenceStore,
  governed?: GovernedCatalog, admitWrite?: AdmitWrite) {
  if (catalog || governed) registerCatalogRoutes(app, catalog, evidence, governed, admitWrite);
  if (evidence) {
    app.addHook('onClose', async () => evidence.close());
    registerEvidenceRoutes(app, evidence);
    registerLegacyTrialRoute(app, evidence);
  }
}

function registerCatalogRoutes(app: FastifyInstance, store: SharedLookupStore | undefined, evidence?: ExperienceEvidenceStore,
  governed?: GovernedCatalog, admitWrite?: AdmitWrite) {
  if (store) app.addHook('onClose', async () => store.close());
  app.get(sharedLookupPath, async (request, reply) => {
    const { site, version, include, navigation, redirects, completion } = request.query as {
      site?: string; version?: string; include?: string; navigation?: string; redirects?: string; completion?: string;
    };
    const legacy = version === String(sharedLookupLegacyVersion) && site === legacySharedLookupSite;
    if (!isExperienceSite(site) || (!legacy && version !== String(sharedLookupVersion))) {
      return reply.code(400).send({ error: '站点或经验目录版本不受支持。' });
    }

    let entries: SharedExperience[];
    try {
      entries = governed ? (await governed.read(site)).entries.map(entry => {
        const legacyEntry: SharedExperience & { versionId?: string } = { ...entry };
        delete legacyEntry.versionId;
        return legacyEntry;
      }) : store!.list(site);
    } catch (error) {
      if (governed) return reply.code(503).send({ error: '经验目录暂时无法读取。' });
      throw error;
    }
    if (legacy) return { version: sharedLookupLegacyVersion, site, entries: entries.filter(isLegacyPythonLookup) };
    // 较早的扩展不认识新类型，继续提供它原来支持的目录内容。
    const other = entries.filter(entry => !isSharedInteraction(entry) && !isSharedNavigation(entry));
    const routes = entries.filter(entry => isSharedInteraction(entry) && include === sharedInteractionCapability
      || isSharedNavigation(entry) && navigation === '1' && (redirects === '1' || entry.navigation.every(hop => !hop.linkKey)))
      .map(entry => isSharedNavigation(entry) && completion !== '1' && entry.completion ? { ...entry, completion: undefined } : entry);
    if (!routes.length || !evidence || governed) return { version: sharedLookupVersion, site, entries: [...other, ...routes] };
    const observations = evidence.experienceOutcomes(site);
    const score = (id: string) => {
      const { matched, mismatch } = observations.get(id) ?? { matched: 0, mismatch: 0 };
      const count = matched + mismatch;
      // 两次明确观察后才调整顺序。各加一次成功和失配，给少量样本留出余地。
      return count < 2 ? 0.5 : (matched + 1) / (count + 2);
    };
    return { version: sharedLookupVersion, site, entries: [...other, ...routes.sort((a, b) => score(b.id) - score(a.id))] };
  });

  app.post(sharedLookupPath, {
    bodyLimit: 8_192,
    onRequest: admitWrite ? undefined : limitWritesPerMinute(120, '经验提交过多。'),
  }, async (request, reply) => {
    const experience = parseSharedExperience(request.body);
    if (!experience) return reply.code(400).send({ error: '经验格式不正确。' });
    if (!governed) return { id: store!.save(experience) };
    try {
      await admitWrite?.('candidate', request.ip);
      // 旧扩展仍收到同样的编号。维护者审核并发布后才会出现在共享目录。
      const { id } = await governed.submit(experience, 'legacy');
      return { id };
    } catch (error) {
      if (error instanceof GovernanceError) return replyGovernanceError(reply, error);
      return reply.code(503).send({ error: '经验目录暂时无法接收提交。' });
    }
  });
}

function registerEvidenceRoutes(app: FastifyInstance, store: ExperienceEvidenceStore) {
  app.get(arrivalHintPath, async (request, reply) => {
    const { site, key } = request.query as { site?: unknown; key?: unknown };
    if (!isExperienceSite(site) || !isExperienceKey(key)) return reply.code(400).send({ error: '经验查找条件不正确。' });
    return { hint: store.arrivalHint(site, key) ?? null };
  });
  app.post(experienceEvidencePath, {
    bodyLimit: 1024,
    onRequest: limitWritesPerMinute(120, '经验核验结果提交过多。'),
  }, async (request, reply) => {
    const evidence = parseExperienceEvidence(request.body);
    if (!evidence) return reply.code(400).send({ error: '经验核验结果格式不正确。' });
    store.saveEvidence(evidence);
    return reply.code(204).send();
  });
}

// 已发布的旧扩展仍可上传原格式的记录。开发版只走上面的核验接口。
function registerLegacyTrialRoute(app: FastifyInstance, store: ExperienceEvidenceStore) {
  app.post(trialRecordPath, {
    bodyLimit: trialTraceLimits.bytes,
    onRequest: limitWritesPerMinute(600, '试用记录请求过多。'),
  }, async (request, reply) => {
    // 自动进度与用户补填的反馈可以共用编号，在数据库中分别保存。
    const snapshot = parseTrialSnapshot(request.body);
    if (snapshot) {
      store.saveLegacyTrialProgress(snapshot);
      return { id: snapshot.id };
    }

    const record = parseTrialRecord(request.body);
    if (!record) return reply.code(400).send({ error: '试用记录格式不正确。' });
    const saved = store.saveLegacyTrialRecord(record);
    if (saved === 'conflict') return reply.code(409).send({ error: '试用记录编号已被使用。' });
    return reply.code(saved === 'created' ? 201 : 200).send({ id: record.id });
  });
}
