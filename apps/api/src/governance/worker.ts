import { setTimeout } from 'node:timers/promises';
import { pruneArrivalRecords } from './arrival-hints.js';
import { readAutoGovernanceConfig, sweepAutoPause } from './auto-governance.js';
import { createGovernedCatalog } from './catalog.js';
import { openGovernanceDatabase } from './database.js';
import { createDirectoryCache, withDirectoryCache } from './directory-cache.js';
import { createOutboxWorker } from './outbox.js';
import { openGovernanceRedis } from './redis.js';
import { pruneHostedRecords } from '../hosted/metering.js';
import { pruneNavigationTraces } from '../trace/store.js';

/**
 * 独立运行的后台消费者容器入口（低连接数、低 CPU 占用的常驻循环）。
 *
 * 与在线 HTTP API 拆分为独立进程的原因：
 * 1. **故障隔离与自愈**：任意存储闪断或 Redis 重启丢失消费者组后，循环将 `ready` 复位为 `false`，
 *    下次迭代自动重新创建 Stream 消费者组，无需人工重启容器。
 * 2. **主动让出宿主机 CPU**：即使存在积压，每批处理后仍 `setTimeout(100)` 让出时间片，
 *    避免单机部署时后台任务抢占在线目录读写和托管 SSE 的响应延迟。
 * 3. **旁路 TTL 清理**：每 60 秒以小批次清理过期的托管会话、账本与 30 天前的诊断 Trace，
 *    把大表扫描移出用户请求的热路径。
 */

const address = process.env.WG_GOVERNANCE_DB_URL?.trim();
const redisAddress = process.env.WG_GOVERNANCE_REDIS_URL?.trim();
if (!address || !redisAddress) throw new Error('经验消费者需要 MySQL 和 Redis 地址。');

const database = openGovernanceDatabase(address, 4);
const redis = openGovernanceRedis(redisAddress);
const cache = createDirectoryCache(redis);
const autoGovernance = readAutoGovernanceConfig(process.env);
const catalog = withDirectoryCache(createGovernedCatalog(database, Date.now, autoGovernance), cache);
const worker = createOutboxWorker(database, redis, cache);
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
        if (autoGovernance.enabled) {
          const paused = await sweepAutoPause(database, catalog, autoGovernance);
          if (paused.length) console.info('[auto-governance] 已自动熔断失配经验', JSON.stringify(paused));
        }
        await pruneArrivalRecords(database);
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
      // 置空 ready，确保 Redis 重启或 FLUSHDB 后能自动重建消费者组。
      ready = false;
      await setTimeout(1_000);
    }
  }
} finally {
  redis.close();
  await database.end();
}
