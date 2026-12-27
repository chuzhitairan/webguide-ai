import { randomUUID } from 'node:crypto';
import type { Pool, PoolConnection } from 'mysql2/promise';
import { parseSharedExperience, sharedLookupLifetimeMs, sharedLookupLimit } from '@webguide/shared/shared-lookup';
import type { SharedExperience, SharedExperienceInput } from '@webguide/shared/shared-lookup';
import { experienceHash, sharedExperienceId } from '../experience-identity.js';
import { autoGovernanceActor, hasAutoPromoteConflict, isHighRiskCandidate } from './auto-governance.js';
import type { AutoGovernanceConfig, CandidateObserver } from './auto-governance.js';
import { inTransaction, rows } from './database.js';

/**
 * Phase 2 MySQL 经验治理目录核心实现。
 *
 * 架构职责：
 * 1. **读写路径分离**：用户提交的经验进入候选表（`experience_candidates`），绝不直接改写线上目录；
 *    维护者审核（`review`）与管理员发布（`release`）解耦，发布生成不可变快照（`catalog_releases`）。
 * 2. **站点级串行化 + 乐观锁**：所有写操作通过 `lockSite()` 对 `experience_sites` 加行级 `FOR UPDATE` 锁，
 *    发布/回滚同时核对 `expectedGeneration`，防止两名管理员并发覆盖彼此的变更。
 * 3. **Transactional Outbox**：`writeRelease()` 在同一数据库事务内写入快照、递增世代、记录审计并投递
 *    `catalog-refresh` 事件到 `experience_outbox`，保证缓存最终与主库一致。
 */

export const candidateLimit = 100;
type Site = { generation: number; current_release: string | null };
type SnapshotEntry = { experience_id: string; version_id: string; expires_at: number };
export type ReleaseAction =
  | { action: 'publish'; candidateId: string }
  | { action: 'pause' | 'restore'; experienceId: string }
  | { action: 'rollback'; releaseId: string };

export class GovernanceError extends Error {
  constructor(public statusCode: 400 | 404 | 409 | 410 | 429, message: string, public retryAfter?: number) { super(message); }
}

/**
 * 按站点对 `experience_sites` 行加 InnoDB 行级排他锁（`FOR UPDATE`），
 * 把同一站点的候选入库、审核、发布、停用和回滚串行化，避免并发事务互相踩踏世代号。
 */
export async function lockSite(transaction: PoolConnection, site: string, create = false): Promise<Site> {
  if (create) {
    await transaction.execute(`INSERT INTO experience_sites (site) VALUES (?)
      ON DUPLICATE KEY UPDATE site = experience_sites.site`, [site]);
  }
  const [entry] = await rows<Site>(transaction,
    'SELECT generation, current_release FROM experience_sites WHERE site = ? FOR UPDATE', [site]);
  if (!entry) throw new GovernanceError(404, '找不到该站点。');
  return entry;
}

/** 校验待发布目录条目数不超过单站上限（sharedLookupLimit），在预览与实际落库两处统一复用。 */
function assertCatalogCapacity(entries: SnapshotEntry[]) {
  if (entries.length > sharedLookupLimit) throw new GovernanceError(409, '活跃目录已满。请先审核并停用一个现有条目。');
}

async function ensureVersion(transaction: PoolConnection, entry: SharedExperienceInput, id: string, time: number) {
  const payload = JSON.stringify(entry);
  const version = randomUUID();
  const digest = experienceHash(payload);
  await transaction.execute(`INSERT INTO governed_experiences (id, site, kind) VALUES (?, ?, ?)
    ON DUPLICATE KEY UPDATE id = governed_experiences.id`, [id, entry.site, 'kind' in entry ? entry.kind : 'lookup']);
  await transaction.execute(`INSERT INTO governed_versions (id, experience_id, digest, schema_version, payload, created_at)
    VALUES (?, ?, ?, 1, ?, ?) ON DUPLICATE KEY UPDATE id = governed_versions.id`, [version, id, digest, payload, time]);
  const [stored] = await rows<{ id: string }>(transaction,
    'SELECT id FROM governed_versions WHERE experience_id = ? AND digest = ?', [id, digest]);
  return stored.id;
}

