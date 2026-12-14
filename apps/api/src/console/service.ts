import type { Pool } from 'mysql2/promise';
import { createSharedWindow } from '../governance/rate-limit.js';
import type { GovernanceRedis } from '../governance/redis.js';
import type { OAuthClient } from '../hosted/github-oauth.js';
import { createConsoleIdentity } from './identity.js';
import { createConsoleReads } from './read-model.js';
import { createTraceIdentity } from '../hosted/identity.js';
import { createTraceStore } from '../trace/store.js';
import { createEvalStore } from '../eval/store.js';

export function createConsoleService(database: Pool, redis: GovernanceRedis, credentials: OAuthClient, dailyTokens?: number, request = fetch) {
  return { identity: createConsoleIdentity(database, credentials, request), reads: createConsoleReads(database), dailyTokens,
    evaluations: createEvalStore(database),
    admitLogin: createSharedWindow(redis, 'console-login', { total: 60, source: 12 }),
    trace: {
      identity: createTraceIdentity(database, credentials, request),
      admitLogin: createSharedWindow(redis, 'trace-login', { total: 60, source: 15 }),
      admitPoll: createSharedWindow(redis, 'trace-poll', { total: 300, source: 30 }),
      admitBatch: createSharedWindow(redis, 'trace-batch', { total: 240, source: 60 }),
      store: createTraceStore(database),
    },
  };
}

export type ConsoleService = ReturnType<typeof createConsoleService>;
