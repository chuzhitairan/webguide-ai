import type { Pool } from 'mysql2/promise';
import type { ConsoleRole } from '@webguide/shared/console';
import { isHostedSecret } from '@webguide/shared/hosted';
import { inTransaction, rows } from '../governance/database.js';
import { exchangeGitHubAccount, gitHubAuthorization, oauthSecret, readCookie, tokenDigest } from '../hosted/github-oauth.js';
import type { OAuthClient } from '../hosted/github-oauth.js';

/**
 * Web 控制台的 GitHub 登录与无状态 CSRF 令牌派生。
 *
 * 安全设计：
 * - 数据库只存随机令牌的 SHA-256 摘要，不存明文会话凭据；
 * - 浏览器持有 `HttpOnly` 的 `__Host-wg-console` Cookie，前端页面无法通过 JS 直接读取原值；
 * - 服务端在每次鉴权时，用域分离前缀 `'console-csrf:'` 对 Cookie 原值做哈希派生 CSRF 令牌，
 *   无需额外建表即可把 CSRF 令牌与当前会话强绑定，且暴露 CSRF 令牌也无法反推会话 Cookie。
 */

export const webOAuthCookie = '__Host-wg-web-oauth';
export const webSessionCookie = '__Host-wg-console';
const loginMs = 5 * 60_000;
export const webSessionMs = 8 * 60 * 60_000;

export function createConsoleIdentity(database: Pool, config: OAuthClient, request = fetch, now = Date.now) {
  return {
    async begin() {
      const state = oauthSecret();
      const verifier = oauthSecret();
      // 低频登录时顺带移除过期行，控制台可在托管关闭时独立运行。
      await database.execute('DELETE FROM console_signins WHERE expires_at <= ? LIMIT 100', [now()]);
      await database.execute('DELETE FROM console_sessions WHERE expires_at <= ? LIMIT 100', [now()]);
      await database.execute('INSERT INTO console_signins (id, verifier, expires_at) VALUES (?, ?, ?)',
        [tokenDigest(state), verifier, now() + loginMs]);
      return { state, redirect: gitHubAuthorization(config.clientId, state, verifier) };
    },
    async callback(state: string, code: string | undefined) {
      const id = tokenDigest(state);
      const proof = await inTransaction(database, async connection => {
        const [record] = await rows<{ verifier: string }>(connection,
          'SELECT verifier FROM console_signins WHERE id = ? AND expires_at > ? FOR UPDATE', [id, now()]);
        if (record) await connection.execute('DELETE FROM console_signins WHERE id = ?', [id]);
        return record;
      });
      if (!proof || !code) return;
      const account = await exchangeGitHubAccount(config, code, proof.verifier, request).catch(() => undefined);
      if (!account) return;
      // 控制台登录限已有账号。管理命令可提前登记，已有托管用户也沿用同一身份。
      const [registered] = await rows<{ role: ConsoleRole }>(database, 'SELECT role FROM hosted_accounts WHERE github_id = ?', [account]);
      if (!registered) return;
      const session = oauthSecret();
      await database.execute('INSERT INTO console_sessions (id, github_id, expires_at) VALUES (?, ?, ?)',
        [tokenDigest(session), account, now() + webSessionMs]);
      return session;
    },
    async authenticate(cookie: string | undefined) {
      const token = readCookie(cookie, webSessionCookie);
      if (!isHostedSecret(token)) return;
      const id = tokenDigest(token);
      const [session] = await rows<{ githubId: string; role: ConsoleRole }>(database, `SELECT CAST(a.github_id AS CHAR) AS githubId, a.role
        FROM console_sessions s JOIN hosted_accounts a ON a.github_id = s.github_id WHERE s.id = ? AND s.expires_at > ?`, [id, now()]);
      // 无状态域分离 CSRF 派生：仅凭 HttpOnly 会话原文算出，既免额外存储，又防止跨站伪造写请求。
      if (session) return { ...session, id, csrf: tokenDigest('console-csrf:' + token) };
    },
    async revoke(id: string) { await database.execute('DELETE FROM console_sessions WHERE id = ?', [id]); },
  };
}

export async function changeConsoleRole(database: Pool, githubId: string, role: ConsoleRole, actor: string, reason: string) {
  await inTransaction(database, async connection => {
    const time = Date.now();
    const [existing] = await rows<{ role: ConsoleRole }>(connection, 'SELECT role FROM hosted_accounts WHERE github_id = ? FOR UPDATE', [githubId]);
    await connection.execute(`INSERT INTO hosted_accounts (github_id, role, created_at) VALUES (?, ?, ?)
      ON DUPLICATE KEY UPDATE role = ?`, [githubId, role, time, role]);
    if (existing?.role !== role) {
      await connection.execute(`INSERT INTO console_role_audit (github_id, previous_role, next_role, actor, reason, created_at)
        VALUES (?, ?, ?, ?, ?, ?)`, [githubId, existing?.role ?? null, role, actor, reason, time]);
    }
  });
}
