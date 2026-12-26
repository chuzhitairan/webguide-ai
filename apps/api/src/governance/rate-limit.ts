import { createHash, randomUUID } from 'node:crypto';
import { GovernanceError } from './catalog.js';
import { redisClock, redisPrefix, runScript } from './redis.js';
import type { GovernanceRedis } from './redis.js';

/**
 * 基于 Redis ZSET 的双维度原子滑动窗口限流器（全局总量 + 单来源配额）。
 *
 * 设计要点：
 * 1. **先校验后写入（Reject-Before-Insert）**：脚本先清理滑出窗口的旧成员并同时检查总配额与单来源配额；
 *    只有全部放行时才执行 `ZADD`，避免恶意刷流量时被拒请求反向撑爆 Redis 内存。
 * 2. **来源哈希隔离**：IP 或账号标识经 SHA-256 摘要后拼接为键名，既防特殊字符注入，也不在 Redis 中留存明文 IP。
 * 3. **精确 Retry-After**：超限时取出窗口内最早一条记录的时间戳，算出还需等待多少秒才能腾出首个配额。
 */

export type WriteScope = 'candidate' | 'distribution' | 'outcome' | 'arrival';
export type AdmitWrite = (scope: WriteScope, source: string) => Promise<void>;
const windowMs = 60_000;

const slidingWindow = `
${redisClock}
local window = tonumber(ARGV[2])
for i, key in ipairs(KEYS) do
  redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
  if redis.call('ZCARD', key) >= tonumber(ARGV[i + 2]) then
    local first = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    -- 最早记录滑出窗口的时刻为 first + window，向上取整得到客户端应等待的秒数。
    return math.ceil((tonumber(first[2]) + window - now) / 1000)
  end
end
-- 先查总配额和各来源，再一次性登记，避免被拒绝的请求增加存储量。
for _, key in ipairs(KEYS) do
  redis.call('ZADD', key, now, ARGV[1])
  redis.call('PEXPIRE', key, window)
end
return 0`;

export function createSharedWindow(redis: GovernanceRedis, scope: string, limits: { total: number; source: number }) {
  const key = redisPrefix + 'limit:' + scope;
  return async (source: string) => {
    const digest = createHash('sha256').update(source).digest('hex');
    const retryAfter = await runScript(redis, slidingWindow, [key, `${key}:${digest}`],
      [randomUUID(), windowMs, limits.total, limits.source]) as number;
    if (retryAfter > 0) throw new GovernanceError(429, '请求过多，请稍后重试。', retryAfter);
  };
}

export function createGovernanceWriteLimit(redis: GovernanceRedis): AdmitWrite {
  const limiters = {
    candidate: createSharedWindow(redis, 'candidate', { total: 120, source: 40 }),
    distribution: createSharedWindow(redis, 'distribution', { total: 120, source: 60 }),
    outcome: createSharedWindow(redis, 'outcome', { total: 120, source: 60 }),
    arrival: createSharedWindow(redis, 'arrival', { total: 120, source: 60 }),
  };
  return (scope, source) => limiters[scope](source);
}