function snapshotEntries(transaction: PoolConnection, release: string | null, time: number) {
  if (!release) return Promise.resolve([]);
  return rows<SnapshotEntry>(transaction, `SELECT c.experience_id, c.version_id, c.expires_at
    FROM catalog_release_entries c JOIN governed_experiences e ON e.id = c.experience_id
    WHERE c.release_id = ? AND e.paused_reason IS NULL AND c.expires_at > ? ORDER BY c.position`, [release, time]);
}

async function audit(transaction: PoolConnection, site: string, actor: string, action: string, target: string,
  reason: string, time: number) {
  await transaction.execute(`INSERT INTO governance_audit (site, actor, action, target_id, reason, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`, [site, actor, action, target, reason, time]);
}

/**
 * 原子写入新一版目录快照：
 * 在当前事务内依次完成“创建不可变发布清单 → 推进站点 generation → 写入审计日志 → 写入 Outbox 刷新事件”，
 * 只要任一步骤失败全部回滚，确保主库状态、审计追踪与异步缓存刷新严格一致。
 */
async function writeRelease(transaction: PoolConnection, site: string, previous: Site, entries: SnapshotEntry[],
  action: ReleaseAction['action'] | 'import', basedOn: string | null, actor: string, reason: string, time: number) {
  assertCatalogCapacity(entries);
  const releaseId = randomUUID();
  const generation = previous.generation + 1;
  await transaction.execute(`INSERT INTO catalog_releases (id, site, generation, action, based_on, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`, [releaseId, site, generation, action, basedOn, time]);
  if (entries.length) {
    // 参数占位符的数量只由目录条数决定，条目内容全部作为 SQL 参数。
    await transaction.execute(`INSERT INTO catalog_release_entries
      (release_id, experience_id, version_id, position, expires_at) VALUES ${entries.map(() => '(?, ?, ?, ?, ?)').join(', ')}`,
    entries.flatMap(({ experience_id, version_id, expires_at }, index) =>
      [releaseId, experience_id, version_id, index, expires_at]));
  }
  await transaction.execute('UPDATE experience_sites SET current_release = ?, generation = ? WHERE site = ?',
    [releaseId, generation, site]);
  await audit(transaction, site, actor, action, releaseId, reason, time);
  await transaction.execute(`INSERT INTO experience_outbox (kind, subject_id, payload, ready_at)
    VALUES ('catalog-refresh', ?, ?, ?)`, [releaseId, JSON.stringify({ site, generation }), time]);
  return { site, releaseId, generation };
}

