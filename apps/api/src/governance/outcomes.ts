/**
 * 经验分发凭据签发与核验结果（`matched` / `mismatch`）幂等落库模块。
 *
 * 为每次线上经验使用颁发 15 分钟随机凭据（库内仅存 SHA-256 哈希并绑定安装 ID 与版本 ID），
 * 回传时在行锁保护下防重、防篡改，并在同一事务写入 Outbox 触发日统计聚合。
 */
import { randomBytes } from 'node:crypto';
import type { Pool } from 'mysql2/promise';
import { experienceHash } from '../experience-identity.js';
import { GovernanceError, lockSite } from './catalog.js';
import { inTransaction, rows } from './database.js';

type ExperienceVersion = { site: string; id: string; versionId: string; installId: string };
type Outcome = 'matched' | 'mismatch';
const credentialLifetime = 15 * 60_000;

export function createGovernanceOutcomes(database: Pool, now = Date.now) {
  return {
    issue(input: ExperienceVersion) {
      return inTransaction(database, async transaction => {
        const site = await lockSite(transaction, input.site);
        const [entry] = await rows<{ expires_at: number }>(transaction,
          `SELECT expires_at FROM catalog_release_entries WHERE release_id = ? AND experience_id = ? AND version_id = ?`,
          [site.current_release, input.id, input.versionId]);
        const time = now();
        if (!entry || entry.expires_at <= time) throw new GovernanceError(410, '该经验版本已结束分发。');
        const credential = randomBytes(32).toString('hex');
        const expiresAt = Math.min(time + credentialLifetime, entry.expires_at);
        await transaction.execute(`INSERT INTO experience_distributions
          (id, site, experience_id, version_id, install_id, expires_at) VALUES (?, ?, ?, ?, ?, ?)`,
        [experienceHash(credential), input.site, input.id, input.versionId, input.installId, expiresAt]);
        return { credential, expiresAt };
      });
    },

    record(input: ExperienceVersion & { credential: string; outcome: Outcome }) {
      return inTransaction(database, async transaction => {
        const site = await lockSite(transaction, input.site);
        const distribution = experienceHash(input.credential);
        const [issued] = await rows<{ expires_at: number }>(transaction, `SELECT expires_at FROM experience_distributions
          WHERE id = ? AND site = ? AND experience_id = ? AND version_id = ? AND install_id = ? FOR UPDATE`,
        [distribution, input.site, input.id, input.versionId, input.installId]);
        if (!issued) throw new GovernanceError(404, '找不到对应的分发记录。');
        const [known] = await rows<{ outcome: Outcome }>(transaction,
          'SELECT outcome FROM governed_outcomes WHERE distribution_id = ?', [distribution]);
        if (known?.outcome === input.outcome) return;
        if (known) throw new GovernanceError(409, '该次核验已有不同结果。');
        const time = now();
        if (issued.expires_at <= time) throw new GovernanceError(410, '分发凭据已过期。');
        const [active] = await rows<{ expires_at: number }>(transaction,
          `SELECT expires_at FROM catalog_release_entries WHERE release_id = ? AND experience_id = ? AND version_id = ?`,
          [site.current_release, input.id, input.versionId]);
        if (!active || active.expires_at <= time) throw new GovernanceError(410, '该经验版本已退出目录。');
        await transaction.execute(`INSERT INTO governed_outcomes (distribution_id, version_id, outcome, observed_at)
          VALUES (?, ?, ?, ?)`, [distribution, input.versionId, input.outcome, time]);
        await transaction.execute(`INSERT INTO experience_outbox (kind, subject_id, payload, ready_at)
          VALUES ('outcome', ?, ?, ?)`, [distribution, JSON.stringify({
          site: input.site, versionId: input.versionId, outcome: input.outcome, observedAt: time,
        }), time]);
      });
    },
  };
}
