import type { ResultSetHeader } from 'mysql2';
import type { Pool, PoolConnection } from 'mysql2/promise';
import { hostedAuthPath, hostedOrigin, isHostedSecret } from '@webguide/shared/hosted';
import { traceAuthPath } from '@webguide/shared/navigation-trace';
import { inTransaction, rows } from '../governance/database.js';
import { exchangeGitHubAccount, gitHubAuthorization, oauthSecret as secret, tokenDigest as digest,
  pkceChallenge as challengeOf, sameSecret as equals } from './github-oauth.js';
import type { OAuthClient } from './github-oauth.js';

/**
 * 浏览器扩展的 GitHub 登录身份状态机（同时服务于“托管引导”与“诊断上传”两套独立凭据表）。
 *
 * 双层 PKCE + 七态生命周期设计：
 * 1. **第一层 PKCE（扩展 ↔ API）**：扩展本地生成 `verifier` 并发送 `challenge = SHA256(verifier)` 调用 `begin()`；
 *    只有持有原 `verifier` 的扩展实例才能最终通过 `exchange()` 领走会话令牌，防止他人猜到 `loginId` 截胡。
 * 2. **第二层 PKCE（API ↔ GitHub）**：浏览器打开 `/authorize` 时，服务端生成独立的 `oauth_state` 与 `oauth_verifier`
 *    跳转 GitHub，确保 OAuth 授权码不能在回调链路中被中间人重放。
 * 3. **七态状态机**：`pending → authorizing → callback → approved | denied → redeemed`（以及任意中间态可转 `cancelled`），
 *    每步切换都带条件更新或 `FOR UPDATE` 行锁，保证一次授权仅能被兑换出一个会话令牌。
 */

export { hostedCallback } from './github-oauth.js';
export const oauthCookie = '__Host-wg-oauth';
const signInMs = 5 * 60_000;
const sessionMs = 8 * 60 * 60_000;
type Status = 'pending' | 'authorizing' | 'callback' | 'approved' | 'denied' | 'redeemed' | 'cancelled';
type SignIn = { id: string; challenge: string; status: Status; expires_at: number; github_id: string | null;
  oauth_verifier: string | null };
export type GitHubConfig = OAuthClient & { allowed: ReadonlySet<string> };

export function createHostedIdentity(database: Pool, config: GitHubConfig, request = fetch, now = Date.now) {
  return createExtensionIdentity(database, config, 'hosted', request, now, id => Promise.resolve(config.allowed.has(id)));
}

export function createTraceIdentity(database: Pool, config: OAuthClient, request = fetch) {
  return createExtensionIdentity(database, config, 'trace', request, Date.now, async (id, connection) =>
    (await rows(connection, 'SELECT github_id FROM hosted_accounts WHERE github_id = ?', [id])).length > 0);
}

