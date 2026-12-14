import { createClient } from '@redis/client';

/**
 * 经验治理与托管网关共享的 Redis 连接与公共 Lua 片段。
 * - `redisClock`：以 Redis 服务端单调时间为准，消除多实例节点间的时钟漂移。
 * - `memoryGate`：带滞回区间（64 MiB 触发 / 56 MiB 恢复）的内存水位保护，
 *   在高负载时只暂停目录缓存与 Outbox 队列，优先保障限流与并发闸门正常运转。
 */

export const redisPrefix = 'wg:v2:';
export const pressureKey = redisPrefix + 'pressure';
export const memoryHigh = 64 * 1024 * 1024;
export const memoryLow = 56 * 1024 * 1024;

/** 在 Lua 脚本内读取 Redis 服务端毫秒时间戳，供缓存租约、滑动窗口与并发闸门复用。 */
export const redisClock = `local time = redis.call('TIME'); local now = time[1] * 1000 + math.floor(time[2] / 1000)`;

// Redis 单线程执行这段判断及后续写入，期间不会被其他客户端命令打断。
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
