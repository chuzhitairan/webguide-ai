import { createClient } from '@redis/client';

export const redisPrefix = 'wg:v2:';
export const pressureKey = redisPrefix + 'pressure';
export const memoryHigh = 64 * 1024 * 1024;
export const memoryLow = 56 * 1024 * 1024;

// Redis 执行这段判断及后续写入时，其他请求不能插入其间。
export const memoryGate = `
local function underPressure(key, high, low)
  local used = tonumber(string.match(redis.call('INFO', 'memory'), 'used_memory:(%d+)'))
  if used >= high then redis.call('SET', key, '1'); return true end
  if redis.call('EXISTS', key) == 0 then return false end
  if used > low then return true end
  redis.call('DEL', key)
  return false
end`;

export function openGovernanceRedis(url: string) {
  // RESP2 让 Stream 原生命令返回列表，和 Redis 7 的脚本回复采用同一格式。
  const client = createClient({ url, RESP: 2, disableOfflineQueue: true, commandsQueueMaxLength: 192,
    socket: { connectTimeout: 1_000, reconnectStrategy: retries => Math.min(200 * (retries + 1), 2_000) } });
  client.on('error', () => { /* 各调用方按读取、写入、消费的职责处理降级。 */ });
  void client.connect().catch(() => {});
  return {
    async command(args: string[]): Promise<unknown> {
      const signal = AbortSignal.timeout(1_000);
      let rejectTimeout!: () => void;
      const timeout = new Promise<never>((_, reject) => {
        rejectTimeout = () => reject(signal.reason);
        signal.addEventListener('abort', rejectTimeout, { once: true });
      });
      try {
        return await Promise.race([client.withCommandOptions({ abortSignal: signal }).sendCommand(args), timeout]);
      } finally {
        signal.removeEventListener('abort', rejectTimeout);
      }
    },
    close() { if (client.isOpen) client.destroy(); },
  };
}

export type GovernanceRedis = ReturnType<typeof openGovernanceRedis>;
export function runScript(redis: GovernanceRedis, script: string, keys: string[], args: (string | number)[]) {
  return redis.command(['EVAL', script, String(keys.length), ...keys, ...args.map(String)]);
}