/** 根据发布指令类型（发布/回滚/停用/恢复）推算目标快照条目清单，不修改任何持久化状态。 */
async function resolveReleaseEntries(
  transaction: PoolConnection,
  site: string,
  before: SnapshotEntry[],
  request: ReleaseAction,
  time: number,
): Promise<{ entries: SnapshotEntry[]; basedOn?: string }> {
  switch (request.action) {
    case 'publish': {
      const [candidate] = await rows<SnapshotEntry & { paused_reason: string | null }>(transaction,
        `SELECT v.experience_id, c.version_id, e.paused_reason FROM experience_candidates c
         JOIN governed_versions v ON v.id = c.version_id JOIN governed_experiences e ON e.id = v.experience_id
         WHERE c.site = ? AND c.id = ? AND c.status = 'approved'`, [site, request.candidateId]);
      if (!candidate) throw new GovernanceError(404, '找不到已批准的候选经验。');
      if (candidate.paused_reason !== null) throw new GovernanceError(409, '该条目已停用，请先复核并解除停用。');
      const { experience_id, version_id } = candidate;
      return {
        entries: [
          { experience_id, version_id, expires_at: time + sharedLookupLifetimeMs },
          ...before.filter(entry => entry.experience_id !== experience_id),
        ],
      };
    }
    case 'rollback': {
      const [previous] = await rows<{ id: string }>(transaction,
        'SELECT id FROM catalog_releases WHERE id = ? AND site = ?', [request.releaseId, site]);
      if (!previous) throw new GovernanceError(404, '找不到该站点的发布记录。');
      return {
        basedOn: previous.id,
        // snapshotEntries 会自动过滤已停用和已过期条目，因此回滚也不会把停用条目重新放回线上。
        entries: await snapshotEntries(transaction, previous.id, time),
      };
    }
    case 'pause':
    case 'restore': {
      const [experience] = await rows<{ id: string }>(transaction,
        'SELECT id FROM governed_experiences WHERE site = ? AND id = ?', [site, request.experienceId]);
      if (!experience) throw new GovernanceError(404, '找不到该经验。');
      const others = before.filter(entry => entry.experience_id !== request.experienceId);
      if (request.action === 'pause') return { entries: others };
      const [previous] = await rows<SnapshotEntry>(transaction, `SELECT c.experience_id, c.version_id, c.expires_at
        FROM catalog_release_entries c JOIN catalog_releases r ON r.id = c.release_id
        WHERE r.site = ? AND c.experience_id = ? AND c.expires_at > ?
        ORDER BY r.generation DESC LIMIT 1`, [site, request.experienceId, time]);
      // 导入前停用的条目可能没有发布记录，仍可使用有效的导入版本恢复。
      const restored = previous ?? (await rows<SnapshotEntry>(transaction, `SELECT experience_id, id AS version_id,
        imported_expires_at AS expires_at FROM governed_versions
        WHERE experience_id = ? AND imported_expires_at > ? ORDER BY created_at DESC, id LIMIT 1`, [request.experienceId, time]))[0];
      if (!restored) throw new GovernanceError(409, '此前发布的版本已过期，请重新提交候选。');
      return { entries: [restored, ...others] };
    }
  }
}

async function prepareRelease(transaction: PoolConnection, site: string, siteRow: Site, request: ReleaseAction, time: number) {
  const before = await snapshotEntries(transaction, siteRow.current_release, time);
  const resolved = await resolveReleaseEntries(transaction, site, before, request, time);
  assertCatalogCapacity(resolved.entries);
  return { before, entries: resolved.entries, basedOn: resolved.basedOn ?? siteRow.current_release };
}

export type CatalogSnapshot = { site: string; generation: number; releaseId: string | null;
  entries: (SharedExperience & { versionId: string })[] };
export type ImportedExperience = SharedExperience & { pausedReason?: string };
type PublishedCatalog = { site: string; releaseId: string; generation: number; synchronization?: 'current' | 'pending' };
export type SubmitResult = { id: string; candidateId: string; status: string; promoted?: PublishedCatalog };

async function activeSnapshotPayloads(transaction: PoolConnection, release: string | null, time: number) {
  if (!release) return [];
  const stored = await rows<{ experience_id: string; payload: string }>(transaction, `SELECT c.experience_id, v.payload
    FROM catalog_release_entries c
    JOIN governed_experiences e ON e.id = c.experience_id
    JOIN governed_versions v ON v.id = c.version_id
    WHERE c.release_id = ? AND e.paused_reason IS NULL AND c.expires_at > ? ORDER BY c.position`, [release, time]);
  return stored.flatMap(row => {
    const parsed = parseSharedExperience(JSON.parse(row.payload));
    return parsed ? [{ ...parsed, id: row.experience_id }] : [];
  });
}

