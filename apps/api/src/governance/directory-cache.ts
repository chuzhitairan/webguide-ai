import { randomUUID } from 'node:crypto';
import type { CatalogSnapshot, GovernedCatalog } from './catalog.js';
import { memoryGate, memoryHigh, memoryLow, pressureKey, redisClock, redisPrefix, runScript } from './redis.js';
import type { GovernanceRedis } from './redis.js';

/**
 * 基于 Redis Lua 的单调世代目录缓存与防击穿装饰器。
 *
 * 解决三个经典缓存一致性难题：
 * 1. **迟到回填覆盖新发布**：缓存读未命中前先 `probe()` 领取当前 `epoch` 和租约期限；
 *    发布推进或 Redis 重启后 `epoch`/世代号单调递增，旧查询的 `fill()` 会被拒绝（返回 `0`）。
 * 2. **热点冷读缓存击穿**：`withDirectoryCache` 内部用 `inFlight` Map 做进程内 Single-Flight 合并，
 *    同一站点并发未命中时只向 MySQL 发起一次回源查询。
 * 3. **有界内存预算**：除 Redis 全局滞回水位外，还单独追踪缓存站点数、总条目数与估算字节数，
 *    满载时优先清理已过期租约，绝不让目录缓存挤占限流器的内存。
 */

const defaults = { sites: 500, entries: 15_000, bytes: 16 * 1024 * 1024, leaseMs: 30_000,
  memoryHigh, memoryLow };
// KEYS[1..5] 依次为：缓存纪元 epoch、站点元数据 Hash、站点快照 Hash、租约到期时间 ZSET、预算计数器 Hash；
// store 脚本额外传入 KEYS[6] 作为全局内存背压标记键（pressureKey）。
const cacheKeys = ['epoch', 'metadata', 'data', 'leases', 'counts'].map(key => redisPrefix + 'directory:' + key);
const probe = `
${redisClock}
local epoch = redis.call('GET', KEYS[1])
if not epoch then
  epoch = ARGV[2]
  redis.call('SET', KEYS[1], epoch)
end
local deadline = tonumber(redis.call('ZSCORE', KEYS[4], ARGV[1]) or '0')
local payload = false
if deadline > now then payload = redis.call('HGET', KEYS[3], ARGV[1]) end
return {epoch, now, payload}`;

/**
 * 双模式原子写入脚本（同时服务于“读取回填 fill”与“发布推进 advance”）：
 * - KEYS[1..6]：epoch / metadata / data / leases / counts / pressureKey
 * - ARGV[1..12]：site, epoch, nonce, generation, deadline, payload, entries,
 *                siteLimit, entryLimit, byteLimit, memoryHigh, memoryLow
 * - 模式区分：`payload == ''` 表示发布推进（只递增世代并删除旧快照，不塞新内容）；
 *             非空 `payload` 表示读未命中后的回填。
 * - 返回码含义：
 *   - `0`：租约失效或世代落后（回填被拒，调用方需重探并二次回源避免下发已撤回版本）；
 *   - `1`：写入/推进成功（或发布推进已完成失效处理）；
 *   - `2`：触发内存水位或预算上限，本次跳过缓存写入但可直接返回刚读到的主库结果。
 */
const store = `
${redisClock}
${memoryGate}
local site, epoch, nonce, generation, deadline, payload = ARGV[1], ARGV[2], ARGV[3], tonumber(ARGV[4]), tonumber(ARGV[5]), ARGV[6]
local entries, siteLimit, entryLimit, byteLimit = tonumber(ARGV[7]), tonumber(ARGV[8]), tonumber(ARGV[9]), tonumber(ARGV[10])
local advance = payload == ''
local currentEpoch = redis.call('GET', KEYS[1])
if not advance and (currentEpoch ~= epoch or deadline <= now) then return 0 end
local function meta(name)
  local json = redis.call('HGET', KEYS[2], name)
  if json then return cjson.decode(json) end
  return {0, 0, 0}
end
local old = meta(site)
if generation < old[1] then return advance and 1 or 0 end
if advance and generation == old[1] and old[3] > 0 then return 1 end
local function remove(name, item)
  redis.call('HDEL', KEYS[2], name)
  redis.call('HDEL', KEYS[3], name)
  redis.call('ZREM', KEYS[4], name)
  redis.call('HINCRBY', KEYS[5], 'entries', -item[2])
  redis.call('HINCRBY', KEYS[5], 'bytes', -item[3])
end
local function invalidateEpoch()
  redis.call('SET', KEYS[1], nonce)
end
local bytes = #payload + 4 * #site + 512
local function hasRoom()
  local counts = redis.call('HMGET', KEYS[5], 'entries', 'bytes')
  return (old[3] > 0 or redis.call('HLEN', KEYS[2]) < siteLimit)
      and tonumber(counts[1] or '0') + entries - old[2] <= entryLimit
      and tonumber(counts[2] or '0') + bytes - old[3] <= byteLimit
end
local pressure = underPressure(KEYS[6], tonumber(ARGV[11]), tonumber(ARGV[12]))
if pressure and not advance then return 2 end
if pressure and old[3] == 0 then invalidateEpoch(); return 1 end
if not hasRoom() then
  -- 清除已经到期的预算记录，并让清理前发出的数据库读取重新取证。
  local expired = redis.call('ZRANGEBYSCORE', KEYS[4], '-inf', now, 'LIMIT', 0, 50)
  for _, name in ipairs(expired) do
    if name ~= site then remove(name, meta(name)); invalidateEpoch() end
  end
  if not advance then return redis.call('GET', KEYS[1]) == epoch and 2 or 0 end
end
if not hasRoom() then
  -- 发布后至少清掉旧目录和旧查询的写入资格，即使当前没有预算存世代。
  if old[3] > 0 then remove(site, old) end
  invalidateEpoch()
  return 1
end
if not currentEpoch then invalidateEpoch() end
redis.call('HSET', KEYS[2], site, cjson.encode({generation, entries, bytes}))
if advance then redis.call('HDEL', KEYS[3], site) else redis.call('HSET', KEYS[3], site, payload) end
redis.call('ZADD', KEYS[4], deadline, site)
redis.call('HINCRBY', KEYS[5], 'entries', entries - old[2])
redis.call('HINCRBY', KEYS[5], 'bytes', bytes - old[3])
return 1`;

