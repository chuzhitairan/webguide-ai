import type { GovernanceRedis } from '../governance/redis.js';
import { redisClock, redisPrefix, runScript } from '../governance/redis.js';

/**
 * 托管 SSE 流并发闸门（全局最多 8 路并发、单账号最多 2 路并发）。
 * 用 ZSET 成员的 score 保存每条流的租期到期时间：正常结束时显式 `ZREM` 释放，
 * 若进程异常崩溃，租约到期后会被后续请求的 `ZREMRANGEBYSCORE` 自动回收。
 */

const acquire = `
${redisClock}
for i, key in ipairs(KEYS) do
  redis.call('ZREMRANGEBYSCORE', key, '-inf', now)
  if redis.call('ZCARD', key) >= tonumber(ARGV[2 + i]) then return 0 end
end
for _, key in ipairs(KEYS) do
  redis.call('ZADD', key, now + ARGV[2], ARGV[1])
  redis.call('PEXPIRE', key, ARGV[2])
end
return 1`;
const remove = `for _, key in ipairs(KEYS) do redis.call('ZREM', key, ARGV[1]) end; return 1`;

export function createHostedSlots(redis: GovernanceRedis) {
  return async (githubId: string, requestId: string, leaseMs: number) => {
    const base = redisPrefix + 'hosted:active';
    const keys = [base, base + ':' + githubId];
    const acquired = await runScript(redis, acquire, keys, [requestId, leaseMs, 8, 2]);
    if (acquired !== 1) return;
    // 网关进程异常退出时，租期会回收占用。
    return async () => { await runScript(redis, remove, keys, [requestId]); };
  };
}
