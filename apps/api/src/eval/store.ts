/**
 * Harness Eval 评测报告的幂等入库与只读查询存储。
 *
 * 导入时对报告对象按递归键序规范化并计算 SHA-256 作为稳定主键，在单事务内以行锁避免重复写入试次明细。
 */
import { createHash } from 'node:crypto';
import type { Pool } from 'mysql2/promise';
import type { EvalReport, EvalRun, EvalTrial } from '@webguide/shared/harness-eval';
import { isEvalReport } from '@webguide/shared/harness-eval';
import { consolePageSize } from '../console/read-model.js';
import { inTransaction, rows } from '../governance/database.js';

type RunRow = Omit<EvalRun, 'passed'> & { passed: number };
type TrialRow = Omit<EvalTrial, 'truth' | 'announced'> & { truth: number; announced: number };
const runColumns = 'id, suite, source, report_date AS date, revision, browser, model, environment, seed, passed';

export function createEvalStore(database: Pool) {
  return {
    async import(report: EvalReport) {
      if (!isEvalReport(report)) throw new Error('Eval 报告格式无效。');
      // 对象键顺序不会改变导入身份。试次以一次数据库事务整体提交。
      const id = createHash('sha256').update(JSON.stringify(report, (_key, value: unknown) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)))
          : value)).digest('hex');
      await inTransaction(database, async transaction => {
        await transaction.execute(`INSERT INTO harness_eval_runs
          (id, suite, source, report_date, revision, browser, model, environment, seed, passed, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE id = harness_eval_runs.id`,
        [id, report.suite, report.source, report.date, report.revision, report.browser, report.model, report.environment,
          report.seed, Number(report.passed), Date.now()]);
        const existing = await rows<{ present: number }>(transaction,
          'SELECT 1 AS present FROM harness_eval_trials WHERE run_id = ? LIMIT 1 FOR UPDATE', [id]);
        if (existing.length) return;
        for (const trial of report.trials) {
          await transaction.execute(`INSERT INTO harness_eval_trials
            (run_id, case_id, trial_num, strategy, expected, truth, announced, highlight_ms, model_calls, tokens)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, trial.caseId, trial.trial, trial.strategy, trial.expected, Number(trial.truth), Number(trial.announced),
            trial.highlightMs, trial.calls, trial.tokens]);
        }
      });
      return id;
    },
    async list() {
      const runs = await rows<RunRow>(database,
        `SELECT ${runColumns} FROM harness_eval_runs ORDER BY created_at DESC, id DESC LIMIT ?`, [consolePageSize]);
      return runs.map(run => ({ ...run, passed: Boolean(run.passed) }));
    },
    async detail(id: string): Promise<EvalReport | undefined> {
      const [run] = await rows<Omit<RunRow, 'id'>>(database,
        `SELECT suite, source, report_date AS date, revision, browser, model, environment, seed, passed
        FROM harness_eval_runs WHERE id = ?`, [id]);
      if (!run) return;
      const { passed, ...metadata } = run;
      const results = await rows<TrialRow>(database, `SELECT case_id AS caseId, trial_num AS trial, strategy,
        expected, truth, announced, highlight_ms AS highlightMs, model_calls AS calls, tokens
        FROM harness_eval_trials WHERE run_id = ? ORDER BY case_id, trial_num, strategy`, [id]);
      return { version: 1, ...metadata, passed: Boolean(passed),
        trials: results.map(trial => ({ ...trial, truth: Boolean(trial.truth), announced: Boolean(trial.announced) })) };
    },
  };
}
