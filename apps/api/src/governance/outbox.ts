import { randomUUID } from 'node:crypto';
import type { Pool } from 'mysql2/promise';
import { isExperienceSite } from '@webguide/shared/shared-lookup';
import { inTransaction, rows } from './database.js';
import type { createDirectoryCache } from './directory-cache.js';
import { memoryGate, memoryHigh, memoryLow, pressureKey, redisPrefix, runScript } from './redis.js';
import type { GovernanceRedis } from './redis.js';

/**
 * Transactional Outbox 搬运与消费引擎（MySQL `experience_outbox` → Redis Stream）。
 *
 * 端到端可靠性闭环：
 * 1. **滞回背压入队（`publish` Lua）**：同一段 Lua 既用于预询可用配额（仅传 5 个容量参数），
 *    也用于真正执行 `XADD`；队列长度触及上限或 Redis 内存高水位时拉起暂停标志，降到恢复水位才重启投递。
 * 2. **无锁争抢认领（`dispatch`）**：MySQL 侧用 `FOR UPDATE SKIP LOCKED` 批量认领到期行并写 `lease_until`，
 *    若只成功入队了前 `sent` 条，在 `finally` 中立即释放未入队行的租约；已入队行若遇 Redis 丢数据，会在租约到期后重新投递。
 * 3. **崩溃接管与幂等清理（`consume`）**：先 `XAUTOCLAIM` 接管挂死消费者超时的待确认消息，再 `XREADGROUP` 读新消息；
 *    每条事件在 MySQL 行锁下幂等执行，完成后以 Lua 原子执行 `XACK + XDEL` 及时回收 Stream 内存。
 * 4. **指数退避与死信上限**：处理失败时按 `2^attempts` 秒持久化下次重试时间，连续失败达到 `maxAttempts` 次标记 `failed_at` 停止无限重试。
 */

const stream = redisPrefix + 'outbox';
const backpressure = stream + ':paused';
const group = 'webguide';
const batchSize = 50;
const maxAttempts = 8;
const defaults = { maxEntries: 2_000, resumeEntries: 1_500, bytes: 4 * 1024 * 1024,
  memoryHigh, memoryLow, leaseMs: 30_000 };
const publish = `
${memoryGate}
local length = redis.call('XLEN', KEYS[1])
-- 流里只有 20 位以内的十进制 ID。按每个 2 KiB 预留键、列表和待确认记录的成本。
local maximum = math.min(tonumber(ARGV[1]), math.floor(tonumber(ARGV[3]) / 2048))
local resume = math.min(tonumber(ARGV[2]), math.floor(maximum * 0.75))
if underPressure(KEYS[3], tonumber(ARGV[4]), tonumber(ARGV[5])) or length >= maximum then
  redis.call('SET', KEYS[2], '1'); return 0
end
if redis.call('EXISTS', KEYS[2]) == 1 and length > resume then return 0 end
redis.call('DEL', KEYS[2])
local count = math.min(maximum - length, #ARGV - 5)
-- 仅传入 5 个容量参数时为“预查询模式”，直接返回本批允许从 MySQL 认领的条数。
if #ARGV == 5 then return math.min(50, maximum - length) end
for i = 1, count do redis.call('XADD', KEYS[1], '*', 'event', ARGV[5 + i]) end
if length + count >= maximum then redis.call('SET', KEYS[2], '1') end
return count`;
// 仅当 XACK 确认成功后才执行 XDEL，避免消息未被确认就被提前删掉。
const finish = `
if redis.call('XACK', KEYS[1], ARGV[1], ARGV[2]) == 1 then
  return redis.call('XDEL', KEYS[1], ARGV[2])
end
return 0`;

type Entry = [messageId: string, fields: string[]];
type Event = { kind: 'catalog-refresh' | 'outcome'; subject_id: string; payload: string; attempts: number; ready_at: number;
  finished_at: number | null; failed_at: number | null };
type Cache = Pick<ReturnType<typeof createDirectoryCache>, 'advance'>;

