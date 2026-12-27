/**
 * Web 控制台统一同源请求封装与错误消息提取器。
 *
 * 强制携带同源 Cookie（`credentials: 'same-origin'`）、禁止重定向（`redirect: 'error'`），
 * 并在所有写请求中透传防 CSRF 请求头 `X-WebGuide-CSRF`。
 */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function request<T>(path: string, options: { data?: object; csrf?: string; signal?: AbortSignal } = {}): Promise<T> {
  const { data, csrf, signal } = options;
  const response = await fetch(path, {
    method: data ? 'POST' : 'GET', signal, credentials: 'same-origin', redirect: 'error',
    headers: data ? { 'content-type': 'application/json', ...(csrf ? { 'x-webguide-csrf': csrf } : {}) } : undefined,
    body: data && JSON.stringify(data),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => undefined) as { error?: string } | undefined;
    throw new ApiError(response.status, body?.error ?? '目前无法读取数据，请稍后重试。');
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export const messageOf = (error: unknown) => error instanceof ApiError ? error.message : '连接失败，请稍后重试。';
