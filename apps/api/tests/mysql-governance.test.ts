import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { arrivalHintPath } from '@webguide/shared/arrival-hint';
import { experienceEvidencePath } from '@webguide/shared/experience-evidence';
import { sharedLookupLifetimeMs } from '@webguide/shared/shared-lookup';
import type { SharedExperienceInput } from '@webguide/shared/shared-lookup';
import { createApp } from '../src/app.js';
import { createMysqlArrivalHintStore, pruneArrivalRecords } from '../src/governance/arrival-hints.js';
import { defaultAutoGovernanceConfig, observerFromRequest, sweepAutoPause } from '../src/governance/auto-governance.js';
import { createGovernedCatalog, candidateLimit } from '../src/governance/catalog.js';
import { openGovernanceDatabase, migrateGovernanceDatabase, rows } from '../src/governance/database.js';
import { createGovernanceOutcomes } from '../src/governance/outcomes.js';
import { governancePath } from '../src/governance/routes.js';

const databaseUrl = process.env.WG_TEST_MYSQL_URL;
const operator = { actor: 'test-maintainer', token: 'isolated-integration-admin-token' };
const authorization = 'Bearer ' + operator.token;
const admin = '/api/v2/admin/experience';
const testSite = () => randomUUID() + '.example.test';
const lookup = (site: string, term = 'Windows installer'): SharedExperienceInput =>
  ({ site, term, query: term, panel: { role: 'table', label: 'Version / File' } });

