import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sharedLookupPath } from '@webguide/shared/shared-lookup';
import type { SharedExperienceInput } from '@webguide/shared/shared-lookup';
import { createApp } from '../src/app.js';
import { createGovernedCatalog, candidateLimit } from '../src/governance/catalog.js';
import { openGovernanceDatabase, migrateGovernanceDatabase, rows } from '../src/governance/database.js';
import { createGovernanceOutcomes } from '../src/governance/outcomes.js';
import { importSqliteCatalog } from '../src/governance/import-sqlite.js';
import { governancePath } from '../src/governance/routes.js';
import { openSharedLookupStore } from '../src/legacy/shared-lookup-store.js';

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
  let api: ReturnType<typeof createApp>;
  let time = Date.now();

  beforeAll(async () => {
    if (new URL(databaseUrl!).pathname !== '/webguide_test') throw new Error('请选择独立的 webguide_test 测试库。');
    database = openGovernanceDatabase(databaseUrl!);
    await migrateGovernanceDatabase(database);
    await migrateGovernanceDatabase(database);
    const clock = () => time;
    catalog = createGovernedCatalog(database, clock);
    api = createApp(undefined, undefined, undefined, undefined, { catalog, operator,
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

  it('旧版和新版提交归到同一候选，审核与发布分开', async () => {
    const site = testSite();
    const entry = lookup(site);
    const legacy = await post(sharedLookupPath, entry);
    expect(legacy.statusCode, legacy.body).toBe(200);
    const candidateId = await approve(entry);
    const duplicate = await post(governancePath + '/candidates', entry);
    expect(duplicate.json()).toEqual({ id: legacy.json().id, candidateId, status: 'approved' });
    expect((await catalog.read(site)).entries).toEqual([]);
    expect((await api.inject({ url: admin + '/candidates', query: { site } })).statusCode).toBe(401);
    expect((await publish(site, 0, candidateId)).statusCode).toBe(200);
    const visible = await api.inject({ url: sharedLookupPath, query: { site, version: '2' } });
    expect(visible.json()).toEqual({ version: 2, site, entries: [{ ...entry, id: legacy.json().id, expiresAt: expect.any(Number) }] });
    expect((await api.inject({ url: governancePath + '/catalog', query: { site } })).json().entries[0])
      .toMatchObject({ id: legacy.json().id, versionId: expect.any(String) });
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

  it('从 SQLite 导入时保留编号、到期时间和停用状态，可重复导入', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'wg-mysql-catalog-'));
    const path = join(directory, 'experience.sqlite');
    const site = testSite();
    try {
      const legacy = openSharedLookupStore(path);
      const id = legacy.save(lookup(site, 'Existing'));
      const pausedId = legacy.save(lookup(site, 'Paused'));
      const expected = legacy.list(site).find(entry => entry.id === id);
      legacy.pause(pausedId, '暂时停用');
      legacy.close();
      expect(await importSqliteCatalog(path, catalog)).toMatchObject({ imported: 2, ignored: 0 });
      const first = await catalog.read(site);
      expect(first.entries).toEqual([{ ...expected, versionId: expect.any(String) }]);
      await importSqliteCatalog(path, catalog);
      expect(await catalog.read(site)).toEqual(first);
      expect((await catalog.history(site)).map(entry => entry.action)).toEqual(['import']);
      const snapshot = openSharedLookupStore(path);
      snapshot.pause(id, '截止前停用');
      snapshot.close();
      await importSqliteCatalog(path, catalog);
      expect(await catalog.read(site)).toMatchObject({ generation: first.generation + 1, entries: [] });
      expect((await post(admin + '/releases', { site, action: 'restore', expectedGeneration: first.generation + 1,
        experienceId: pausedId, reason: '已复核旧经验' })).statusCode).toBe(200);
      expect((await catalog.read(site)).entries.map(entry => entry.id)).toEqual([pausedId]);
    } finally {
      rmSync(path, { force: true });
      rmdirSync(directory);
    }
  });
});
