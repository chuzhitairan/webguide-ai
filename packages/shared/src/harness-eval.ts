/**
 * 自动化导航评测（Harness Eval）报告的数据契约、校验器与聚合统计工具。
 *
 * 定义离线回放、模拟页与真实站点评测结构，提供严格格式校验及 `evalSummary` / `pairedEval`
 * 等完成率、误判数、分位延迟（P50 / P95）与 Token 节省率计算函数。
 */
import { exactObject } from './console.js';

export const evalSources = ['replay', 'simulation', 'real-site'] as const;
export const evalStrategies = ['off', 'learn', 'reuse'] as const;
export type EvalSource = typeof evalSources[number];
export type EvalStrategy = typeof evalStrategies[number];
export type EvalTrial = { caseId: string; trial: number; strategy: EvalStrategy; expected: 'complete' | 'blocked';
  truth: boolean; announced: boolean; highlightMs: number | null; calls: number; tokens: number | null };
export type EvalReport = { version: 1; suite: string; source: EvalSource; date: string; revision: string; browser: string;
  model: string; environment: string; seed: number; passed: boolean; trials: EvalTrial[] };
export type PublicEval = { version: 1; report: EvalReport };
export type EvalRun = Omit<EvalReport, 'version' | 'trials'> & { id: string };

const code = (value: unknown, max: number) => typeof value === 'string' && value.length <= max && /^[a-zA-Z0-9._-]+$/.test(value);
const count = (value: unknown, max: number) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;

export function isEvalTrial(value: unknown): value is EvalTrial {
  return exactObject(value, ['caseId', 'trial', 'strategy', 'expected', 'truth', 'announced', 'highlightMs', 'calls', 'tokens'])
    && code(value.caseId, 64) && value.trial !== 0 && count(value.trial, 1000) && evalStrategies.some(strategy => strategy === value.strategy)
    && (value.expected === 'complete' || value.expected === 'blocked') && typeof value.truth === 'boolean' && typeof value.announced === 'boolean'
    && (value.highlightMs === null || count(value.highlightMs, 600_000)) && count(value.calls, 100)
    && (value.tokens === null || count(value.tokens, 10_000_000));
}

export function isEvalReport(value: unknown): value is EvalReport {
  if (!exactObject(value, ['version', 'suite', 'source', 'date', 'revision', 'browser', 'model', 'environment', 'seed', 'passed', 'trials'])
    || value.version !== 1 || !evalSources.some(source => source === value.source) || !code(value.suite, 40)
    || typeof value.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.date) || typeof value.revision !== 'string'
    || !/^[\da-f]{40}$/.test(value.revision) || !code(value.browser, 60) || !code(value.model, 60) || !code(value.environment, 60)
    || !count(value.seed, 2 ** 32 - 1) || typeof value.passed !== 'boolean' || !Array.isArray(value.trials)
    || !value.trials.length || value.trials.length > 1000 || !value.trials.every(isEvalTrial)) return false;
  const keys = new Set(value.trials.map(trial => `${trial.caseId}:${trial.trial}:${trial.strategy}`));
  return keys.size === value.trials.length;
}

export function isPublicEval(value: unknown): value is PublicEval {
  return exactObject(value, ['version', 'report']) && value.version === 1 && isEvalReport(value.report) && value.report.passed
    && value.report.trials.every(trial => trial.expected === 'complete' ? trial.truth && trial.announced : !trial.truth && !trial.announced);
}

export function evalSummary(trials: EvalTrial[]) {
  const timings = trials.flatMap(trial => trial.highlightMs ?? []).sort((left, right) => left - right);
  const quantile = (p: number) => timings.length ? timings[Math.ceil(p * timings.length) - 1] : null;
  return {
    trials: trials.length,
    completed: trials.filter(trial => trial.truth && trial.announced).length,
    falseCompletions: trials.filter(trial => !trial.truth && trial.announced).length,
    announcements: trials.filter(trial => trial.announced).length,
    unhighlighted: trials.length - timings.length,
    p50: quantile(.5), p95: quantile(.95),
    calls: trials.reduce((sum, trial) => sum + trial.calls, 0),
  };
}

export function pairedEval(baseline: EvalTrial[], comparison: EvalTrial[]) {
  const key = (trial: EvalTrial) => `${trial.caseId}:${trial.trial}:${trial.expected}`;
  const byTrial = new Map(comparison.map(trial => [key(trial), trial]));
  const paired = baseline.flatMap(left => {
    const right = byTrial.get(key(left));
    return right ? [{ left, right }] : [];
  });
  const measured = paired.filter(({ left, right }) => left.tokens !== null && right.tokens !== null);
  const original = measured.reduce((sum, pair) => sum + (pair.left.tokens ?? 0), 0);
  const current = measured.reduce((sum, pair) => sum + (pair.right.tokens ?? 0), 0);
  return { paired, measured: measured.length, tokenSavings: original ? (original - current) / original : null };
}
