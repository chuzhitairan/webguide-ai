import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ResultSetHeader } from 'mysql2';
import type { Pool } from 'mysql2/promise';
import { hostedAuthPath, hostedOrigin, isHostedSecret } from '@webguide/shared/hosted';
import { inTransaction, rows } from '../governance/database.js';

export const hostedCallback = hostedOrigin + hostedAuthPath + '/callback';
export const oauthCookie = '__Host-wg-oauth';
const signInMs = 5 * 60_000;
const sessionMs = 8 * 60 * 60_000;
const secret = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const challengeOf = (value: string) => createHash('sha256').update(value).digest('base64url');
const equals = (left: string, right: string) => left.length === right.length && timingSafeEqual(Buffer.from(left), Buffer.from(right));
type Status = 'pending' | 'authorizing' | 'callback' | 'approved' | 'denied' | 'redeemed' | 'cancelled';
type SignIn = { id: string; challenge: string; status: Status; expires_at: number; github_id: string | null;
  oauth_verifier: string | null };
export type GitHubConfig = { clientId: string; clientSecret: string; allowed: ReadonlySet<string> };

export function createHostedIdentity(database: Pool, config: GitHubConfig, request = fetch, now = Date.now) {
  async function getAccount(code: string, verifier: string) {
    const signal = AbortSignal.timeout(8_000);
    const tokenResponse = await request('https://github.com/login/oauth/access_token', {
      method: 'POST', signal, redirect: 'error', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, code,
        code_verifier: verifier, redirect_uri: hostedCallback }),
    });
    if (!tokenResponse.ok) return;
    const token = (await tokenResponse.json() as { access_token?: unknown }).access_token;
    if (typeof token !== 'string' || !/^[A-Za-z0-9_]{20,255}$/.test(token)) return;
    const profile = await request('https://api.github.com/user', { signal, redirect: 'error',
      headers: { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json', 'user-agent': 'WebGuide-AI' } });
    if (!profile.ok) return;
    const { id } = await profile.json() as { id?: unknown };
    return typeof id === 'number' && Number.isSafeInteger(id) && config.allowed.has(String(id)) ? String(id) : undefined;
  }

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
      const url = new URL('https://github.com/login/oauth/authorize');
      url.search = new URLSearchParams({ client_id: config.clientId, redirect_uri: hostedCallback, state,
        code_challenge: challengeOf(verifier), code_challenge_method: 'S256', prompt: 'select_account' }).toString();
      return { redirect: url.href, state };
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
      const githubId = code ? await getAccount(code, signin.oauth_verifier!).catch(() => undefined) : undefined;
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
