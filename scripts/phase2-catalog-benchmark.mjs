import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';
import { setTimeout } from 'node:timers/promises';
import { parseSharedExperience, sharedLookupLifetimeMs, sharedLookupLimit } from '@webguide/shared/shared-lookup';
import { migrateGovernanceDatabase, openGovernanceDatabase } from '../apps/api/dist/governance/database.js';
import { createGovernedCatalog } from '../apps/api/dist/governance/catalog.js';
import { createDirectoryCache, withDirectoryCache } from '../apps/api/dist/governance/directory-cache.js';
import { openGovernanceRedis } from '../apps/api/dist/governance/redis.js';

// 内联极简内存 SQLite 对照基线，避免生产 API 目录长期背负废弃的 legacy/SQLite 模块。
function openMemorySqliteBaseline() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE experience_entries (
    id TEXT PRIMARY KEY NOT NULL, site TEXT NOT NULL, payload TEXT NOT NULL, updated_at INTEGER NOT NULL
  ) STRICT; CREATE INDEX by_site ON experience_entries(site, updated_at);`);
  const upsert = db.prepare('INSERT INTO experience_entries (id, site, payload, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at');
  const query = db.prepare('SELECT id, payload, updated_at FROM experience_entries WHERE site = ? AND updated_at > ? ORDER BY updated_at DESC, id DESC LIMIT ?');
  return {
    save(entry) {
      const payload = JSON.stringify(entry);
      const id = createHash('sha256').update(payload).digest('hex');
      upsert.run(id, entry.site, payload, Date.now());
      return id;
    },
    list(site) {
      return query.all(site, Date.now() - sharedLookupLifetimeMs, sharedLookupLimit).flatMap(row => {
        const entry = parseSharedExperience(JSON.parse(String(row.payload)));
        return entry ? [{ ...entry, id: String(row.id), expiresAt: Number(row.updated_at) + sharedLookupLifetimeMs }] : [];
      });
    },
    close() { db.close(); },
  };
}

for (const [variable, databaseName] of [['WG_GOVERNANCE_DB_URL', '/webguide_test'], ['WG_GOVERNANCE_REDIS_URL', '/13']]) {
  const url = URL.parse(process.env[variable] ?? '');
  if (!url || url.hostname !== '127.0.0.1' || url.pathname !== databaseName) {
    throw new Error(`请给 ${variable} 配置 127.0.0.1 上的独立压测数据库 ${databaseName}。`);
  }
}

const database = openGovernanceDatabase(process.env.WG_GOVERNANCE_DB_URL);
const redis = openGovernanceRedis(process.env.WG_GOVERNANCE_REDIS_URL);
const sqlite = openMemorySqliteBaseline();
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

async function waitForRedis(client) {
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      if (await client.command(['PING']) === 'PONG') return;
    } catch { /* 等待连接就绪 */ }
    await setTimeout(50);
  }
  throw new Error('Redis 压测实例未就绪。');
}

async function cleanupBenchmarkData(sitePattern) {
  const statements = [
    'DELETE cre FROM catalog_release_entries cre JOIN catalog_releases cr ON cr.id = cre.release_id WHERE cr.site LIKE ?',
    'DELETE FROM catalog_releases WHERE site LIKE ?',
    'DELETE FROM experience_candidates WHERE site LIKE ?',
    'DELETE gv FROM governed_versions gv JOIN governed_experiences ge ON ge.id = gv.experience_id WHERE ge.site LIKE ?',
    'DELETE FROM governed_experiences WHERE site LIKE ?',
    'DELETE FROM governance_audit WHERE site LIKE ?',
    "DELETE FROM experience_outbox WHERE JSON_UNQUOTE(JSON_EXTRACT(payload, '$.site')) LIKE ?",
    'DELETE FROM experience_sites WHERE site LIKE ?',
  ];
  for (const sql of statements) await database.execute(sql, [sitePattern]);
}

try {
  await migrateGovernanceDatabase(database);
  await waitForRedis(redis);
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
  await cleanupBenchmarkData(`${prefix}-%.example.test`).catch(() => {});
  await redis.command(['FLUSHDB']).catch(() => {});
  sqlite.close();
  redis.close();
  await database.end();
}
