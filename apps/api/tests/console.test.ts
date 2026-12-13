import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { consoleApi, isPublicDirectory } from '@webguide/shared/console';
import type { ConsoleRole } from '@webguide/shared/console';
import { hostedAuthPath, hostedGuidePath, hostedOrigin } from '@webguide/shared/hosted';
import { createApp } from '../src/app.js';
import { createGovernedCatalog } from '../src/governance/catalog.js';
import { migrateGovernanceDatabase, openGovernanceDatabase, rows } from '../src/governance/database.js';
import { createDirectoryCache, withDirectoryCache } from '../src/governance/directory-cache.js';
import { createGovernanceOutcomes } from '../src/governance/outcomes.js';
import { openGovernanceRedis } from '../src/governance/redis.js';
import { changeConsoleRole, webSessionCookie } from '../src/console/identity.js';
import { createConsoleService } from '../src/console/service.js';
import { readHostedConfig } from '../src/hosted/config.js';
import { createHostedGateway } from '../src/hosted/gateway.js';
import { createHostedMeter } from '../src/hosted/metering.js';

const databaseUrl = process.env.WG_TEST_MYSQL_URL;
const redisUrl = process.env.WG_TEST_REDIS_URL;
const base = consoleApi + '/experience';
const token = 'isolated-integration-console-admin';
const configEnv = { WG_HOSTED_ENABLED: '1', WG_HOSTED_GITHUB_ID: 'fixture', WG_HOSTED_GITHUB_SECRET: 'fixture-secret',
  WG_HOSTED_GITHUB_USERS: '919191' };
const singleModel = { id: 'flash', address: 'https://flash.example.test', name: 'flash', key: 'test-key', dailyTokens: 200_000,
  priceVersion: 'test', inputMicrousdPerMillion: 0, outputMicrousdPerMillion: 0 };

it('托管配置允许单模型，拒绝无模型和重复的备用来源', () => {
  const configure = (models: unknown[]) => readHostedConfig({ ...configEnv, WG_HOSTED_MODELS: JSON.stringify(models) });
  expect(configure([singleModel])?.models).toHaveLength(1);
  expect(() => configure([])).toThrow('主模型');
  expect(() => configure([singleModel, { ...singleModel, id: 'strong' }])).toThrow('接口来源');
});

it('公开目录 schema 拒绝内容、身份和路由网址等额外字段', () => {
  const example = { version: 1, date: '2026-12-14', source: 'fixture', sites: [
    { site: 'docs.example.test', generation: 1, active: 3, matched: 4, mismatch: 0 },
  ] };
  expect(isPublicDirectory(example)).toBe(true);
  expect(isPublicDirectory({ ...example, user: 'private' })).toBe(false);
  expect(isPublicDirectory({ ...example, sites: [{ ...example.sites[0], reason: '内部备注' }] })).toBe(false);
  expect(isPublicDirectory({ ...example, sites: [{ ...example.sites[0], site: 'docs.example.test/private' }] })).toBe(false);
});

