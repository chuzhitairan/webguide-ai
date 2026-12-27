import { randomBytes, randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { hostedOrigin } from '@webguide/shared/hosted';
import {
  governedCandidatesPath, governedExperiencePath, sharedLookupLifetimeMs, sharedLookupLimit,
} from '@webguide/shared/shared-lookup';
import type { GovernedSharedExperience, SharedExperienceInput } from '@webguide/shared/shared-lookup';
import type { createApp } from '../../apps/api/src/app.js';
import { sharedExperienceId } from '../../apps/api/src/experience-identity.js';
import { GovernanceError } from '../../apps/api/src/governance/catalog.js';
import type { CatalogSnapshot, GovernedCatalog, ImportedExperience, ReleaseAction } from '../../apps/api/src/governance/catalog.js';
import type { GovernanceService } from '../../apps/api/src/governance/routes.js';

const adminPrefix = '/api/v2/admin/experience';
const operatorToken = 'e2e-in-memory-governance-operator-token';

export type RecordedOutcome = {
  site: string;
  id: string;
  versionId: string;
  installId: string;
  credential: string;
  outcome: 'matched' | 'mismatch';
};

type CandidateRecord = {
  id: string;
  experienceId: string;
  versionId: string;
  entry: SharedExperienceInput;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  source: 'public' | 'legacy';
  receivedAt: number;
  reviewedAt: number | null;
};

type ReleaseRecord = {
  id: string;
  generation: number;
  action: ReleaseAction['action'] | 'import';
  based_on: string | null;
  created_at: number;
  entries: GovernedSharedExperience[];
};

type SiteState = {
  generation: number;
  releaseId: string | null;
  entries: GovernedSharedExperience[];
  paused: Set<string>;
  releases: ReleaseRecord[];
};

/**
 * 供浏览器 E2E 测试使用的轻量内存版 v2 经验治理服务。
 * 完整实现 `GovernanceService` 契约，不依赖真实 MySQL/Redis，让 Chromium 端到端用例真实走通
 * `候选提交 → 审核 → 发布快照 → 目录读取 → 领取分发凭据 → 版本化核验上报` 闭环。
 */
export function createInMemoryGovernance(now = Date.now) {
  const sites = new Map<string, SiteState>();
  const versions = new Map<string, { experienceId: string; entry: SharedExperienceInput }>();
  const versionKey = new Map<string, string>();
  const candidates = new Map<string, CandidateRecord[]>();
  const distributions = new Map<string, { site: string; id: string; versionId: string; installId: string; expiresAt: number }>();
  const recordedByCredential = new Map<string, 'matched' | 'mismatch'>();
  const outcomeLog: RecordedOutcome[] = [];

  const getSite = (site: string): SiteState => {
    let state = sites.get(site);
    if (!state) {
      state = { generation: 0, releaseId: null, entries: [], paused: new Set(), releases: [] };
      sites.set(site, state);
    }
    return state;
  };

  const activeEntries = (state: SiteState, time: number) =>
    state.entries.filter(entry => !state.paused.has(entry.id) && entry.expiresAt > time);

  const catalog: GovernedCatalog = {
    async read(site): Promise<CatalogSnapshot> {
      const state = sites.get(site);
      const time = now();
      return {
        site,
        generation: state?.generation ?? 0,
        releaseId: state?.releaseId ?? null,
        entries: state ? activeEntries(state, time).map(entry => ({ ...entry })) : [],
      };
    },

    async submit(entry, source) {
      const id = sharedExperienceId(entry);
      getSite(entry.site);
      const time = now();
      const digest = JSON.stringify([id, entry]);
      let versionId = versionKey.get(digest);
      if (!versionId) {
        versionId = randomUUID();
        versionKey.set(digest, versionId);
        versions.set(versionId, { experienceId: id, entry });
      }
      const list = candidates.get(entry.site) ?? [];
      candidates.set(entry.site, list);
      const known = list.find(item => item.versionId === versionId);
      if (known) return { id, candidateId: known.id, status: known.status };
      const candidateId = randomUUID();
      list.unshift({
        id: candidateId, experienceId: id, versionId, entry, status: 'pending', source, receivedAt: time, reviewedAt: null,
      });
      return { id, candidateId, status: 'pending' };
    },

    async candidates(site, offset = 0, limit = 100) {
      const list = candidates.get(site) ?? [];
      return list.slice(offset, offset + limit).map(item => ({ ...item }));
    },

    async review(site, candidateId, status) {
      const list = candidates.get(site) ?? [];
      const item = list.find(candidate => candidate.id === candidateId);
      if (!item) throw new GovernanceError(404, '找不到该候选经验。');
      if (item.status === status) return { id: candidateId, status };
      if (item.status !== 'pending') throw new GovernanceError(409, '该候选已经审核或过期。');
      item.status = status;
      item.reviewedAt = now();
      return { id: candidateId, status };
    },

    async history(site, offset = 0, limit = 100) {
      const state = sites.get(site);
      return (state?.releases ?? []).slice(offset, offset + limit)
        .map(({ id, generation, action, based_on, created_at }) => ({ id, generation, action, based_on, created_at }));
    },

    async importedSites() {
      return [];
    },

    async preview(site, expectedGeneration, request) {
      const state = sites.get(site);
      if (!state) throw new GovernanceError(404, '找不到该站点。');
      if (state.generation !== expectedGeneration) throw new GovernanceError(409, '目录已有新版本，请刷新后重试。');
      const time = now();
      const before = activeEntries(state, time);
      const next = computeNextEntries(site, state, before, request, time).entries;
      const oldMap = new Map(before.map(entry => [entry.id, entry]));
      const nextMap = new Map(next.map(entry => [entry.id, entry]));
      return {
        generation: expectedGeneration,
        previousCount: oldMap.size,
        nextCount: nextMap.size,
        added: next.filter(entry => !oldMap.has(entry.id)).map(entry => entry.id),
        removed: before.filter(entry => !nextMap.has(entry.id)).map(entry => entry.id),
        updated: next.filter(entry => {
          const prev = oldMap.get(entry.id);
          return prev && prev.versionId !== entry.versionId;
        }).map(entry => entry.id),
      };
    },

    async release(site, expectedGeneration, request) {
      const state = sites.get(site);
      if (!state) throw new GovernanceError(404, '找不到该站点。');
      if (state.generation !== expectedGeneration) throw new GovernanceError(409, '目录已有新版本，请刷新后重试。');
      const time = now();
      const before = activeEntries(state, time);
      const { entries, basedOn } = computeNextEntries(site, state, before, request, time);
      if (entries.length > sharedLookupLimit) throw new GovernanceError(409, '活跃目录已满。请先审核并停用一个现有条目。');
      if (request.action === 'pause') state.paused.add(request.experienceId);
      if (request.action === 'restore') state.paused.delete(request.experienceId);
      const releaseId = randomUUID();
      state.generation += 1;
      state.releaseId = releaseId;
      state.entries = entries;
      state.releases.unshift({
        id: releaseId, generation: state.generation, action: request.action, based_on: basedOn ?? null, created_at: time, entries,
      });
      return { site, releaseId, generation: state.generation };
    },

    async importSite(site, entries: ImportedExperience[], expectedGeneration) {
      const state = getSite(site);
      if (state.generation !== expectedGeneration) throw new GovernanceError(409, '该站点目录在导入期间发生变化。');
      const time = now();
      const imported: GovernedSharedExperience[] = [];
      for (const { id, expiresAt, pausedReason, ...entry } of entries) {
        const versionId = randomUUID();
        if (pausedReason !== undefined) state.paused.add(id);
        else if (expiresAt > time) imported.push({ ...entry, id, versionId, expiresAt });
      }
      const releaseId = randomUUID();
      state.generation += 1;
      state.releaseId = releaseId;
      state.entries = imported;
      return { site, releaseId, generation: state.generation };
    },
  };

  function computeNextEntries(site: string, state: SiteState, before: GovernedSharedExperience[], request: ReleaseAction, time: number) {
    switch (request.action) {
      case 'publish': {
        const candidate = (candidates.get(site) ?? []).find(item => item.id === request.candidateId && item.status === 'approved');
        if (!candidate) throw new GovernanceError(404, '找不到已批准的候选经验。');
        if (state.paused.has(candidate.experienceId)) throw new GovernanceError(409, '该条目已停用，请先复核并解除停用。');
        const nextEntry: GovernedSharedExperience = {
          ...candidate.entry,
          id: candidate.experienceId,
          versionId: candidate.versionId,
          expiresAt: time + sharedLookupLifetimeMs,
        };
        return { entries: [nextEntry, ...before.filter(entry => entry.id !== nextEntry.id)], basedOn: state.releaseId };
      }
      case 'pause':
        return { entries: before.filter(entry => entry.id !== request.experienceId), basedOn: state.releaseId };
      case 'restore': {
        const previous = state.releases.flatMap(rel => rel.entries).find(entry => entry.id === request.experienceId && entry.expiresAt > time);
        if (!previous) throw new GovernanceError(409, '此前发布的版本已过期，请重新提交候选。');
        return { entries: [previous, ...before.filter(entry => entry.id !== request.experienceId)], basedOn: state.releaseId };
      }
      case 'rollback': {
        const previous = state.releases.find(rel => rel.id === request.releaseId);
        if (!previous) throw new GovernanceError(404, '找不到该站点的发布记录。');
        return {
          entries: previous.entries.filter(entry => !state.paused.has(entry.id) && entry.expiresAt > time),
          basedOn: previous.id,
        };
      }
    }
  }

  const outcomes: GovernanceService['outcomes'] = {
    async issue(input) {
      const state = sites.get(input.site);
      const time = now();
      const entry = state && activeEntries(state, time).find(item => item.id === input.id && item.versionId === input.versionId);
      if (!entry) throw new GovernanceError(410, '该经验版本已结束分发。');
      const credential = randomBytes(32).toString('hex');
      const expiresAt = Math.min(time + 15 * 60_000, entry.expiresAt);
      distributions.set(credential, { ...input, expiresAt });
      return { credential, expiresAt };
    },

    async record(input) {
      const issued = distributions.get(input.credential);
      if (!issued || issued.site !== input.site || issued.id !== input.id
        || issued.versionId !== input.versionId || issued.installId !== input.installId) {
        throw new GovernanceError(404, '找不到对应的分发记录。');
      }
      const known = recordedByCredential.get(input.credential);
      if (known === input.outcome) return;
      if (known) throw new GovernanceError(409, '该次核验已有不同结果。');
      const time = now();
      if (issued.expiresAt <= time) throw new GovernanceError(410, '分发凭据已过期。');
      const state = sites.get(input.site);
      const active = state && activeEntries(state, time).some(item => item.id === input.id && item.versionId === input.versionId);
      if (!active) throw new GovernanceError(410, '该经验版本已退出目录。');
      recordedByCredential.set(input.credential, input.outcome);
      outcomeLog.push({ ...input });
    },
  };

  const service: GovernanceService = {
    catalog,
    outcomes,
    operator: { token: operatorToken, actor: 'e2e-maintainer' },
    async close() {},
  };

  const authHeaders = { authorization: 'Bearer ' + operatorToken };

  return {
    service,
    outcomeLog,
    outcomesFor(site: string) {
      const map = new Map<string, { matched: number; mismatch: number }>();
      for (const item of outcomeLog) {
        if (item.site !== site) continue;
        const tally = map.get(item.id) ?? { matched: 0, mismatch: 0 };
        tally[item.outcome] += 1;
        map.set(item.id, tally);
      }
      return map;
    },
    async listCandidates(app: ReturnType<typeof createApp>, site: string) {
      const reply = await app.inject({ url: adminPrefix + '/candidates', query: { site }, headers: authHeaders });
      return reply.json() as CandidateRecord[];
    },
    async approveAndPublishAll(app: ReturnType<typeof createApp>, site: string) {
      const list = await this.listCandidates(app, site);
      const pending = list.filter(item => item.status === 'pending').reverse();
      const published: string[] = [];
      for (const candidate of pending) {
        const review = await app.inject({
          method: 'POST', url: adminPrefix + '/review', headers: authHeaders,
          payload: { site, candidateId: candidate.id, status: 'approved', reason: 'E2E 审核通过' },
        });
        if (review.statusCode !== 200) throw new Error(`审核失败: ${review.statusCode} ${review.body}`);
        const snapshot = await catalog.read(site);
        const release = await app.inject({
          method: 'POST', url: adminPrefix + '/releases', headers: authHeaders,
          payload: { site, expectedGeneration: snapshot.generation, action: 'publish', candidateId: candidate.id, reason: 'E2E 发布' },
        });
        if (release.statusCode !== 200) throw new Error(`发布失败: ${release.statusCode} ${release.body}`);
        published.push(candidate.experienceId);
      }
      return published;
    },
    async pauseAllActive(app: ReturnType<typeof createApp>, site: string) {
      const snapshot = await catalog.read(site);
      let generation = snapshot.generation;
      for (const entry of snapshot.entries) {
        const release = await app.inject({
          method: 'POST', url: adminPrefix + '/releases', headers: authHeaders,
          payload: { site, expectedGeneration: generation, action: 'pause', experienceId: entry.id, reason: 'E2E 腾出目录配额' },
        });
        if (release.statusCode !== 200) throw new Error(`停用失败: ${release.statusCode} ${release.body}`);
        generation = release.json().generation;
      }
    },
    async submitAndPublish(app: ReturnType<typeof createApp>, entry: SharedExperienceInput) {
      const submitted = await app.inject({ method: 'POST', url: governedCandidatesPath, payload: entry });
      if (submitted.statusCode !== 202) throw new Error(`提交候选失败: ${submitted.statusCode} ${submitted.body}`);
      await this.approveAndPublishAll(app, entry.site);
      return submitted.json().id as string;
    },
  };
}

/** 将扩展发往线上 `https://webguide.chuzhitairan.com/api/v2/experience/*` 的请求转接到内存 Fastify 实例。 */
export function connectV2Directory(
  panel: Page,
  directory: ReturnType<typeof createApp>,
  track?: (method: string, pathname: string, body?: unknown, headers?: Record<string, string>) => void,
) {
  return panel.context().route(hostedOrigin + governedExperiencePath + '/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const payload = request.postData() ?? undefined;
    const headers = request.headers();
    track?.(request.method(), url.pathname, payload ? request.postDataJSON() : undefined, headers);
    const installHeader = headers['x-webguide-install-id'];
    const reply = await directory.inject({
      method: request.method() === 'POST' ? 'POST' : 'GET',
      url: url.pathname + url.search,
      headers: {
        ...(payload ? { 'content-type': 'application/json' } : {}),
        ...(installHeader ? { 'x-webguide-install-id': installHeader } : {}),
      },
      payload,
    });
    await route.fulfill({
      status: reply.statusCode,
      ...(reply.body ? { contentType: 'application/json', body: reply.body } : {}),
    });
  });
}