export function createOutboxWorker(database: Pool, redis: GovernanceRedis, cache: Cache, limits = defaults) {
  const consumer = randomUUID();
  const streamKeys = [stream, backpressure, pressureKey];
  const capacity = [limits.maxEntries, limits.resumeEntries, limits.bytes, limits.memoryHigh, limits.memoryLow];
  let reclaimCursor = '0-0';

  async function dispatch() {
    const available = Math.min(batchSize, Number(await runScript(redis, publish, streamKeys, capacity)));
    if (!available) return 0;
    const time = Date.now();
    const leaseUntil = time + limits.leaseMs;
    const ids = await inTransaction(database, async connection => {
      // SKIP LOCKED 跳过正被其他事务锁定的行，让多消费者并发轮询不互相阻塞。
      const pending = await rows<{ id: string }>(connection, `SELECT CAST(id AS CHAR) AS id FROM experience_outbox
        WHERE finished_at IS NULL AND failed_at IS NULL AND ready_at <= ? AND (lease_until IS NULL OR lease_until <= ?)
        ORDER BY ready_at, experience_outbox.id LIMIT ? FOR UPDATE SKIP LOCKED`, [time, time, available]);
      const ids = pending.map(event => event.id);
      if (ids.length) await connection.execute(`UPDATE experience_outbox SET lease_until = ?
        WHERE id IN (${ids.map(() => '?').join(', ')})`, [leaseUntil, ...ids]);
      return ids;
    });
    if (!ids.length) return 0;
    let sent = 0;
    try {
      sent = Number(await runScript(redis, publish, streamKeys, [...capacity, ...ids]));
    } finally {
      // 只释放还没入队的行。Redis 丢数据时，已入队的行在租约到期后会再投递。
      const unsent = ids.slice(sent);
      if (unsent.length) await database.execute(`UPDATE experience_outbox SET lease_until = NULL
        WHERE lease_until = ? AND id IN (${unsent.map(() => '?').join(', ')})`, [leaseUntil, ...unsent]);
    }
    return sent;
  }

  async function processEvent(id: string) {
    try {
      await inTransaction(database, async connection => {
        const [event] = await rows<Event>(connection, `SELECT kind, subject_id, payload, attempts, ready_at, finished_at, failed_at
          FROM experience_outbox WHERE id = ? FOR UPDATE`, [id]);
        if (!event || event.finished_at !== null || event.failed_at !== null || event.ready_at > Date.now()) return;
        if (event.kind === 'catalog-refresh') {
          const { site, generation } = JSON.parse(event.payload) as { site: unknown; generation: unknown };
          if (!isExperienceSite(site) || typeof generation !== 'number' || !Number.isInteger(generation) || generation < 1) {
            throw new Error('经验目录刷新事件格式无效。');
          }
          await cache.advance(site, generation);
        } else {
          await connection.execute(`INSERT INTO experience_outcome_daily (version_id, utc_day, matched, mismatch)
            SELECT version_id, FLOOR(observed_at / 86400000), outcome = 'matched', outcome = 'mismatch'
            FROM governed_outcomes WHERE distribution_id = ?
            ON DUPLICATE KEY UPDATE
              matched = experience_outcome_daily.matched + (outcome = 'matched'),
              mismatch = experience_outcome_daily.mismatch + (outcome = 'mismatch')`, [event.subject_id]);
        }
        await connection.execute('UPDATE experience_outbox SET finished_at = ?, lease_until = NULL WHERE id = ?', [Date.now(), id]);
      });
    } catch (error) {
      // 重试次数、下次时间和终止状态都是持久的。MySQL 写失败时保留 Redis 的待确认消息。
      const time = Date.now();
      await database.execute(`UPDATE experience_outbox SET
        failed_at = IF(attempts + 1 >= ?, ?, NULL), ready_at = ? + 1000 * POW(2, attempts),
        lease_until = NULL, attempts = attempts + 1
        WHERE id = ? AND finished_at IS NULL AND failed_at IS NULL AND ready_at <= ?`, [maxAttempts, time, time, id, time]);
      console.warn('[experience-outbox] 事件处理失败', { eventId: id, code: (error as { code?: string }).code });
    }
  }

  async function consume() {
    const claimed = await redis.command(['XAUTOCLAIM', stream, group, consumer, String(limits.leaseMs),
      reclaimCursor, 'COUNT', String(batchSize)]) as [string, Entry[], string[]];
    reclaimCursor = claimed[0];
    const received = await redis.command(['XREADGROUP', 'GROUP', group, consumer, 'COUNT', String(batchSize),
      'STREAMS', stream, '>']) as [string, Entry[]][] | null;
    const messages = [...claimed[1], ...(received?.[0]?.[1] ?? [])];
    for (const [message, [field, id]] of messages) {
      if (field === 'event' && /^[1-9]\d{0,19}$/.test(id)) await processEvent(id);
      await runScript(redis, finish, [stream], [group, message]);
    }
    return messages.length;
  }

  async function initialize() {
    await redis.command(['XGROUP', 'CREATE', stream, group, '0', 'MKSTREAM']).catch((error: Error) => {
      if (!error.message.startsWith('BUSYGROUP')) throw error;
    });
  }

  return { initialize, dispatch, consume };
}
