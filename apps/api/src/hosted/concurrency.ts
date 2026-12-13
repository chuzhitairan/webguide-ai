import type { GovernanceRedis } from '../governance/redis.js';
import { redisPrefix, runScript } from '../governance/redis.js';

const acquire = `
local time = redis.call('TIME')
local now = time[1] * 1000 + math.floor(time[2] / 1000)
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
