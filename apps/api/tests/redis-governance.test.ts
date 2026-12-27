import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { experienceEvidencePath } from '@webguide/shared/experience-evidence';
import { governedCandidatesPath, governedCatalogPath } from '@webguide/shared/shared-lookup';
import { createApp } from '../src/app.js';
import { createMysqlArrivalHintStore } from '../src/governance/arrival-hints.js';
import { defaultAutoGovernanceConfig, observerFromRequest } from '../src/governance/auto-governance.js';
import { createGovernedCatalog } from '../src/governance/catalog.js';
import { migrateGovernanceDatabase, openGovernanceDatabase, rows } from '../src/governance/database.js';
import { createDirectoryCache, withDirectoryCache } from '../src/governance/directory-cache.js';
import { createOutboxWorker } from '../src/governance/outbox.js';
import { createGovernanceOutcomes } from '../src/governance/outcomes.js';
import { createGovernanceWriteLimit, createSharedWindow } from '../src/governance/rate-limit.js';
import { memoryHigh, memoryLow, openGovernanceRedis, redisPrefix } from '../src/governance/redis.js';

const databaseUrl = process.env.WG_TEST_MYSQL_URL;
const redisUrl = process.env.WG_TEST_REDIS_URL;
const siteName = () => randomUUID() + '.example.test';
const actor = 'redis-integration';
const stream = redisPrefix + 'outbox';

