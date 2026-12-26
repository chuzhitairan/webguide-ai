import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { arrivalHintPath } from '@webguide/shared/arrival-hint';
import { experienceEvidencePath } from '@webguide/shared/experience-evidence';
import { sharedLookupLifetimeMs } from '@webguide/shared/shared-lookup';
import type { SharedExperienceInput } from '@webguide/shared/shared-lookup';
import { createApp } from '../src/app.js';
import { createMysqlArrivalHintStore, pruneArrivalRecords } from '../src/governance/arrival-hints.js';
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
});
