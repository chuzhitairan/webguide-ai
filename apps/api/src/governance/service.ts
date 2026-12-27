/**
 * Phase 2/3 后端治理与托管子系统的依赖装配器。
 *
 * 按环境变量校验前置依赖、启动前探活表结构是否已迁移，并串联 MySQL 目录与到达线索、
 * Redis 热读缓存与限流、邀请制托管网关及 Web 治理控制台。
 */
import { createMysqlArrivalHintStore } from './arrival-hints.js';
import { readAutoGovernanceConfig } from './auto-governance.js';
import { createGovernedCatalog } from './catalog.js';
import { openGovernanceDatabase } from './database.js';
import { createDirectoryCache, withDirectoryCache } from './directory-cache.js';
import { createGovernanceOutcomes } from './outcomes.js';
import { createGovernanceWriteLimit } from './rate-limit.js';
import { openGovernanceRedis } from './redis.js';
import type { GovernanceService } from './routes.js';
import { readHostedConfig } from '../hosted/config.js';
import { createHostedService } from '../hosted/service.js';
import { loadExperienceCatalog } from '../experience.js';
import { createConsoleService } from '../console/service.js';

export async function openGovernanceService(env: NodeJS.ProcessEnv): Promise<GovernanceService | undefined> {
  const address = env.WG_GOVERNANCE_DB_URL?.trim();
  const redisAddress = env.WG_GOVERNANCE_REDIS_URL?.trim();
  const hosted = readHostedConfig(env);
  const webEnabled = env.WG_CONSOLE_ENABLED === '1';
  const clientId = env.WG_HOSTED_GITHUB_ID?.trim();
  const clientSecret = env.WG_HOSTED_GITHUB_SECRET?.trim();
  if (redisAddress && !address) throw new Error('Redis 经验服务需要 MySQL 主库。');
  if (hosted && (!address || !redisAddress)) throw new Error('托管网关需要 MySQL 和 Redis。');
  if (webEnabled && (!address || !redisAddress || !clientId || !clientSecret)) throw new Error('控制台需要 MySQL、Redis 和 GitHub OAuth 配置。');
  if (!address) return;
  const token = env.WG_GOVERNANCE_ADMIN_TOKEN?.trim();
  const actor = env.WG_GOVERNANCE_ADMIN_ACTOR?.trim();
  if ((actor || token) && (!token || !/^[\w-]{32,128}$/.test(token) || !actor || actor.length > 80)) {
    throw new Error('配置维护接口时，请同时填写维护者名称及 32–128 字符的访问凭据。');
  }
  const database = openGovernanceDatabase(address);
  try {
    const autoGovernance = readAutoGovernanceConfig(env);
    // 显式执行迁移后才能切换生产读写，配置错误时要在服务启动前发现。
    await database.query('SELECT generation FROM experience_sites LIMIT 0');
    await database.query('SELECT candidate_id FROM experience_candidate_votes LIMIT 0');
    await database.query('SELECT id FROM arrival_hints LIMIT 0');
    if (hosted) await database.query('SELECT id FROM hosted_sessions LIMIT 0');
    if (webEnabled) await database.query('SELECT id FROM console_sessions LIMIT 0');
    if (webEnabled) await database.query('SELECT id FROM navigation_traces LIMIT 0');
    if (webEnabled) await database.query('SELECT id FROM harness_eval_runs LIMIT 0');
    const catalog = createGovernedCatalog(database, Date.now, autoGovernance);
    const hostedCatalog = hosted ? loadExperienceCatalog() : undefined;
    const redis = redisAddress && openGovernanceRedis(redisAddress);
    return {
      catalog: redis ? withDirectoryCache(catalog, createDirectoryCache(redis)) : catalog,
      outcomes: createGovernanceOutcomes(database),
      arrivalHints: createMysqlArrivalHintStore(database),
      operator: actor && token ? { actor, token } : undefined,
      admitWrite: redis ? createGovernanceWriteLimit(redis) : undefined,
      hosted: hosted && redis ? createHostedService(hosted, database, redis, hostedCatalog) : undefined,
      console: webEnabled && redis && clientId && clientSecret
        ? createConsoleService(database, redis, { clientId, clientSecret }, hosted?.userTokens) : undefined,
      trustProxy: env.WG_GOVERNANCE_TRUST_PROXY === '1',
      async close() { if (redis) redis.close(); await database.end(); },
    };
  } catch (error) {
    await database.end();
    throw error;
  }
}
