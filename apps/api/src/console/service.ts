import type { Pool } from 'mysql2/promise';
import { createSharedWindow } from '../governance/rate-limit.js';
import type { GovernanceRedis } from '../governance/redis.js';
import type { OAuthClient } from '../hosted/github-oauth.js';
import { createConsoleIdentity } from './identity.js';
import { createConsoleReads } from './read-model.js';

export function createConsoleService(database: Pool, redis: GovernanceRedis, credentials: OAuthClient, dailyTokens?: number, request = fetch) {
  return { identity: createConsoleIdentity(database, credentials, request), reads: createConsoleReads(database), dailyTokens,
    admitLogin: createSharedWindow(redis, 'console-login', { total: 60, source: 12 }) };
}

export type ConsoleService = ReturnType<typeof createConsoleService>;
