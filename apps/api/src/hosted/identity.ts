import type { ResultSetHeader } from 'mysql2';
import type { Pool } from 'mysql2/promise';
import { hostedAuthPath, hostedOrigin, isHostedSecret } from '@webguide/shared/hosted';
import { inTransaction, rows } from '../governance/database.js';
import { exchangeGitHubAccount, gitHubAuthorization, oauthSecret as secret, tokenDigest as digest,
  pkceChallenge as challengeOf, sameSecret as equals } from './github-oauth.js';
import type { OAuthClient } from './github-oauth.js';

export { hostedCallback } from './github-oauth.js';
export const oauthCookie = '__Host-wg-oauth';
const signInMs = 5 * 60_000;
const sessionMs = 8 * 60 * 60_000;
type Status = 'pending' | 'authorizing' | 'callback' | 'approved' | 'denied' | 'redeemed' | 'cancelled';
type SignIn = { id: string; challenge: string; status: Status; expires_at: number; github_id: string | null;
  oauth_verifier: string | null };
export type GitHubConfig = OAuthClient & { allowed: ReadonlySet<string> };

export function createHostedIdentity(database: Pool, config: GitHubConfig, request = fetch, now = Date.now) {
  return {
    async begin(challenge: string) {
      const loginId = secret();
      const expiresAt = now() + signInMs;
      await database.execute('INSERT INTO hosted_signins (id, challenge, expires_at) VALUES (?, ?, ?)',
        [digest(loginId), challenge, expiresAt]);
      return { loginId, expiresAt, authorizeUrl: hostedOrigin + hostedAuthPath + '/authorize?login=' + loginId };
    },
    async authorize(loginId: string) {
      const state = secret();
      const verifier = secret();
      const [updated] = await database.execute<ResultSetHeader>(`UPDATE hosted_signins SET
        oauth_state = ?, oauth_verifier = ?, status = 'authorizing' WHERE id = ? AND status = 'pending' AND expires_at > ?`,
        [digest(state), verifier, digest(loginId), now()]);
      if (!updated.affectedRows) return;
      return { redirect: gitHubAuthorization(config.clientId, state, verifier), state };
    },
    async callback(state: string, cookie: string | undefined, code: string | undefined) {
      if (!isHostedSecret(cookie) || !equals(state, cookie)) return false;
      const signin = await inTransaction(database, async connection => {
        const [found] = await rows<SignIn>(connection, `SELECT id, oauth_verifier FROM hosted_signins
          WHERE oauth_state = ? AND status = 'authorizing' AND expires_at > ? FOR UPDATE`, [digest(state), now()]);
        if (!found?.oauth_verifier) return;
        await connection.execute(`UPDATE hosted_signins SET status = 'callback', oauth_state = NULL, oauth_verifier = NULL
          WHERE id = ?`, [found.id]);
        return found;
      });
      if (!signin) return false;
      const account = code ? await exchangeGitHubAccount(config, code, signin.oauth_verifier!, request).catch(() => undefined) : undefined;
      const githubId = account && config.allowed.has(account) ? account : undefined;
      const [updated] = await database.execute<ResultSetHeader>(`UPDATE hosted_signins SET status = ?, github_id = ?
        WHERE id = ? AND status = 'callback' AND expires_at > ?`, [githubId ? 'approved' : 'denied', githubId ?? null, signin.id, now()]);
      return Boolean(githubId && updated.affectedRows);
    },
    exchange(loginId: string, verifier: string) {
      return inTransaction(database, async connection => {
        const [signin] = await rows<SignIn>(connection, `SELECT id, challenge, status, expires_at, CAST(github_id AS CHAR) AS github_id
          FROM hosted_signins WHERE id = ? FOR UPDATE`, [digest(loginId)]);
        if (!signin || !equals(challengeOf(verifier), signin.challenge)) return { status: 404 } as const;
        const time = now();
        if (signin.expires_at <= time || signin.status === 'redeemed' || signin.status === 'cancelled') return { status: 410 } as const;
        if (signin.status === 'denied') return { status: 403 } as const;
        if (signin.status !== 'approved' || !signin.github_id) return { status: 202 } as const;
        if (!config.allowed.has(signin.github_id)) return { status: 403 } as const;
        const accessToken = secret();
        const expiresAt = time + sessionMs;
        await connection.execute('INSERT IGNORE INTO hosted_accounts (github_id, created_at) VALUES (?, ?)', [signin.github_id, time]);
        await connection.execute('INSERT INTO hosted_sessions (id, github_id, expires_at) VALUES (?, ?, ?)',
          [digest(accessToken), signin.github_id, expiresAt]);
        await connection.execute("UPDATE hosted_signins SET status = 'redeemed' WHERE id = ?", [signin.id]);
        return { status: 200, accessToken, expiresAt } as const;
      });
    },
    async cancel(loginId: string, verifier: string) {
      await database.execute(`UPDATE hosted_signins SET status = 'cancelled', oauth_state = NULL, oauth_verifier = NULL
        WHERE id = ? AND challenge = ? AND status IN ('pending', 'authorizing', 'callback', 'approved')`,
        [digest(loginId), challengeOf(verifier)]);
    },
    async authenticate(authorization?: string) {
      const accessToken = authorization?.startsWith('Bearer ') && authorization.slice(7);
      if (!isHostedSecret(accessToken)) return;
      const id = digest(accessToken);
      const [session] = await rows<{ github_id: string }>(database,
        'SELECT CAST(github_id AS CHAR) AS github_id FROM hosted_sessions WHERE id = ? AND expires_at > ?', [id, now()]);
      if (session && config.allowed.has(session.github_id)) return { id, githubId: session.github_id };
    },
    async revoke(id: string) { await database.execute('DELETE FROM hosted_sessions WHERE id = ?', [id]); },
  };
}
