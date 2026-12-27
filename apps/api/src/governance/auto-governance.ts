/**
 * 经验目录自动治理策略模块（多源防刷自动晋升 + 高危/冲突拦截 + 高失配自动熔断停用）。
 *
 * 设计边界：
 * 1. **防女巫攻击佐证（`observerFromRequest`）**：同一候选条目同时对来源 IP 与扩展 `installId` 做 SHA-256 哈希去重，
 *    单机伪造多个安装编号或单设备切换多网络都仅计 1 票，必须凑齐多个完全独立来源交叉验证才允许自动晋升。
 * 2. **风控与冲突转人工（`isHighRiskCandidate` / `hasAutoPromoteConflict`）**：涉及删除、注销、支付、权限等高危动作，
 *    或与现网条目存在路线目的地/查找词冲突的候选一律拦截留在候选池，由维护者人工复核。
 * 3. **高失配自动熔断（`sweepAutoPause`）**：后台 Worker 巡检近 7 天真实核验分布，仅当总样本达标、
 *    独立安装数达标且失配率触及阈值时调用标准 `catalog.release(..., 'pause')` 自动下线并写审计，保留管理员一键恢复/回滚权。
 */
import type { Pool } from 'mysql2/promise';
import { isSharedNavigation } from '@webguide/shared/shared-lookup';
import type { SharedExperienceInput } from '@webguide/shared/shared-lookup';
import { experienceHash } from '../experience-identity.js';
import { GovernanceError } from './catalog.js';
import type { GovernedCatalog } from './catalog.js';
import { rows } from './database.js';

export const autoGovernanceActor = 'auto-governance';
const dayMs = 86_400_000;

export interface AutoGovernanceConfig {
  enabled: boolean;
  minPromoteSources: number;
  minPauseOutcomes: number;
  minPauseInstalls: number;
  pauseMismatchRatio: number;
  pauseLookbackMs: number;
}

export interface CandidateObserver {
  sourceHash: string;
  installHash: string;
}

export interface AutoPausedItem {
  site: string;
  experienceId: string;
  generation: number;
  matched: number;
  mismatch: number;
  mismatchInstalls: number;
}

export const defaultAutoGovernanceConfig: AutoGovernanceConfig = {
  enabled: false,
  minPromoteSources: 3,
  minPauseOutcomes: 5,
  minPauseInstalls: 3,
  pauseMismatchRatio: 0.5,
  pauseLookbackMs: 7 * dayMs,
};

