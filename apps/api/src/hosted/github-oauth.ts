/**
 * GitHub OAuth 2.0（PKCE S256）底层协议与加密原语工具。
 *
 * 负责生成 32 字节随机凭据、SHA-256 摘要与 PKCE 挑战值、恒定时间密钥比对、
 * Cookie 解析，以及向 GitHub 换取访问令牌并查询数字账号 ID（全程 `redirect: 'error'`）。
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { hostedAuthPath, hostedOrigin } from '@webguide/shared/hosted';

export const hostedCallback = hostedOrigin + hostedAuthPath + '/callback';
export const cookieFlags = '; Path=/; Secure; HttpOnly; SameSite=Lax';
export const oauthSecret = () => randomBytes(32).toString('base64url');
export const tokenDigest = (value: string) => createHash('sha256').update(value).digest('hex');
export const pkceChallenge = (value: string) => createHash('sha256').update(value).digest('base64url');
export const sameSecret = (left: string, right: string) => {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};

export function readCookie(header: string | undefined, name: string) {
  return header?.split(/;\s*/).find(value => value.startsWith(name + '='))?.slice(name.length + 1);
}

export type OAuthClient = { clientId: string; clientSecret: string };

export function gitHubAuthorization(clientId: string, state: string, verifier: string) {
  const url = new URL('https://github.com/login/oauth/authorize');
  url.search = new URLSearchParams({ client_id: clientId, redirect_uri: hostedCallback, state,
    code_challenge: pkceChallenge(verifier), code_challenge_method: 'S256', prompt: 'select_account' }).toString();
  return url.href;
}

export async function exchangeGitHubAccount(config: OAuthClient, code: string, verifier: string, request: typeof fetch) {
  const signal = AbortSignal.timeout(8_000);
  const response = await request('https://github.com/login/oauth/access_token', {
    method: 'POST', signal, redirect: 'error', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, code,
      code_verifier: verifier, redirect_uri: hostedCallback }),
  });
  if (!response.ok) return;
  const token: unknown = (await response.json()).access_token;
  if (typeof token !== 'string' || !/^[A-Za-z0-9_]{20,255}$/.test(token)) return;
  const profile = await request('https://api.github.com/user', { signal, redirect: 'error', headers: {
    authorization: 'Bearer ' + token, accept: 'application/vnd.github+json', 'user-agent': 'WebGuide-AI',
  } });
  if (!profile.ok) return;
  const id: unknown = (await profile.json()).id;
  if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) return String(id);
}