describe.skipIf(!databaseUrl)('MySQL 经验治理', () => {
  let database: ReturnType<typeof openGovernanceDatabase>;
  let catalog: ReturnType<typeof createGovernedCatalog>;
  let arrivalHints: ReturnType<typeof createMysqlArrivalHintStore>;
  let api: ReturnType<typeof createApp>;
  let time = Date.now();

  beforeAll(async () => {
    if (new URL(databaseUrl!).pathname !== '/webguide_test') throw new Error('请选择独立的 webguide_test 测试库。');
    database = openGovernanceDatabase(databaseUrl!);
    await migrateGovernanceDatabase(database);
    await migrateGovernanceDatabase(database);
    const clock = () => time;
    catalog = createGovernedCatalog(database, clock);
    arrivalHints = createMysqlArrivalHintStore(database, clock);
    api = createApp(undefined, undefined, undefined, { catalog, operator, arrivalHints,
      outcomes: createGovernanceOutcomes(database, clock), close: () => database.end() });
  });
  afterAll(async () => { if (api) await api.close(); else await database?.end(); });

  function post(path: string, payload: object) {
    return api.inject({ method: 'POST', url: path, payload, headers: path.startsWith(admin) ? { authorization } : {} });
  }

  async function approve(entry: SharedExperienceInput) {
    const response = await post(governancePath + '/candidates', entry);
    expect(response.statusCode, response.body).toBe(202);
    const candidateId = response.json().candidateId;
    expect((await post(admin + '/review', { site: entry.site, candidateId, status: 'approved', reason: '已现场核验' })).statusCode).toBe(200);
    return candidateId as string;
  }

  function publish(site: string, expectedGeneration: number, candidateId: string) {
    return post(admin + '/releases', { action: 'publish', site, expectedGeneration, candidateId, reason: '发布已核验经验' });
  }

  it('重复提交归到同一候选，审核与发布分开且仅发布后进入在线目录', async () => {
    const site = testSite();
    const entry = lookup(site);
    const first = await post(governancePath + '/candidates', entry);
    expect(first.statusCode, first.body).toBe(202);
    const candidateId = await approve(entry);
    expect(candidateId).toBe(first.json().candidateId);
    const duplicate = await post(governancePath + '/candidates', entry);
    expect(duplicate.json()).toEqual({ id: first.json().id, candidateId, status: 'approved' });
    expect((await catalog.read(site)).entries).toEqual([]);
    expect((await api.inject({ url: admin + '/candidates', query: { site } })).statusCode).toBe(401);
    expect((await publish(site, 0, candidateId)).statusCode).toBe(200);
    const visible = await api.inject({ url: governancePath + '/catalog', query: { site } });
    expect(visible.json()).toMatchObject({
      site,
      generation: 1,
      entries: [{ ...entry, id: first.json().id, versionId: expect.any(String), expiresAt: expect.any(Number) }],
    });
  });

  it('并发发布只有一个成功，回滚历史清单时仍排除已停用条目', async () => {
    const site = testSite();
    const [first, second] = [await approve(lookup(site, 'First')), await approve(lookup(site, 'Second'))];
    const concurrent = await Promise.all([publish(site, 0, first), publish(site, 0, second)]);
    expect(concurrent.map(response => response.statusCode).sort()).toEqual([200, 409]);
    const latest = await catalog.read(site);
    expect(latest.entries).toHaveLength(1);
    expect((await publish(site, 1, concurrent[0].statusCode === 200 ? second : first)).statusCode).toBe(200);
    expect((await post(admin + '/releases', { site, action: 'pause', expectedGeneration: 2,
      experienceId: latest.entries[0].id, reason: '入口已变更' })).statusCode).toBe(200);
    expect((await post(admin + '/releases', { site, action: 'rollback', expectedGeneration: 3,
      releaseId: latest.releaseId, reason: '核对旧版' })).statusCode).toBe(200);
    expect(await catalog.read(site)).toMatchObject({ generation: 4, entries: [] });
    expect((await catalog.history(site)).map(entry => entry.generation)).toEqual([4, 3, 2, 1]);
  });

  it('候选达到容量时保护在用目录，重复贡献仍识别为原候选', async () => {
    const site = testSite();
    const approved = await approve(lookup(site, 'Published'));
    expect((await publish(site, 0, approved)).statusCode).toBe(200);
    for (let index = 0; index < candidateLimit; index++) await catalog.submit(lookup(site, 'Candidate ' + index), 'public');
    await expect(catalog.submit(lookup(site, 'Overflow'), 'public')).rejects.toMatchObject({ statusCode: 429 });
    expect(await catalog.submit(lookup(site, 'Candidate 0'), 'public')).toMatchObject({ status: 'pending' });
    expect((await catalog.read(site)).entries).toMatchObject([{ term: 'Published' }]);
  });

  it('分发凭据绑定安装和版本，重复结果只写一次，撤销和过期阻止新结果', async () => {
    const site = testSite();
    const approved = await approve(lookup(site));
    expect((await publish(site, 0, approved)).statusCode).toBe(200);
    const [{ id, versionId }] = (await catalog.read(site)).entries;
    const binding = { site, id, versionId, installId: randomUUID() };
    const issue = async () => (await post(governancePath + '/distributions', binding)).json().credential as string;
    const credential = await issue();
    const revoked = await issue();
    const expired = await issue();
    const payload = { ...binding, credential, outcome: 'matched' };
    expect((await post(governancePath + '/outcomes', { ...payload, installId: randomUUID() })).statusCode).toBe(404);
    const repeats = await Promise.all([post(governancePath + '/outcomes', payload), post(governancePath + '/outcomes', payload)]);
    expect(repeats.map(response => response.statusCode)).toEqual([204, 204]);
    expect((await post(governancePath + '/outcomes', { ...payload, outcome: 'mismatch' })).statusCode).toBe(409);
    const [count] = await rows<{ total: number }>(database, 'SELECT COUNT(*) AS total FROM governed_outcomes WHERE version_id = ?', [versionId]);
    expect(count.total).toBe(1);
    const events = await rows<{ kind: string }>(database,
      `SELECT kind FROM experience_outbox WHERE kind = 'outcome' AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.versionId')) = ?`, [versionId]);
    expect(events).toEqual([{ kind: 'outcome' }]);

    time += 15 * 60_000;
    expect((await post(governancePath + '/outcomes', { ...payload, credential: expired })).statusCode).toBe(410);
    time -= 15 * 60_000;
    await post(admin + '/releases', { site, expectedGeneration: 1, action: 'pause', experienceId: id, reason: '暂停分发' });
    expect((await post(governancePath + '/outcomes', { ...payload, credential: revoked })).statusCode).toBe(410);
  });

  it('MySQL 到达线索支持冲突暂停、幂等命中计数、停用恢复与过期清理', async () => {
    const site = testSite();
    const key = 'a'.repeat(64);
    const firstDest = 'b'.repeat(64);
    const secondDest = 'c'.repeat(64);
    const lookup = async () => (await api.inject({ url: arrivalHintPath, query: { site, key } })).json().hint as { id: string; area: string } | null;

    expect(await lookup()).toBeNull();
    expect((await post(experienceEvidencePath, { kind: 'arrival', site, runId: randomUUID(),
      proof: { key, destinationKey: firstDest, area: 'main' } })).statusCode).toBe(204);
    const hint = (await lookup())!;
    expect(hint).toEqual({ id: expect.stringMatching(/^[a-f0-9]{64}$/), area: 'main' });

    const replay = { kind: 'arrival', site, runId: randomUUID(), hintId: hint.id,
      proof: { key, destinationKey: firstDest, area: 'main' } };
    expect((await post(experienceEvidencePath, replay)).statusCode).toBe(204);
    expect((await post(experienceEvidencePath, replay)).statusCode).toBe(204);
    expect((await arrivalHints.experienceOutcomes(site)).get(hint.id)).toEqual({ matched: 1, mismatch: 0 });

    // 冲突目的地暂停返回，停用冲突条目后恢复，取消停用后重新触发冲突。
    expect((await post(experienceEvidencePath, { kind: 'arrival', site, runId: randomUUID(),
      proof: { key, destinationKey: secondDest, area: 'navigation' } })).statusCode).toBe(204);
    expect(await lookup()).toBeNull();
    const conflict = (await arrivalHints.listHintsForReview(site)).find(item => item.id !== hint.id)!;
    expect(await arrivalHints.pauseHint(conflict.id, '旧页面入口已迁移')).toBe(true);
    expect(await lookup()).toEqual(hint);
    expect(await arrivalHints.resumeHint(conflict.id)).toBe(true);
    expect(await lookup()).toBeNull();

    // 过期后由后台清理任务回收。
    time += sharedLookupLifetimeMs + 1;
    await pruneArrivalRecords(database, () => time);
    expect(await lookup()).toBeNull();
    expect((await arrivalHints.experienceOutcomes(site)).size).toBe(0);
    time -= sharedLookupLifetimeMs + 1;
  });

  it('自动晋升防单源刷票，凑齐 3 个独立来源后自动发布，并拦截高危与已停用条目', async () => {
    const autoConfig = { ...defaultAutoGovernanceConfig, enabled: true, minPromoteSources: 3 };
    const autoCatalog = createGovernedCatalog(database, () => time, autoConfig);
    const autoOutcomes = createGovernanceOutcomes(database, () => time);
    const site = testSite();
    const safeEntry = lookup(site, 'Dark Mode');

    // 同一个 IP 伪造 3 个不同安装 ID 只算 1 票，不会自动晋升。
    for (let i = 0; i < 3; i++) {
      const res = await autoCatalog.submit(safeEntry, 'public', observerFromRequest('198.51.100.1', randomUUID()));
      expect(res.status).toBe('pending');
    }
    // 同一个安装 ID 换 3 个 IP 也只算 1 票，仍不足 3 个独立来源。
    const fixedInstall = randomUUID();
    for (let i = 0; i < 3; i++) {
      const res = await autoCatalog.submit(safeEntry, 'public', observerFromRequest(`198.51.100.${10 + i}`, fixedInstall));
      expect(res.status).toBe('pending');
    }
    expect((await autoCatalog.read(site)).entries).toEqual([]);

    // 第 3 个真正独立的 (IP, installId) 佐证到达后，自动批准并发布上线（generation -> 1）。
    const promoted = await autoCatalog.submit(safeEntry, 'public', observerFromRequest('198.51.100.99', randomUUID()));
    expect(promoted.status).toBe('approved');
    expect(promoted.promoted).toMatchObject({ site, generation: 1 });
    const active = await autoCatalog.read(site);
    expect(active.generation).toBe(1);
    expect(active.entries).toHaveLength(1);
    const [{ id, versionId }] = active.entries;

    // 高危操作条目即使有 3 个独立来源也留在待审池，不自动发布。
    const riskyEntry: SharedExperienceInput = {
      site, kind: 'entrance', subjectRole: 'row',
      panel: { role: 'dialog', label: '账户管理' }, control: { role: 'button', label: '注销账号' },
    };
    for (let i = 0; i < 3; i++) {
      const res = await autoCatalog.submit(riskyEntry, 'public', observerFromRequest(`203.0.113.${i + 1}`, randomUUID()));
      expect(res.status).toBe('pending');
    }
    expect((await autoCatalog.read(site)).entries).toHaveLength(1);

    // 单个安装 ID 刷 5 次失配不会触发自动熔断（防单人恶意下架）。
    const singleAttacker = randomUUID();
    for (let i = 0; i < 5; i++) {
      const { credential } = await autoOutcomes.issue({ site, id, versionId, installId: singleAttacker });
      await autoOutcomes.record({ site, id, versionId, installId: singleAttacker, credential, outcome: 'mismatch' });
    }
    expect(await sweepAutoPause(database, autoCatalog, autoConfig, () => time)).toEqual([]);

    // 补齐到 3 个独立安装 ID 报失配（失配率 >= 50%，总样本 >= 5）后，自动熔断停用并写审计。
    for (let i = 0; i < 2; i++) {
      const installId = randomUUID();
      const { credential } = await autoOutcomes.issue({ site, id, versionId, installId });
      await autoOutcomes.record({ site, id, versionId, installId, credential, outcome: 'mismatch' });
    }
    const paused = await sweepAutoPause(database, autoCatalog, autoConfig, () => time);
    expect(paused).toMatchObject([{ site, experienceId: id, generation: 2, mismatchInstalls: 3 }]);
    expect((await autoCatalog.read(site)).entries).toEqual([]);
    const audits = await rows<{ actor: string; action: string }>(database,
      'SELECT actor, action FROM governance_audit WHERE site = ? ORDER BY id', [site]);
    expect(audits.some(row => row.actor === 'auto-governance' && row.action === 'publish')).toBe(true);
    expect(audits.some(row => row.actor === 'auto-governance' && row.action === 'pause')).toBe(true);

    // 已被停用的逻辑经验，即使收到不同来源的重新提交，也绝不会被自动复活。
    for (let i = 0; i < 3; i++) {
      await autoCatalog.submit(safeEntry, 'public', observerFromRequest(`192.0.2.${i + 1}`, randomUUID()));
    }
    expect((await autoCatalog.read(site)).entries).toEqual([]);
  });

  it('HTTP 候选入口正确解析 X-WebGuide-Install-Id 并在第 3 个独立来源后自动晋升返回 approved', async () => {
    const autoConfig = { ...defaultAutoGovernanceConfig, enabled: true, minPromoteSources: 3 };
    const autoCatalog = createGovernedCatalog(database, () => time, autoConfig);
    const autoApi = createApp(undefined, undefined, undefined, {
      catalog: autoCatalog,
      outcomes: createGovernanceOutcomes(database, () => time),
      close: async () => {},
    });
    const site = testSite();
    const entry = lookup(site, 'API reference');
    try {
      // 缺少或携带非法 X-WebGuide-Install-Id 时回退到按 IP 兜底摘要，同 IP 多次提交仅算 1 票。
      const first = await autoApi.inject({
        method: 'POST', url: governancePath + '/candidates', remoteAddress: '198.51.100.31',
        headers: { 'x-webguide-install-id': 'not-a-uuid' }, payload: entry,
      });
      expect(first.statusCode).toBe(202);
      expect(first.json().status).toBe('pending');
      const dupSameIp = await autoApi.inject({
        method: 'POST', url: governancePath + '/candidates', remoteAddress: '198.51.100.31',
        headers: { 'x-webguide-install-id': randomUUID() }, payload: entry,
      });
      expect(dupSameIp.statusCode).toBe(202);
      expect(dupSameIp.json().status).toBe('pending');

      // 第 2 个独立 (IP, UUIDv4) 仍未达阈值。
      const second = await autoApi.inject({
        method: 'POST', url: governancePath + '/candidates', remoteAddress: '198.51.100.32',
        headers: { 'x-webguide-install-id': randomUUID() }, payload: entry,
      });
      expect(second.statusCode).toBe(202);
      expect(second.json().status).toBe('pending');

      // 第 3 个独立 (IP, UUIDv4) 凑齐阈值，接口直接返回 approved 且在线目录立即可读。
      const third = await autoApi.inject({
        method: 'POST', url: governancePath + '/candidates', remoteAddress: '198.51.100.33',
        headers: { 'x-webguide-install-id': randomUUID() }, payload: entry,
      });
      expect(third.statusCode).toBe(202);
      expect(third.json().status).toBe('approved');
      const live = await autoApi.inject({ url: governancePath + '/catalog', query: { site } });
      expect(live.statusCode).toBe(200);
      expect(live.json()).toMatchObject({ site, generation: 1, entries: [{ term: 'API reference' }] });
    } finally {
      await autoApi.close();
    }
  });
});
