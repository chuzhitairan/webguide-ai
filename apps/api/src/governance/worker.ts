import { setTimeout } from 'node:timers/promises';
import { openGovernanceDatabase } from './database.js';
import { createDirectoryCache } from './directory-cache.js';
import { createOutboxWorker } from './outbox.js';
import { openGovernanceRedis } from './redis.js';
import { pruneHostedRecords } from '../hosted/metering.js';
import { pruneNavigationTraces } from '../trace/store.js';

const address = process.env.WG_GOVERNANCE_DB_URL?.trim();
const redisAddress = process.env.WG_GOVERNANCE_REDIS_URL?.trim();
if (!address || !redisAddress) throw new Error('经验消费者需要 MySQL 和 Redis 地址。');

const database = openGovernanceDatabase(address, 4);
const redis = openGovernanceRedis(redisAddress);
const worker = createOutboxWorker(database, redis, createDirectoryCache(redis));
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => { stopping = true; });

try {
  await database.query('SELECT matched FROM experience_outcome_daily LIMIT 0');
  let ready = false;
  let failed = false;
  let nextPrune = 0;
  while (!stopping) {
    try {
      if (!ready) { await worker.initialize(); ready = true; }
      const queued = await worker.dispatch();
      const done = await worker.consume();
      if (Date.now() >= nextPrune) {
        nextPrune = Date.now() + 60_000;
        if (process.env.WG_HOSTED_ENABLED === '1') await pruneHostedRecords(database);
        if (process.env.WG_CONSOLE_ENABLED === '1') await pruneNavigationTraces(database);
      }
      if (failed) console.info('[experience-outbox] 消费已恢复');
      failed = false;
      // 即使积压很多，也给目录读写与同机应用留出时间片。
      await setTimeout(queued || done ? 100 : 1_000);
    } catch (error) {
      if (!failed) console.warn('[experience-outbox] 暂停消费，等待存储恢复', { code: (error as { code?: string }).code });
      failed = true;
      ready = false;
      await setTimeout(1_000);
    }
  }
} finally {
  redis.close();
  await database.end();
}