describe.skipIf(!databaseUrl || !redisUrl)('Web 控制台集成', () => {
  let database: ReturnType<typeof openGovernanceDatabase>;
  let redis: ReturnType<typeof openGovernanceRedis>;
  let app: ReturnType<typeof createApp>;
  let github = 0;
  let client = 10;
  const startId = Math.floor(Date.now() / 100) * 10;
  const authorized = { user: startId + 1, maintainer: startId + 2, admin: startId + 3 };
  const mocks = (async (input: string) => input.includes('access_token')
    ? Response.json({ access_token: 'gho_only_a_fixture_token' }) : Response.json({ id: github })) as typeof fetch;

  beforeAll(async () => {
    if (new URL(databaseUrl!).pathname !== '/webguide_test' || new URL(redisUrl!).pathname !== '/15') throw new Error('请选择隔离测试库。');
    database = openGovernanceDatabase(databaseUrl!);
    await migrateGovernanceDatabase(database);
    redis = openGovernanceRedis(redisUrl!);
    await vi.waitFor(() => expect(redis.command(['PING'])).resolves.toBe('PONG'));
    const catalog = withDirectoryCache(createGovernedCatalog(database), createDirectoryCache(redis));
    const console = createConsoleService(database, redis, { clientId: 'fixture', clientSecret: 'fixture' }, 100000, mocks);
    app = createApp(undefined, undefined, undefined, undefined, { catalog, console, outcomes: createGovernanceOutcomes(database),
      operator: { token, actor: 'local-cli' }, close: () => database.end() });
    for (const [role, id] of Object.entries(authorized)) await changeConsoleRole(database, String(id), role as ConsoleRole, 'fixture', '测试权限');
  });
  afterAll(async () => { redis?.close(); if (app) await app.close(); else await database?.end(); });

  async function start(account: number) {
    github = account;
    const ip = '192.0.2.' + ++client;
    const login = await app.inject({ method: 'POST', url: consoleApi + '/login', payload: {}, headers: { origin: hostedOrigin }, remoteAddress: ip });
    expect(login.statusCode, login.body).toBe(200);
    const state = new URL(login.json().authorize).searchParams.get('state');
    expect(state).toBeTruthy();
    const callback = `${hostedAuthPath}/callback?state=${state}&code=fixture-code`;
    const cookie = String(login.headers['set-cookie']).split(';')[0];
    return { callback, ip, cookie };
  }

  async function login(role: ConsoleRole) {
    const details = await start(authorized[role]);
    const response = await app.inject({ url: details.callback, headers: { cookie: details.cookie }, remoteAddress: details.ip });
    expect(response.headers.location).toBe('/console/');
    const cookies = response.headers['set-cookie'] as string[];
    const cookie = cookies.find(value => value.startsWith(webSessionCookie + '='))!.split(';')[0];
    const session = await app.inject({ url: consoleApi + '/session', headers: { cookie } });
    expect(session.statusCode).toBe(200);
    expect(session.json().role).toBe(role);
    return { origin: hostedOrigin, cookie, 'x-webguide-csrf': session.json().csrf as string };
  }

  it('Web 认证通过同域回调，拒绝登录串号、重复兑换、未登记用户和其他来源', async () => {
    expect((await app.inject({ method: 'POST', url: consoleApi + '/login', payload: {}, headers: { origin: 'https://other.example.test' } })).statusCode).toBe(403);
    const signIn = await start(authorized.user);
    expect((await app.inject({ url: signIn.callback, remoteAddress: signIn.ip })).statusCode).toBe(403);
    const complete = await app.inject({ url: signIn.callback, headers: { cookie: signIn.cookie }, remoteAddress: signIn.ip });
    expect(complete.headers.location).toBe('/console/');
    const cookie = (complete.headers['set-cookie'] as string[])[1];
    expect(cookie).toMatch(/Secure; HttpOnly; SameSite=Lax/);
    const repeated = await app.inject({ url: signIn.callback, headers: { cookie: signIn.cookie }, remoteAddress: signIn.ip });
    expect(repeated.headers.location).toBe('/console/?login=denied');
    const denied = await start(startId + 9);
    expect((await app.inject({ url: denied.callback, headers: { cookie: denied.cookie }, remoteAddress: denied.ip })).headers.location)
      .toBe('/console/?login=denied');
    // 扩展令牌和 CLI 令牌都不能承担 Web 会话的角色。
    expect((await app.inject({ url: base + '/sites', headers: { authorization: 'Bearer ' + token } })).statusCode).toBe(401);
    expect((await app.inject({ url: consoleApi + '/session', headers: { authorization: 'Bearer ' + cookie.split(';')[0].split('=')[1] } })).statusCode).toBe(401);
    expect((await app.inject({ url: hostedGuidePath, method: 'POST', payload: {}, headers: { cookie } })).statusCode).toBe(404);
  });

  it('维护者审核，管理员预览并发布，过时世代返回 409，回滚生成新世代', async () => {
    const user = await login('user');
    const reviewer = await login('maintainer');
    const admin = await login('admin');
    const site = 'console-' + randomUUID() + '.example.test';
    const candidate = await app.inject({ method: 'POST', url: '/api/v2/experience/candidates',
      payload: { site, term: 'Export', query: 'Export', panel: { role: 'table', label: 'Results' } } });
    expect(candidate.statusCode, candidate.body).toBe(202);
    const { candidateId } = candidate.json();
    const payload = { site, candidateId, status: 'approved', reason: '现场核验通过' };
    const post = (name: string, data: object, headers: typeof admin) => app.inject({ method: 'POST', url: base + '/' + name, payload: data, headers });
    expect((await app.inject({ url: base + '/sites', headers: user })).statusCode).toBe(403);
    expect((await post('review', payload, { ...reviewer, origin: 'https://other.example.test' })).statusCode).toBe(403);
    expect((await post('review', payload, { ...reviewer, 'x-webguide-csrf': admin['x-webguide-csrf'] })).statusCode).toBe(403);
    expect((await post('review', payload, admin)).statusCode).toBe(403);
    expect((await post('review', payload, reviewer)).statusCode).toBe(200);
    const publish = { site, action: 'publish', candidateId, expectedGeneration: 0, reason: '发布已核对经验' };
    expect((await post('releases', publish, reviewer)).statusCode).toBe(403);
    expect((await post('preview', publish, admin)).json()).toMatchObject({ generation: 0, previousCount: 0, nextCount: 1 });
    const release = await post('releases', publish, admin);
    expect(release.statusCode, release.body).toBe(200);
    expect((await post('releases', publish, admin)).statusCode).toBe(409);
    const rollback = await post('releases', { ...publish, action: 'rollback', releaseId: release.json().releaseId, expectedGeneration: 1 }, admin);
    expect(rollback.json()).toMatchObject({ generation: 2 });
    const overview = await app.inject({ url: base + '/site', query: { site }, headers: admin });
    expect(overview.json()).toMatchObject({ generation: 2, days: expect.any(Array), entries: [expect.objectContaining({ term: 'Export' })] });
    expect(overview.json().days).toHaveLength(30);
    expect(await rows(database, 'SELECT actor FROM governance_audit WHERE site = ? AND action = ?', [site, 'approved']))
      .toEqual([{ actor: 'github:' + authorized.maintainer }]);
    expect((await app.inject({ url: '/api/v2/admin/experience/candidates', query: { site }, headers: { authorization: 'Bearer ' + token } })).statusCode).toBe(200);
  });

  it('额度按本人读取，修改角色即时生效，退出后 Web 凭据失效', async () => {
    const admin = await login('admin');
    const user = await login('user');
    const key = randomUUID();
    const day = Math.floor(Date.now() / 86400000);
    await database.execute(`INSERT INTO hosted_attempts (request_id, attempt, github_id, utc_day, route, model, price_version, status,
      reserved_tokens, input_tokens, output_tokens, cost_microusd) VALUES (?, 1, ?, ?, 'fixture', 'fixture', 'test', 'measured', 7, 5, 2, 1)`,
    [key, String(authorized.admin), day]);
    const own = await app.inject({ url: consoleApi + '/usage', headers: admin });
    expect(own.json()).toMatchObject({ summaries: [{ tokens: 7 }] });
    const other = await app.inject({ url: consoleApi + '/usage?user=' + authorized.admin, headers: user });
    expect(other.json()).toMatchObject({ summaries: [] });
    await changeConsoleRole(database, String(authorized.admin), 'user', 'fixture', '撤销发布权限');
    expect((await app.inject({ url: base + '/sites', headers: admin })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: consoleApi + '/logout', payload: {}, headers: admin })).statusCode).toBe(204);
    expect((await app.inject({ url: consoleApi + '/session', headers: admin })).statusCode).toBe(401);
  });

  it('单模型复杂轮可正常工作，上游 429 后只调用一次', async () => {
    const config = readHostedConfig({ ...configEnv, WG_HOSTED_MODELS: JSON.stringify([singleModel]) })!;
    const fetchModel = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"kind":"blocked","instruction":"未看到导出入口。"}' } }] }))
      .mockResolvedValueOnce(new Response('', { status: 429 }));
    const gateway = createHostedGateway(config, createHostedMeter(database, config), undefined, fetchModel);
    const input = { githubId: String(authorized.user), request: { goal: '查找导出', feedback: '请检查当前标题',
      page: { title: '', site: 'docs.example.test', nodes: [], truncated: false }, reads: [], finishOnly: false },
    signal: new AbortController().signal, useExperience: false, allowOpenPage: false, report: vi.fn() };
    await expect(gateway({ ...input, requestId: randomUUID() })).resolves.toMatchObject({ kind: 'blocked' });
    await expect(gateway({ ...input, requestId: randomUUID() })).rejects.toMatchObject({ code: 'upstream' });
    expect(fetchModel).toHaveBeenCalledTimes(2);
  });
});