// 引导与诊断共用一次性交换流程，各自只查询自己的凭据表。
function createExtensionIdentity(database: Pool, config: OAuthClient, scope: 'hosted' | 'trace', request: typeof fetch, now: () => number,
  permitted: (id: string, connection: Pool | PoolConnection) => Promise<boolean>) {
  const signins = scope === 'hosted' ? 'hosted_signins' : 'trace_signins';
  const sessions = scope === 'hosted' ? 'hosted_sessions' : 'trace_sessions';
  const path = scope === 'hosted' ? hostedAuthPath : traceAuthPath;
  return {
    async begin(challenge: string) {
      const loginId = secret();
      const expiresAt = now() + signInMs;
      await database.execute(`INSERT INTO ${signins} (id, challenge, expires_at) VALUES (?, ?, ?)`,
        [digest(loginId), challenge, expiresAt]);
      return { loginId, expiresAt, authorizeUrl: hostedOrigin + path + '/authorize?login=' + loginId };
    },
    async authorize(loginId: string) {
      const state = secret();
      const verifier = secret();
      // 仅允许从 pending 推进一次到 authorizing，防止同一登录链接被反复开启多个 OAuth 流程。
      const [updated] = await database.execute<ResultSetHeader>(`UPDATE ${signins} SET
        oauth_state = ?, oauth_verifier = ?, status = 'authorizing' WHERE id = ? AND status = 'pending' AND expires_at > ?`,
        [digest(state), verifier, digest(loginId), now()]);
      if (!updated.affectedRows) return;
      return { redirect: gitHubAuthorization(config.clientId, state, verifier), state };
    },
    async callback(state: string, cookie: string | undefined, code: string | undefined) {
      if (!isHostedSecret(cookie) || !equals(state, cookie)) return false;
      const signin = await inTransaction(database, async connection => {
        const [found] = await rows<SignIn>(connection, `SELECT id, oauth_verifier FROM ${signins}
          WHERE oauth_state = ? AND status = 'authorizing' AND expires_at > ? FOR UPDATE`, [digest(state), now()]);
        if (!found?.oauth_verifier) return;
        // 在请求 GitHub 前先把状态推进为 callback 并清空一次性 state/verifier，杜绝并发回调重复兑换。
        await connection.execute(`UPDATE ${signins} SET status = 'callback', oauth_state = NULL, oauth_verifier = NULL
          WHERE id = ?`, [found.id]);
        return found;
      });
      if (!signin) return false;
      const account = code ? await exchangeGitHubAccount(config, code, signin.oauth_verifier!, request).catch(() => undefined) : undefined;
      const githubId = account && await permitted(account, database) ? account : undefined;
      const [updated] = await database.execute<ResultSetHeader>(`UPDATE ${signins} SET status = ?, github_id = ?
        WHERE id = ? AND status = 'callback' AND expires_at > ?`, [githubId ? 'approved' : 'denied', githubId ?? null, signin.id, now()]);
      return Boolean(githubId && updated.affectedRows);
    },
    exchange(loginId: string, verifier: string) {
      return inTransaction(database, async connection => {
        const [signin] = await rows<SignIn>(connection, `SELECT id, challenge, status, expires_at, CAST(github_id AS CHAR) AS github_id
          FROM ${signins} WHERE id = ? FOR UPDATE`, [digest(loginId)]);
        if (!signin || !equals(challengeOf(verifier), signin.challenge)) return { status: 404 } as const;
        const time = now();
        if (signin.expires_at <= time || signin.status === 'redeemed' || signin.status === 'cancelled') return { status: 410 } as const;
        if (signin.status === 'denied') return { status: 403 } as const;
        if (signin.status !== 'approved' || !signin.github_id) return { status: 202 } as const;
        if (!await permitted(signin.github_id, connection)) return { status: 403 } as const;
        const accessToken = secret();
        const expiresAt = time + sessionMs;
        await connection.execute('INSERT IGNORE INTO hosted_accounts (github_id, created_at) VALUES (?, ?)', [signin.github_id, time]);
        await connection.execute(`INSERT INTO ${sessions} (id, github_id, expires_at) VALUES (?, ?, ?)`,
          [digest(accessToken), signin.github_id, expiresAt]);
        await connection.execute(`UPDATE ${signins} SET status = 'redeemed' WHERE id = ?`, [signin.id]);
        return { status: 200, accessToken, expiresAt } as const;
      });
    },
    async cancel(loginId: string, verifier: string) {
      await database.execute(`UPDATE ${signins} SET status = 'cancelled', oauth_state = NULL, oauth_verifier = NULL
        WHERE id = ? AND challenge = ? AND status IN ('pending', 'authorizing', 'callback', 'approved')`,
        [digest(loginId), challengeOf(verifier)]);
    },
    async authenticate(authorization?: string) {
      const accessToken = authorization?.startsWith('Bearer ') && authorization.slice(7);
      if (!isHostedSecret(accessToken)) return;
      const id = digest(accessToken);
      const [session] = await rows<{ github_id: string }>(database,
        `SELECT CAST(github_id AS CHAR) AS github_id FROM ${sessions} WHERE id = ? AND expires_at > ?`, [id, now()]);
      if (session && await permitted(session.github_id, database)) return { id, githubId: session.github_id };
    },
    async revoke(id: string) { await database.execute(`DELETE FROM ${sessions} WHERE id = ?`, [id]); },
  };
}