export function createDirectoryCache(redis: GovernanceRedis, limits = defaults) {
  const fingerprint = () => randomUUID();
  return {
    async probe(site: string) {
      const [epoch, time, payload] = await runScript(redis, probe, cacheKeys, [site, fingerprint()]) as
        [string, number, string | null];
      return { epoch, deadline: time + limits.leaseMs, value: payload ? JSON.parse(payload) as CatalogSnapshot : undefined };
    },
    async fill(snapshot: CatalogSnapshot, lease: { epoch: string; deadline: number }) {
      return runScript(redis, store, [...cacheKeys, pressureKey], [snapshot.site, lease.epoch, fingerprint(),
        snapshot.generation, lease.deadline, JSON.stringify(snapshot), snapshot.entries.length, limits.sites,
        limits.entries, limits.bytes, limits.memoryHigh, limits.memoryLow]);
    },
    async advance(site: string, generation: number) {
      await runScript(redis, store, [...cacheKeys, pressureKey], [site, '', fingerprint(), generation,
        Date.now() + limits.leaseMs, '', 0, limits.sites, limits.entries, limits.bytes, limits.memoryHigh, limits.memoryLow]);
    },
  };
}

export function withDirectoryCache(catalog: GovernedCatalog, cache: ReturnType<typeof createDirectoryCache>): GovernedCatalog {
  // 进程内 Single-Flight 表：同一站点的并发冷读复用同一个回源 Promise，防止瞬间击穿 MySQL。
  const inFlight = new Map<string, Promise<CatalogSnapshot>>();

  async function refill(site: string, lease?: Awaited<ReturnType<typeof cache.probe>>): Promise<CatalogSnapshot> {
    const snapshot = await catalog.read(site);
    if (!lease) return snapshot;
    const stored = await cache.fill(snapshot, lease).catch(() => undefined);
    if (stored !== 0) return snapshot;
    const current = await cache.probe(site).catch(() => undefined);
    if (current?.value) return current.value;
    // 本次 SQL 读取与发布、重启或清理重叠。重新查一次主库，避免把已撤回的版本发给客户端。
    const fresh = await catalog.read(site);
    if (current) await cache.fill(fresh, current).catch(() => {});
    return fresh;
  }

  return {
    ...catalog,
    async read(site) {
      const lease = await cache.probe(site).catch(() => undefined);
      // 缓存命中后仍按当前时间过滤过期条目，防止条目在 30 秒缓存租约期内刚过期就被继续下发。
      if (lease?.value) return { ...lease.value, entries: lease.value.entries.filter(entry => entry.expiresAt > Date.now()) };
      const pending = inFlight.get(site);
      if (pending) return pending;
      const request = refill(site, lease).finally(() => inFlight.delete(site));
      inFlight.set(site, request);
      return request;
    },
    async submit(...args) {
      const submitted = await catalog.submit(...args);
      if (submitted.promoted) {
        await cache.advance(submitted.promoted.site, submitted.promoted.generation).catch(() => {});
      }
      return submitted;
    },
    async release(...args) {
      const published = await catalog.release(...args);
      const synchronization = await cache.advance(published.site, published.generation)
        .then(() => 'current' as const, () => 'pending' as const);
      return { ...published, synchronization };
    },
  };
}