function boundedInt(raw: string | undefined, fallback: number, min: number, max: number, name: string) {
  if (raw === undefined || !raw.trim()) return fallback;
  const trimmed = raw.trim();
  const value = Number(trimmed);
  if (!/^\d+$/.test(trimmed) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} 必须是 ${min} 到 ${max} 之间的整数。`);
  }
  return value;
}

/** 从环境变量解析自动治理策略；默认关闭，开启时强制最低 2 个独立来源防止单源投毒。 */
export function readAutoGovernanceConfig(env: NodeJS.ProcessEnv): AutoGovernanceConfig {
  const enabled = env.WG_AUTO_GOVERNANCE_ENABLED === '1';
  return {
    ...defaultAutoGovernanceConfig,
    enabled,
    minPromoteSources: boundedInt(env.WG_AUTO_PROMOTE_MIN_SOURCES, defaultAutoGovernanceConfig.minPromoteSources,
      2, 20, 'WG_AUTO_PROMOTE_MIN_SOURCES'),
  };
}

/** 对来源 IP 与匿名安装编号分别做域分离 SHA-256 摘要，不在数据库中留存明文 IP。 */
export function observerFromRequest(sourceIp: string, installId?: string): CandidateObserver {
  const normalizedIp = sourceIp.trim() || 'unknown';
  return {
    sourceHash: experienceHash('candidate-ip:' + normalizedIp),
    installHash: installId
      ? experienceHash('candidate-install:' + installId)
      : experienceHash('candidate-ip-fallback:' + normalizedIp),
  };
}

// 涉及破坏性修改、交易资金、账号注销或认证凭据的高危操作关键词，禁止自动晋升，一律转人工审核。
const highRiskZh = /删除|移除|清空|销毁|注销|退订|解绑|支付|付款|下单|购买|结算|充值|转账|提现|退款|重置密码|修改密码|退出登录|登出|停用账号|关闭账号|修改权限|移交所有权/;
const highRiskEn = /\b(?:delete|remove|destroy|purge|erase|deactivate|terminate|unsubscribe|revoke|pay|payment|checkout|purchase|buy|billing|charge|transfer|withdraw|refund|password|passkey|logout|log\s*out|sign\s*out|disconnect|disable\s+account|close\s+account)\b/i;

function candidateLabels(entry: SharedExperienceInput): string[] {
  if (!('kind' in entry)) return [entry.term, entry.query, entry.panel.label];
  if (entry.kind === 'entrance') return [entry.panel.label, entry.control.label, ...(entry.intents?.flat() ?? [])];
  if (entry.kind === 'heading') return [entry.caption, entry.option];
  const stepLabels = entry.steps.flatMap(step => [step.control.label, ...(step.region ? [step.region.label] : [])]);
  return entry.kind === 'navigation'
    ? [...entry.navigation.map(hop => hop.control.label), ...stepLabels]
    : stepLabels;
}

/** 检测候选经验标签是否命中高危敏感动作关键词。 */
export function isHighRiskCandidate(entry: SharedExperienceInput): boolean {
  return candidateLabels(entry).some(label => highRiskZh.test(label) || highRiskEn.test(label));
}

/**
 * 检测候选经验是否与同站现有活跃条目存在明显路由或词条冲突：
 * - 跨页导航：同一起点与同一首跳控件指向不同目的页；
 * - 查找词条：同一规范化查找词指向不同搜索词或不同面板。
 * 同一逻辑经验（`existing.id === candidateId`）的版本升级不视为冲突。
 */
export function hasAutoPromoteConflict(
  activeEntries: readonly (SharedExperienceInput & { id: string })[],
  candidate: SharedExperienceInput,
  candidateId: string,
): boolean {
  for (const existing of activeEntries) {
    if (existing.id === candidateId) continue;
    if (isSharedNavigation(candidate) && isSharedNavigation(existing)) {
      const nextHop = candidate.navigation[0];
      const currentHop = existing.navigation[0];
      if (nextHop && currentHop && candidate.key === existing.key && nextHop.scopeKey === currentHop.scopeKey
        && nextHop.control.role === currentHop.control.role && nextHop.control.label === currentHop.control.label
        && nextHop.destinationKey !== currentHop.destinationKey) {
        return true;
      }
    } else if (!('kind' in candidate) && !('kind' in existing)) {
      if (candidate.term.trim().toLowerCase() === existing.term.trim().toLowerCase()
        && (candidate.query.trim().toLowerCase() !== existing.query.trim().toLowerCase()
          || candidate.panel.label !== existing.panel.label)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 巡检线上活跃目录中近期核验失配率过高的经验并自动执行标准停用发布（`action = 'pause'`）。
 * 必须同时满足总核验次数、独立失配安装数与失配率三个条件，防止单客户端恶意刷失配下架好经验。
 */
export async function sweepAutoPause(
  database: Pool,
  catalog: Pick<GovernedCatalog, 'release'>,
  config: AutoGovernanceConfig,
  now = Date.now,
): Promise<AutoPausedItem[]> {
  if (!config.enabled) return [];
  const time = now();
  const lookbackStart = time - config.pauseLookbackMs;
  const degraded = await rows<{
    site: string;
    generation: number;
    experience_id: string;
    matched_count: number;
    mismatch_count: number;
    mismatch_installs: number;
  }>(database, `SELECT s.site, s.generation, c.experience_id,
      SUM(o.outcome = 'matched') AS matched_count,
      SUM(o.outcome = 'mismatch') AS mismatch_count,
      COUNT(DISTINCT CASE WHEN o.outcome = 'mismatch' THEN d.install_id END) AS mismatch_installs
    FROM experience_sites s
    JOIN catalog_release_entries c ON c.release_id = s.current_release AND c.expires_at > ?
    JOIN governed_experiences e ON e.id = c.experience_id AND e.paused_reason IS NULL
    JOIN governed_outcomes o ON o.version_id = c.version_id AND o.observed_at >= ?
    JOIN experience_distributions d ON d.id = o.distribution_id
    GROUP BY s.site, s.generation, c.experience_id, c.version_id
    HAVING (SUM(o.outcome = 'matched') + SUM(o.outcome = 'mismatch')) >= ?
      AND COUNT(DISTINCT CASE WHEN o.outcome = 'mismatch' THEN d.install_id END) >= ?
      AND SUM(o.outcome = 'mismatch') >= (SUM(o.outcome = 'matched') + SUM(o.outcome = 'mismatch')) * ?`,
  [time, lookbackStart, config.minPauseOutcomes, config.minPauseInstalls, config.pauseMismatchRatio]);

  const paused: AutoPausedItem[] = [];
  for (const row of degraded) {
    const matched = Number(row.matched_count);
    const mismatch = Number(row.mismatch_count);
    const mismatchInstalls = Number(row.mismatch_installs);
    const reason = `自动熔断：近 7 天核验失配率过高（${mismatch} 失配 / ${matched} 命中，${mismatchInstalls} 独立安装）`;
    try {
      const released = await catalog.release(
        row.site,
        Number(row.generation),
        { action: 'pause', experienceId: row.experience_id },
        autoGovernanceActor,
        reason,
      );
      paused.push({
        site: row.site,
        experienceId: row.experience_id,
        generation: released.generation,
        matched,
        mismatch,
        mismatchInstalls,
      });
    } catch (error) {
      // 若期间管理员并发推进了站点世代（409），跳过本轮等待下一次巡检按最新快照重新判断。
      if (error instanceof GovernanceError && error.statusCode === 409) continue;
      throw error;
    }
  }
  return paused;
}
