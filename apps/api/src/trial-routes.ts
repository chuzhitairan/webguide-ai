import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  isExperienceSite, isLegacyPythonLookup, legacySharedLookupSite, parseSharedExperience, sharedLookupLegacyVersion,
  sharedLookupPath, sharedLookupVersion,
} from './shared-lookup.js';
import type { SharedLookupStore } from './shared-lookup-store.js';
import { parseTrialRecord, parseTrialSnapshot, trialRecordPath, trialTraceLimits } from './trial-record.js';
import type { TrialStore } from './trial-store.js';

// 两个写入接口分别计数，每到下一分钟重新开始。
function limitWritesPerMinute(limit: number, message: string) {
  let minute = -1;
  let writes = 0;
  return async (_request: FastifyRequest, reply: FastifyReply) => {
    const currentMinute = Math.floor(Date.now() / 60_000);
    if (minute !== currentMinute) {
      minute = currentMinute;
      writes = 0;
    }
    writes += 1;
    if (writes > limit) return reply.code(429).send({ error: message });
  };
}

export function registerSharedExperienceRoutes(app: FastifyInstance, store: SharedLookupStore) {
  app.addHook('onClose', async () => store.close());
  app.get(sharedLookupPath, async (request, reply) => {
    const { site, version } = request.query as { site?: string; version?: string };
    const legacy = version === String(sharedLookupLegacyVersion) && site === legacySharedLookupSite;
    if (!isExperienceSite(site) || (!legacy && version !== String(sharedLookupVersion))) {
      return reply.code(400).send({ error: '站点或经验目录版本不受支持。' });
    }

    const entries = store.list(site);
    if (legacy) return { version: sharedLookupLegacyVersion, site, entries: entries.filter(isLegacyPythonLookup) };
    return { version: sharedLookupVersion, site, entries };
  });

  app.post(sharedLookupPath, {
    bodyLimit: 4_096,
    onRequest: limitWritesPerMinute(120, '经验提交过多。'),
  }, async (request, reply) => {
    const experience = parseSharedExperience(request.body);
    if (!experience) return reply.code(400).send({ error: '经验格式不正确。' });
    return { id: store.save(experience) };
  });
}

export function registerTrialRecordRoute(app: FastifyInstance, store: TrialStore) {
  app.addHook('onClose', async () => store.close());
  app.post(trialRecordPath, {
    bodyLimit: trialTraceLimits.bytes,
    onRequest: limitWritesPerMinute(600, '试用记录请求过多。'),
  }, async (request, reply) => {
    // 自动进度与用户补填的反馈可以共用编号，在数据库中分别保存。
    const snapshot = parseTrialSnapshot(request.body);
    if (snapshot) {
      store.saveProgress(snapshot);
      return { id: snapshot.id };
    }

    const record = parseTrialRecord(request.body);
    if (!record) return reply.code(400).send({ error: '试用记录格式不正确。' });
    const saved = store.save(record);
    if (saved === 'conflict') return reply.code(409).send({ error: '试用记录编号已被使用。' });
    return reply.code(saved === 'created' ? 201 : 200).send({ id: record.id });
  });
}
