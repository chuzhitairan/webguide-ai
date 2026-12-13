import { createHash, randomUUID } from 'node:crypto';
import { GovernanceError } from './catalog.js';
import { redisPrefix, runScript } from './redis.js';
import type { GovernanceRedis } from './redis.js';

export type WriteScope = 'candidate' | 'distribution' | 'outcome';
export type AdmitWrite = (scope: WriteScope, source: string) => Promise<void>;
const windowMs = 60_000;

const slidingWindow = `
local time = redis.call('TIME')
local now = time[1] * 1000 + math.floor(time[2] / 1000)
local window = tonumber(ARGV[2])
for i, key in ipairs(KEYS) do
  redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
  if redis.call('ZCARD', key) >= tonumber(ARGV[i + 2]) then
    local first = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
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
  };
  return (scope, source) => limiters[scope](source);
}
