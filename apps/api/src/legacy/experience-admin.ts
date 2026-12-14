import { existsSync } from 'node:fs';
import { isExperienceKey } from '@webguide/shared/arrival-hint';
import { openExperienceEvidenceStore } from './experience-evidence-store.js';
import type { ExperienceEvidenceStore } from './experience-evidence-store.js';
import { isExperienceSite, sharedLookupLifetimeMs } from '@webguide/shared/shared-lookup';
import type { SharedExperience } from '@webguide/shared/shared-lookup';
import { openSharedLookupStore } from './shared-lookup-store.js';
import type { SharedLookupStore } from './shared-lookup-store.js';

/**
 * 旧版 v1 SQLite 经验目录与到达线索维护 CLI。
 * 供旧部署环境在容器内排查命中/失配率、停用过时条目或复验恢复；
 * 根目录的 `apps/api/src/experience-admin.ts` 保留转发入口以兼容既有运维命令。
 */

const usage = `经验维护命令
  list <站点>              查看该站点的经验与近期使用结果
  show <条目编号>          查看完整条目
  pause <条目编号> <原因>  停止分发条目
  resume <条目编号>        复验后恢复分发`;

type Command = { action: 'list'; site: string }
  | { action: 'show' | 'resume'; id: string }
  | { action: 'pause'; id: string; reason: string };

function readCommand([action, value, ...rest]: string[]): Command {
  if (action === 'list' && isExperienceSite(value) && !rest.length) return { action, site: value };
  if (isExperienceKey(value)) {
    if ((action === 'show' || action === 'resume') && !rest.length) return { action, id: value };
    const reason = rest[0]?.trim();
    if (action === 'pause' && rest.length === 1 && reason && reason.length <= 200) return { action, id: value, reason };
  }
  throw new Error('参数不正确。请填写站点主机名或完整条目编号，停用原因最多 200 字。\n' + usage);
}

function databasePath(key: string): string {
  const file = process.env[key]?.trim();
  if (!file || !existsSync(file)) throw new Error(`找不到 ${key} 对应的数据库。请使用已经部署的经验服务或已有的本地数据库。`);
  return file;
}

function describeEntry(entry: SharedExperience): string {
  if ('query' in entry) return `${entry.query} · ${entry.panel.label}`;
  if (entry.kind === 'entrance') return `${entry.control.label} · ${entry.panel.label}`;
  if (entry.kind === 'heading') return `${entry.caption} · ${entry.option}`;
  const links = entry.kind === 'navigation' ? entry.navigation.map(hop => hop.control.label) : [];
  return [...links, ...entry.steps.map(step => step.control.label)].join(' → ');
}

function reviewFields(entry: { id: string; expiresAt: number; pausedReason?: string },
  outcomes: ReturnType<ExperienceEvidenceStore['experienceOutcomes']>, conflicting = false) {
  const { id, expiresAt, pausedReason } = entry;
  return { id, status: pausedReason !== undefined ? '停用' : expiresAt <= Date.now() ? '过期' : conflicting ? '冲突' : '可用',
    reason: pausedReason, expiresAt: new Date(expiresAt).toISOString(),
    outcomes: outcomes.get(id) ?? { matched: 0, mismatch: 0 } };
}

function activeHintCounts(hints: ReturnType<ExperienceEvidenceStore['listHintsForReview']>): Map<string, number> {
  const now = Date.now();
  const counts = new Map<string, number>();
  for (const { lookupKey, pausedReason, expiresAt } of hints) {
    if (pausedReason === undefined && expiresAt > now) counts.set(lookupKey, (counts.get(lookupKey) ?? 0) + 1);
  }
  return counts;
}

function run(command: Command, catalog: SharedLookupStore, evidence: ExperienceEvidenceStore) {
  if (command.action === 'list') {
    const { site } = command;
    const outcomes = evidence.experienceOutcomes(site);
    const hints = evidence.listHintsForReview(site);
    const active = activeHintCounts(hints);
    const entries = [
      ...catalog.listForReview(site).map(entry => ({ ...reviewFields(entry, outcomes), description: describeEntry(entry) })),
      ...hints.map(hint => ({ ...reviewFields(hint, outcomes, (active.get(hint.lookupKey) ?? 0) > 1),
        description: `到达线索 · ${hint.area}`, lookupKey: hint.lookupKey })),
    ];
    entries.sort((a, b) => b.outcomes.mismatch - a.outcomes.mismatch);
    return { site, windowDays: sharedLookupLifetimeMs / 86_400_000, entries };
  }
  const { id } = command;
  const entry = catalog.findForReview(id);
  const hint = entry ? undefined : evidence.findHintForReview(id);
  const target = entry ?? hint;
  if (!target) throw new Error('找不到该经验条目。请从站点列表复制完整编号。');
  if (command.action === 'show') {
    const active = hint && activeHintCounts(evidence.listHintsForReview(hint.site)).get(hint.lookupKey);
    return { ...target, ...reviewFields(target, evidence.experienceOutcomes(target.site), (active ?? 0) > 1) };
  }
  if (command.action === 'resume' && target.pausedReason === undefined) {
    if (target.expiresAt <= Date.now()) throw new Error('该条目已过期。重新走通任务后可以再次贡献。');
    return { id, message: '该条目已经启用' };
  }
  const changed = command.action === 'pause'
    ? (entry ? catalog.pause(id, command.reason) : evidence.pauseHint(id, command.reason))
    : (entry ? catalog.resume(id) : evidence.resumeHint(id));
  if (!changed) throw new Error('该条目已经不在目录中。');
  return { id, message: command.action === 'pause' ? '已停止分发' : '已解除停用' };
}

try {
  const args = process.argv.slice(2);
  if (!args.length || (args.length === 1 && args[0] === '--help')) console.log(usage);
  else {
    const command = readCommand(args);
    const catalogFile = databasePath('WG_EXPERIENCE_DATABASE');
    const evidenceFile = databasePath('WG_TRIAL_DATABASE');
    const catalog = openSharedLookupStore(catalogFile);
    try {
      const evidence = openExperienceEvidenceStore(evidenceFile);
      try { console.log(JSON.stringify(run(command, catalog, evidence), null, 2)); }
      finally { evidence.close(); }
    } finally { catalog.close(); }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
