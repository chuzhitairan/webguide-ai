import { timingSafeEqual } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import { GovernanceError } from './governance/catalog.js';

/**
 * API 路由层共用的轻量 HTTP 工具。
 * 统一处理未知请求体收敛、恒定时间令牌比对、单机兜底限流与治理错误响应，
 * 避免 v1 兼容路由、Phase 2 治理路由、托管网关与控制台路由各自复制同类样板代码。
 */

/** 将未知输入安全收敛为普通键值对象；非对象或数组一律回退为空对象，避免解构时抛错。 */
export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

/**
 * 使用 timingSafeEqual 以恒定时间比对 `Authorization: Bearer <token>` 请求头，
 * 防止攻击者通过逐字节响应耗时差异猜测内部维护或本机服务令牌。
 */
export function matchBearerToken(authorization: string | undefined, expectedToken: string): boolean {
  if (!expectedToken || !authorization) return false;
  const received = Buffer.from(authorization);
  const expected = Buffer.from('Bearer ' + expectedToken);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

/**
 * 创建进程内固定分钟窗口限流器（无 Redis 时的轻量单机兜底，或旧版 v1 写入接口使用）。
 * 同一自然分钟内超过 `limit` 次调用时抛出 GovernanceError(429)。
 */
export function createMemoryRateLimit(limit: number, message: string) {
  let window = -1;
  let requests = 0;
  return () => {
    const minute = Math.floor(Date.now() / 60_000);
    if (minute !== window) {
      window = minute;
      requests = 0;
    }
    if (++requests > limit) throw new GovernanceError(429, message);
  };
}

/**
 * 统一将 GovernanceError 转换为 HTTP 响应。
 * 当错误附带限流冷却时间（retryAfter）时，一并写入标准的 `Retry-After` 响应头，
 * 让客户端和反向代理能按服务端窗口退避重试。
 */
export function replyGovernanceError(reply: FastifyReply, error: GovernanceError, message = error.message) {
  if (error.retryAfter) reply.header('retry-after', String(error.retryAfter));
  return reply.code(error.statusCode).send({ error: message });
}