export function createGovernedCatalog(database: Pool, now = Date.now, autoGovernance?: AutoGovernanceConfig) {
  return {
    async read(site: string): Promise<CatalogSnapshot> {
      // 单条 LEFT JOIN 一次取回站点世代号与当前发布清单，避免先查站点再查条目产生两次往返或跨版本读裂。
      const found = await rows<Site & Partial<SnapshotEntry> & { payload: string | null }>(database,
        `SELECT s.current_release, s.generation, c.experience_id, c.version_id, c.expires_at, v.payload
        FROM experience_sites s
        LEFT JOIN catalog_release_entries c ON c.release_id = s.current_release AND c.expires_at > ?
        LEFT JOIN governed_versions v ON v.id = c.version_id
        WHERE s.site = ? ORDER BY c.position`, [now(), site]);
      return { site, generation: found[0]?.generation ?? 0, releaseId: found[0]?.current_release ?? null,
        entries: found.flatMap(row => {
          if (!row.payload || row.experience_id === undefined || row.version_id === undefined || row.expires_at === undefined) return [];
          const entry = parseSharedExperience(JSON.parse(row.payload));
          return entry ? [{ ...entry, id: row.experience_id, expiresAt: row.expires_at, versionId: row.version_id }] : [];
        }) };
    },

    submit(entry: SharedExperienceInput, source: 'public' | 'legacy', observer?: CandidateObserver): Promise<SubmitResult> {
      return inTransaction(database, async transaction => {
        const id = sharedExperienceId(entry);
        const siteRow = await lockSite(transaction, entry.site, true);
        const time = now();
        const version = await ensureVersion(transaction, entry, id, time);
        const [known] = await rows<{ id: string; status: string; received_at: number }>(transaction, `
          SELECT id, status, received_at FROM experience_candidates WHERE version_id = ?`, [version]);
        let candidateId: string;
        let status: string;
        let receivedAt: number;
        if (known) {
          candidateId = known.id;
          status = known.status;
          receivedAt = Number(known.received_at);
        } else {
          await transaction.execute(`UPDATE experience_candidates SET status = 'expired'
            WHERE site = ? AND status = 'pending' AND received_at <= ?`, [entry.site, time - sharedLookupLifetimeMs]);
          const [count] = await rows<{ total: number }>(transaction,
            `SELECT COUNT(*) AS total FROM experience_candidates WHERE site = ? AND status = 'pending'`, [entry.site]);
          if (count.total >= candidateLimit) throw new GovernanceError(429, '该站点的待审经验已满，请稍后再试。');
          candidateId = randomUUID();
          status = 'pending';
          receivedAt = time;
          await transaction.execute(`INSERT INTO experience_candidates (id, site, version_id, source, received_at)
            VALUES (?, ?, ?, ?, ?)`, [candidateId, entry.site, version, source, time]);
        }

        // 对未过期的待审候选记录独立来源佐证（按来源 IP 哈希与安装 ID 哈希双重去重防刷票）。
        const stillPending = status === 'pending' && receivedAt > time - sharedLookupLifetimeMs;
        if (observer && stillPending) {
          await transaction.execute(`INSERT IGNORE INTO experience_candidate_votes
            (candidate_id, source_hash, install_hash, observed_at) VALUES (?, ?, ?, ?)`,
          [candidateId, observer.sourceHash, observer.installHash, time]);
        }

        // 自动晋升四道安全闸门：多源佐证达标 + 非人工停用条目 + 非高危敏感动作 + 无现网路线冲突且未超容。
        if (autoGovernance?.enabled && observer && stillPending) {
          const [votes] = await rows<{ total: number }>(transaction,
            'SELECT COUNT(*) AS total FROM experience_candidate_votes WHERE candidate_id = ?', [candidateId]);
          if (Number(votes.total) >= autoGovernance.minPromoteSources && !isHighRiskCandidate(entry)) {
            const [experience] = await rows<{ paused_reason: string | null }>(transaction,
              'SELECT paused_reason FROM governed_experiences WHERE id = ?', [id]);
            if (experience && experience.paused_reason === null) {
              const before = await snapshotEntries(transaction, siteRow.current_release, time);
              const nextEntries: SnapshotEntry[] = [
                { experience_id: id, version_id: version, expires_at: time + sharedLookupLifetimeMs },
                ...before.filter(item => item.experience_id !== id),
              ];
              if (nextEntries.length <= sharedLookupLimit) {
                const activePayloads = await activeSnapshotPayloads(transaction, siteRow.current_release, time);
                if (!hasAutoPromoteConflict(activePayloads, entry, id)) {
                  const reason = `自动晋升：已获 ${Number(votes.total)} 个独立来源交叉验证`;
                  await transaction.execute(`UPDATE experience_candidates SET status = 'approved', reviewed_at = ?
                    WHERE id = ?`, [time, candidateId]);
                  await audit(transaction, entry.site, autoGovernanceActor, 'approved', candidateId, reason, time);
                  await audit(transaction, entry.site, autoGovernanceActor, 'release-target', candidateId, reason, time);
                  const promoted = await writeRelease(transaction, entry.site, siteRow, nextEntries, 'publish',
                    siteRow.current_release, autoGovernanceActor, reason, time);
                  return { id, candidateId, status: 'approved', promoted };
                }
              }
            }
          }
        }
        return { id, candidateId, status };
      });
    },

    async candidates(site: string, offset = 0, limit = 100) {
      const candidates = await rows<{ id: string; experience_id: string; version_id: string; payload: string;
        status: string; source: string; received_at: number; reviewed_at: number | null }>(database,
        `SELECT c.id, v.experience_id, c.version_id, v.payload, c.status, c.source, c.received_at, c.reviewed_at
         FROM experience_candidates c JOIN governed_versions v ON v.id = c.version_id
         WHERE c.site = ? ORDER BY (c.status = 'pending') DESC, c.received_at DESC, c.id LIMIT ? OFFSET ?`, [site, limit, offset]);
      return candidates.map(row => ({ id: row.id, experienceId: row.experience_id, versionId: row.version_id,
        entry: parseSharedExperience(JSON.parse(row.payload)), status: row.status === 'pending'
          && row.received_at <= now() - sharedLookupLifetimeMs ? 'expired' : row.status,
        source: row.source, receivedAt: row.received_at, reviewedAt: row.reviewed_at }));
    },

    review(site: string, candidate: string, status: 'approved' | 'rejected', actor: string, reason: string) {
      return inTransaction(database, async transaction => {
        await lockSite(transaction, site);
        const time = now();
        const [item] = await rows<{ status: string; received_at: number }>(transaction,
          'SELECT status, received_at FROM experience_candidates WHERE id = ? AND site = ?', [candidate, site]);
        if (!item) throw new GovernanceError(404, '找不到该候选经验。');
        if (item.status === status) return { id: candidate, status };
        if (item.status !== 'pending' || item.received_at <= time - sharedLookupLifetimeMs) {
          throw new GovernanceError(409, '该候选已经审核或过期。');
        }
        await transaction.execute('UPDATE experience_candidates SET status = ?, reviewed_at = ? WHERE id = ?', [status, time, candidate]);
        await audit(transaction, site, actor, status, candidate, reason, time);
        return { id: candidate, status };
      });
    },

    async history(site: string, offset = 0, limit = 100) {
      return rows<{ id: string; generation: number; action: string; based_on: string | null; created_at: number }>(database,
        `SELECT id, generation, action, based_on, created_at FROM catalog_releases
         WHERE site = ? ORDER BY generation DESC LIMIT ? OFFSET ?`, [site, limit, offset]);
    },

    async importedSites() {
      const imported = await rows<{ site: string }>(database, `SELECT s.site FROM experience_sites s
        JOIN catalog_releases r ON s.current_release = r.id WHERE r.action = 'import'`, []);
      return imported.map(row => row.site);
    },

    preview(site: string, expectedGeneration: number, request: ReleaseAction) {
      return inTransaction(database, async transaction => {
        const siteRow = await lockSite(transaction, site);
        // 乐观锁：前端展示的世代必须与数据库一致，否则提示刷新后再预览。
        if (siteRow.generation !== expectedGeneration) throw new GovernanceError(409, '目录已有新版本，请刷新后重试。');
        const { before, entries } = await prepareRelease(transaction, site, siteRow, request, now());
        const old = new Map(before.map(entry => [entry.experience_id, entry]));
        const next = new Map(entries.map(entry => [entry.experience_id, entry]));
        return { generation: expectedGeneration, previousCount: old.size, nextCount: next.size,
          added: entries.filter(entry => !old.has(entry.experience_id)).map(entry => entry.experience_id),
          removed: before.filter(entry => !next.has(entry.experience_id)).map(entry => entry.experience_id),
          updated: entries.filter(entry => {
            const previous = old.get(entry.experience_id);
            return previous && previous.version_id !== entry.version_id;
          }).map(entry => entry.experience_id) };
      });
    },

    release(site: string, expectedGeneration: number, request: ReleaseAction, actor: string, reason: string): Promise<PublishedCatalog> {
      return inTransaction(database, async transaction => {
        const siteRow = await lockSite(transaction, site);
        // 与 preview 共享同一乐观锁校验，避免预览到确认期间被他人插入发布。
        if (siteRow.generation !== expectedGeneration) throw new GovernanceError(409, '目录已有新版本，请刷新后重试。');
        const time = now();
        const { entries, basedOn } = await prepareRelease(transaction, site, siteRow, request, time);
        if (request.action === 'pause' || request.action === 'restore') {
          await transaction.execute('UPDATE governed_experiences SET paused_reason = ? WHERE id = ?',
            [request.action === 'pause' ? reason : null, request.experienceId]);
        }
        const target = request.action === 'publish' ? request.candidateId
          : request.action === 'rollback' ? request.releaseId : request.experienceId;
        await audit(transaction, site, actor, 'release-target', target, reason, time);
        return writeRelease(transaction, site, siteRow, entries, request.action, basedOn, actor, reason, time);
      });
    },

    importSite(site: string, entries: ImportedExperience[], expectedGeneration: number) {
      return inTransaction(database, async transaction => {
        const siteRow = await lockSite(transaction, site, true);
        if (siteRow.generation !== expectedGeneration) throw new GovernanceError(409, '该站点目录在导入期间发生变化。');
        if (siteRow.current_release) {
          const [release] = await rows<{ action: string }>(transaction,
            'SELECT action FROM catalog_releases WHERE id = ?', [siteRow.current_release]);
          if (release.action !== 'import') throw new GovernanceError(409, '该站点已由维护者发布，请保留现有目录。');
        }
        const time = now();
        const before = await snapshotEntries(transaction, siteRow.current_release, time);
        const imported: SnapshotEntry[] = [];
        for (const { id, expiresAt, pausedReason, ...entry } of entries) {
          const version = await ensureVersion(transaction, entry, id, expiresAt - sharedLookupLifetimeMs);
          await transaction.execute('UPDATE governed_versions SET imported_expires_at = ? WHERE id = ?', [expiresAt, version]);
          await transaction.execute('UPDATE governed_experiences SET paused_reason = ? WHERE id = ?', [pausedReason ?? null, id]);
          if (pausedReason === undefined && expiresAt > time) imported.push({ experience_id: id, version_id: version, expires_at: expiresAt });
        }
        if (siteRow.current_release && JSON.stringify(before) === JSON.stringify(imported)) {
          return { site, releaseId: siteRow.current_release, generation: siteRow.generation };
        }
        return writeRelease(transaction, site, siteRow, imported, 'import', siteRow.current_release, 'sqlite-import',
          '从 SQLite 备份导入', time);
      });
    },
  };
}

export type GovernedCatalog = ReturnType<typeof createGovernedCatalog>;
