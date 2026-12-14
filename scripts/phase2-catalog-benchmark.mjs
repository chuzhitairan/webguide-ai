import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { openGovernanceDatabase } from '../apps/api/dist/governance/database.js';
import { createGovernedCatalog } from '../apps/api/dist/governance/catalog.js';
import { createDirectoryCache, withDirectoryCache } from '../apps/api/dist/governance/directory-cache.js';
import { openGovernanceRedis } from '../apps/api/dist/governance/redis.js';
import { openSharedLookupStore } from '../apps/api/dist/legacy/shared-lookup-store.js';

for (const [variable, databaseName] of [['WG_GOVERNANCE_DB_URL', '/webguide_test'], ['WG_GOVERNANCE_REDIS_URL', '/13']]) {
  const url = URL.parse(process.env[variable] ?? '');
  if (!url || url.hostname !== '127.0.0.1' || url.pathname !== databaseName) {
    throw new Error(`请给 ${variable} 配置 127.0.0.1 上的独立压测数据库 ${databaseName}。`);
  }
}

const database = openGovernanceDatabase(process.env.WG_GOVERNANCE_DB_URL);
const redis = openGovernanceRedis(process.env.WG_GOVERNANCE_REDIS_URL);
const sqlite = openSharedLookupStore(':memory:');
const raw = createGovernedCatalog(database);
const prefix = randomUUID().slice(0, 8);
let queries = 0;
const read = site => { queries++; return raw.read(site); };
const cached = withDirectoryCache({ ...raw, read }, createDirectoryCache(redis));

async function concurrent(list, workers, execute) {
  let index = 0;
  await Promise.all(Array.from({ length: workers }, async () => {
    for (let current = index++; current < list.length; current = index++) await execute(list[current]);
  }));
}

async function measure(workload, runRead) {
  const times = [];
  queries = 0;
  const started = performance.now();
  await concurrent(workload, 16, async site => {
    const start = performance.now();
    await runRead(site);
    times.push(performance.now() - start);
  });
  const duration = performance.now() - started;
  times.sort((a, b) => a - b);
  const percentile = fraction => Number(times[Math.floor((times.length - 1) * fraction)].toFixed(3));
  return { qps: Math.round(workload.length * 1000 / duration), p50: percentile(0.5), p95: percentile(0.95),
    p99: percentile(0.99), mysqlReads: queries };
}

try {
  // 用相同的请求序列比较三种存储。Redis 预热 25 个热门站点。
  for (const size of [100, 1000]) {
    const sites = Array.from({ length: size }, (_, i) => `${prefix}-${size}-${i}.example.test`);
    await concurrent(sites, 6, async site => {
      const experience = Array.from({ length: 30 }, (_, i) => ({ site, term: `Search term ${i}`, query: `docs term ${i}`,
        panel: { label: 'Documentation search results', role: 'table' } }));
      for (const entry of experience) sqlite.save(entry);
      const entries = sqlite.list(site);
      if (entries.length !== 30) throw new Error(`Expected 30 entries, got ${entries.length}`);
      await raw.importSite(site, entries, 0);
    });
    let state = 175186;
    const random = () => { state = (Math.imul(1664525, state) + 1013904223) >>> 0; return state / 2 ** 32; };
    const workload = Array.from({ length: 4000 }, () => sites[Math.floor(random() * (random() < 0.8 ? 25 : sites.length))]);
    const sqliteResult = await measure(workload, site => sqlite.list(site));
    const mysqlResult = await measure(workload, read);
    await redis.command(['FLUSHDB']);
    await concurrent(sites.slice(0, 25), 8, site => cached.read(site));
    const cacheResult = await measure(workload, cached.read);
    const memory = Number(/used_memory:(\d+)/.exec(String(await redis.command(['INFO', 'memory'])))?.[1]);
    console.log(JSON.stringify({ size, entriesPerSite: 30, requests: workload.length, concurrency: 16,
      sqlite: sqliteResult, mysql: mysqlResult, cache: cacheResult, redisUsedBytes: memory }));
  }
} finally {
  sqlite.close();
  redis.close();
  await database.end();
}
