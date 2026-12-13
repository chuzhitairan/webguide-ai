import type { Pool } from 'mysql2/promise';
import type { ExperienceCatalog } from '@webguide/shared/experience-catalog';
import { createSharedWindow } from '../governance/rate-limit.js';
import type { GovernanceRedis } from '../governance/redis.js';
import type { HostedConfig } from './config.js';
import { createHostedSlots } from './concurrency.js';
import { createHostedGateway } from './gateway.js';
import { createHostedIdentity } from './identity.js';
import { createHostedMeter } from './metering.js';

export function createHostedService(config: HostedConfig, database: Pool, redis: GovernanceRedis, catalog?: ExperienceCatalog,
  upstream?: typeof fetch) {
  const meter = createHostedMeter(database, config);
  const admitSource = createSharedWindow(redis, 'hosted-network', { total: 160, source: 60 });
  const admitUser = createSharedWindow(redis, 'hosted-account', { total: 160, source: 20 });
  return {
    meter,
    identity: createHostedIdentity(database, config.github, upstream),
    guide: createHostedGateway(config, meter, catalog, upstream),
    slot: createHostedSlots(redis),
    deadlineMs: config.deadlineMs,
    admitLogin: createSharedWindow(redis, 'hosted-login', { total: 60, source: 15 }),
    admitPoll: createSharedWindow(redis, 'hosted-poll', { total: 300, source: 30 }),
    async admitCall(user: string, ip: string) {
      await admitSource(ip);
      await admitUser(user);
    },
  };
}
