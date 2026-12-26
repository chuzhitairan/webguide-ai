/**
 * 邀请制托管 AI 网关（`/api/v2/auth/github`、`/api/v2/guide/stream`）的共享协议契约。
 *
 * 定义后端默认域名、SSE（服务端推送事件）流式事件联合类型，以及会话密钥与请求 ID（UUID v4）校验器。
 */
export const hostedOrigin = 'https://webguide.chuzhitairan.com';
export const hostedAuthPath = '/api/v2/auth/github';
export const hostedGuidePath = '/api/v2/guide/stream';
export const hostedProgress = ['model', 'fallback', 'checking'] as const;
export const hostedErrors = ['capacity', 'budget', 'timeout', 'rejected', 'upstream', 'unavailable'] as const;

export type HostedProgress = typeof hostedProgress[number];
export type HostedError = typeof hostedErrors[number];
export type HostedEventData = (
  | { kind: 'accepted' | 'done' }
  | { kind: 'progress'; stage: HostedProgress }
  | { kind: 'decision'; decision: unknown }
  | { kind: 'error'; code: HostedError }
);
export type HostedEvent = { requestId: string; sequence: number } & HostedEventData;

export function isHostedSecret(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export function isHostedRequestId(value: unknown): value is string {
  return typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){2}[89ab][\da-f]{3}-[\da-f]{12}$/.test(value);
}