describe.skipIf(!redisUrl || !databaseUrl)('Redis 目录、限流和 Outbox', () => {
  let database: ReturnType<typeof openGovernanceDatabase>;
  let redis: ReturnType<typeof openGovernanceRedis>;
  let catalog: ReturnType<typeof createGovernedCatalog>;

  beforeAll(async () => {
    if (new URL(redisUrl!).pathname !== '/15' || new URL(databaseUrl!).pathname !== '/webguide_test') {
      throw new Error('请选择独立的 Redis 15 号测试库和 MySQL webguide_test。');
    }
    redis = openGovernanceRedis(redisUrl!);
    await vi.waitFor(() => expect(redis.command(['PING'])).resolves.toBe('PONG'));
    database = openGovernanceDatabase(databaseUrl!);
    await migrateGovernanceDatabase(database);
    catalog = createGovernedCatalog(database);
  });
  beforeEach(async () => { await redis.command(['FLUSHDB']); });
  afterAll(async () => { redis?.close(); await database?.end(); });

  async function publish(site: string) {
    const candidate = await catalog.submit({ site, term: 'CSV', query: 'export CSV', panel: { label: 'Export', role: 'table' } }, 'public');
    await catalog.review(site, candidate.candidateId, 'approved', actor, '现场确认');
    return catalog.release(site, 0, { action: 'publish', candidateId: candidate.candidateId }, actor, '初次发布');
  }

  it('冷读合并，热读不访问 MySQL，Redis 断开时读回源且写提交返回 503', async () => {
    const site = siteName();
    const release = await publish(site);
    let offline = false;
    const transport = { ...redis, command: (args: string[]) => offline ? Promise.reject(new Error('Redis 已断开')) : redis.command(args) };
    const read = vi.spyOn(catalog, 'read');
    const decorated = withDirectoryCache(catalog, createDirectoryCache(transport));
    const reads = await Promise.all(Array.from({ length: 10 }, () => decorated.read(site)));
    expect(read).toHaveBeenCalledTimes(1);
    expect(reads.every(result => result.releaseId === release.releaseId)).toBe(true);
    expect((await decorated.read(site)).releaseId).toBe(release.releaseId);
    expect(read).toHaveBeenCalledTimes(1);

    offline = true;
    const app = createApp(undefined, undefined, undefined, {
      catalog: decorated, outcomes: createGovernanceOutcomes(database),
      arrivalHints: createMysqlArrivalHintStore(database),
      admitWrite: createGovernanceWriteLimit(transport),
      close: async () => {},
    });
    try {
      const fallback = await app.inject({ url: governedCatalogPath, query: { site } });
      expect(fallback.statusCode).toBe(200);
      expect(fallback.json().entries).toHaveLength(1);
      expect(read).toHaveBeenCalledTimes(2);
      const denied = await app.inject({ method: 'POST', url: governedCandidatesPath,
        payload: { site, term: 'CSV', query: 'export CSV', panel: { label: 'Export', role: 'table' } } });
      expect(denied.statusCode).toBe(503);
      const deniedArrival = await app.inject({
        method: 'POST', url: experienceEvidencePath,
        payload: { kind: 'arrival', site, runId: randomUUID(), proof: { key: 'a'.repeat(64), destinationKey: 'b'.repeat(64), area: 'main' } },
      });
      expect(deniedArrival.statusCode).toBe(503);
    } finally {
      read.mockRestore();
      await app.close();
    }
  });

  it('回填世代单调，迟到旧快照和缓存重启前的读取都不能覆盖已发布目录', async () => {
    const cache = createDirectoryCache(redis);
    const decorated = withDirectoryCache(catalog, cache);
    const site = siteName();
    await publish(site);
    const lease = await cache.probe(site);
    const before = await decorated.read(site);
    const changed = await decorated.release(site, before.generation, { action: 'pause', experienceId: before.entries[0].id }, actor, '停用');
    expect(changed.synchronization).toBe('current');
    expect(await cache.fill(before, lease)).toBe(0);
    expect(await decorated.read(site)).toMatchObject({ generation: 2, entries: [] });
    const staleLease = await cache.probe(site);
    await redis.command(['FLUSHDB']);
    expect(await cache.fill(before, staleLease)).toBe(0);
    expect(await decorated.read(site)).toMatchObject({ generation: 2, entries: [] });
  });

  it('目录与流触顶仍可限流，容量恢复后积压排空，重复交付只计一次', async () => {
    const limits = { sites: 1, entries: 30, bytes: 4096, leaseMs: 250, memoryHigh, memoryLow };
    const cache = createDirectoryCache(redis, limits);
    const worker = createOutboxWorker(database, redis, cache);
    await worker.initialize();
    // 同一测试库也用于 2A，先消化它生成的事件。
    for (let i = 0; i < 50 && await worker.dispatch(); i++) await worker.consume();
    await redis.command(['FLUSHDB']);
    await worker.initialize();
    const site = siteName();
    await publish(site);
    const snapshot = await catalog.read(site);
    expect(await cache.fill(snapshot, await cache.probe(site))).toBe(1);
    const second = { ...snapshot, site: siteName(), entries: [] };
    expect(await cache.fill(second, await cache.probe(second.site))).toBe(2);
    const shortQueue = createOutboxWorker(database, redis, cache, {
      maxEntries: 1, resumeEntries: 0, bytes: 2048, memoryHigh, memoryLow, leaseMs: 250,
    });
    const entry = snapshot.entries[0];
    const outcomes = createGovernanceOutcomes(database);
    const version = { site, id: entry.id, versionId: entry.versionId, installId: randomUUID() };
    const issued = await outcomes.issue(version);
    await outcomes.record({ ...version, credential: issued.credential, outcome: 'matched' });
    expect(await shortQueue.dispatch()).toBe(1);
    expect(await shortQueue.dispatch()).toBe(0);
    expect(await redis.command(['XLEN', stream])).toBe(1);
    const limiter = createSharedWindow(redis, 'integration', { total: 2, source: 1 });
    await expect(limiter('source-a')).resolves.toBeUndefined();
    await expect(limiter('source-a')).rejects.toMatchObject({ statusCode: 429, retryAfter: expect.any(Number) });
    await expect(limiter('source-b')).resolves.toBeUndefined();
    await expect(limiter('source-c')).rejects.toMatchObject({ statusCode: 429 });
    await shortQueue.consume();
    expect(await shortQueue.dispatch()).toBe(1);
    expect(await shortQueue.consume()).toBe(1);
    const [event] = await rows<{ id: string; finished_at: number }>(database, `SELECT CAST(o.id AS CHAR) AS id, o.finished_at
      FROM experience_outbox o JOIN governed_outcomes g ON g.distribution_id = o.subject_id
      WHERE o.kind = 'outcome' AND g.version_id = ?`, [version.versionId]);
    expect(event.finished_at).toBeGreaterThan(0);
    await redis.command(['XADD', stream, '*', 'event', event.id]);
    expect(await shortQueue.consume()).toBe(1);
    expect(await rows(database, 'SELECT matched, mismatch FROM experience_outcome_daily WHERE version_id = ?',
      [version.versionId])).toEqual([{ matched: 1, mismatch: 0 }]);
    await setTimeout(350);
    const emptySite = await cache.probe(second.site);
    expect(await cache.fill(second, emptySite)).toBe(0); // 清理过期记录后，旧命名空间不可回填。
    expect(await cache.fill(second, await cache.probe(second.site))).toBe(1);
  });

  it('自动晋升通过 withDirectoryCache.submit() 立即失效旧缓存，热读立刻可见新版本', async () => {
    const autoCatalog = createGovernedCatalog(database, Date.now, {
      ...defaultAutoGovernanceConfig, enabled: true, minPromoteSources: 3,
    });
    const decorated = withDirectoryCache(autoCatalog, createDirectoryCache(redis));
    const site = siteName();
    // 先将空目录写入 Redis 缓存（generation = 0）。
    expect(await decorated.read(site)).toMatchObject({ site, generation: 0, entries: [] });

    const entry = { site, term: 'Keyboard shortcuts', query: 'shortcuts', panel: { label: 'Help', role: 'dialog' } };
    for (let i = 1; i <= 2; i++) {
      const pending = await decorated.submit(entry, 'public', observerFromRequest(`198.51.100.${i}`, randomUUID()));
      expect(pending.status).toBe('pending');
    }
    const promoted = await decorated.submit(entry, 'public', observerFromRequest('198.51.100.3', randomUUID()));
    expect(promoted.status).toBe('approved');
    expect(promoted.promoted).toMatchObject({ site, generation: 1 });

    // 缓存已被 advance() 推进失效，下一次读取直接返回新晋升的 generation 1，而非旧空快照。
    const fresh = await decorated.read(site);
    expect(fresh).toMatchObject({ site, generation: 1, entries: [{ term: 'Keyboard shortcuts' }] });
  });

  it('发布提交后缓存同步失败，待处理事件经 Redis 丢失和租约恢复后刷新目录', async () => {
    const site = siteName();
    await publish(site);
    const cache = createDirectoryCache(redis);
    const worker = createOutboxWorker(database, redis, cache, {
      maxEntries: 2000, resumeEntries: 1500, bytes: 4 * 1024 * 1024, memoryHigh, memoryLow, leaseMs: 100,
    });
    await worker.initialize();
    for (let i = 0; i < 50 && await worker.dispatch(); i++) await worker.consume();
    const decorated = withDirectoryCache(catalog, cache);
    const before = await decorated.read(site);
    const offline = withDirectoryCache(catalog, { ...cache, advance: async () => { throw new Error('offline'); } });
    expect(await offline.release(site, 1, { action: 'pause', experienceId: before.entries[0].id }, actor, '暂停分发'))
      .toMatchObject({ generation: 2, synchronization: 'pending' });
    expect(await worker.dispatch()).toBe(1);
    // 模拟 Redis 在消费者收到消息前丢失。主库仍保留事件和已提交的发布。
    await redis.command(['FLUSHDB']);
    await worker.initialize();
    await vi.waitFor(() => expect(worker.dispatch()).resolves.toBe(1), { timeout: 1000, interval: 30 });
    expect(await worker.consume()).toBe(1);
    expect(await decorated.read(site)).toMatchObject({ generation: 2, entries: [] });
    expect(await worker.dispatch()).toBe(0);
  });

  it('超过实例内存水位暂停接收缓存，降低到恢复水位后继续，限流不受影响', async () => {
    const usedMemory = async () => {
      const info = String(await redis.command(['INFO', 'memory']));
      return Number(/used_memory:(\d+)/.exec(info)?.[1]);
    };
    const base = await usedMemory();
    const cache = createDirectoryCache(redis, { sites: 2, entries: 30, bytes: 4096, leaseMs: 30_000,
      memoryHigh: base + 512 * 1024, memoryLow: base + 256 * 1024 });
    const snapshot = { site: siteName(), generation: 0, releaseId: null, entries: [] };
    await redis.command(['SET', 'integration-pressure', 'x'.repeat(1024 * 1024)]);
    expect(await cache.fill(snapshot, await cache.probe(snapshot.site))).toBe(2);
    const limiter = createSharedWindow(redis, 'pressure', { total: 2, source: 1 });
    await expect(limiter('pressure-source')).resolves.toBeUndefined();
    await redis.command(['DEL', 'integration-pressure']);
    await vi.waitFor(async () => {
      expect(await cache.fill(snapshot, await cache.probe(snapshot.site))).toBe(1);
    });
  });
});
