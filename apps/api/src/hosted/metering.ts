import type { ResultSetHeader } from 'mysql2';
import type { Pool } from 'mysql2/promise';
import { inTransaction, rows } from '../governance/database.js';
import type { HostedConfig, HostedModel } from './config.js';

export type TokenCount = { input: number; output: number };
type Attempt = { requestId: string; githubId: string; index: number; model: HostedModel };
type Scope = [key: string, limit: number];
type Reservation = Attempt & { scopes: Scope[]; utcDay: number; estimate: TokenCount };
const dayMs = 86_400_000;
const total = (count: TokenCount) => count.input + count.output;
const cost = (model: HostedModel, count: TokenCount) => Math.ceil((count.input * model.inputMicrousdPerMillion
  + count.output * model.outputMicrousdPerMillion) / 1_000_000);
export class HostedBudgetError extends Error {}

export async function pruneHostedRecords(database: Pool, time = Date.now()) {
  // 小批清理和消费一起运行，避免在引导请求中扫描历史记录。
  const traceCutoff = time - 30 * dayMs;
  const billingCutoff = Math.floor(time / dayMs) - 90;
  await database.execute('DELETE FROM hosted_signins WHERE expires_at < ? LIMIT 200', [time]);
  await database.execute('DELETE FROM hosted_sessions WHERE expires_at < ? LIMIT 200', [time]);
  await database.execute('DELETE FROM hosted_requests WHERE created_at < ? LIMIT 200', [traceCutoff]);
  await database.execute('DELETE FROM hosted_attempts WHERE utc_day < ? LIMIT 200', [billingCutoff]);
  await database.execute('DELETE FROM hosted_token_budget WHERE utc_day < ? LIMIT 200', [billingCutoff]);
}

export function createHostedMeter(database: Pool, limits: Pick<HostedConfig, 'globalTokens' | 'userTokens'>, now = Date.now) {
  return {
    async begin(input: { requestId: string; githubId: string; nodes: number; reads: number; redactions: number }) {
      const [result] = await database.execute<ResultSetHeader>(`INSERT IGNORE INTO hosted_requests
        (id, github_id, node_count, read_count, redactions, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
        [input.requestId, input.githubId, input.nodes, input.reads, input.redactions, now()]);
      return result.affectedRows === 1;
    },
    async finish(requestId: string, result: string, elapsed: number) {
      await database.execute('UPDATE hosted_requests SET result = ?, elapsed_ms = ? WHERE id = ?', [result, elapsed, requestId]);
    },
    reserve(attempt: Attempt, estimate: TokenCount) {
      return inTransaction(database, async transaction => {
        const utcDay = Math.floor(now() / dayMs);
        // 所有请求按同一顺序锁总账、账号和服务商，再记录这一次上游尝试。
        const scopes: Scope[] = [['total', limits.globalTokens], ['user:' + attempt.githubId, limits.userTokens],
          ['provider:' + attempt.model.id, attempt.model.dailyTokens]];
        for (const [scope, cap] of scopes) {
          // 先拿排他锁，再核算上限。两个调用对已有行同时从共享锁升级会互相等待。
          await transaction.execute(`INSERT INTO hosted_token_budget (utc_day, scope) VALUES (?, ?)
            ON DUPLICATE KEY UPDATE allocated = hosted_token_budget.allocated`, [utcDay, scope]);
          const [result] = await transaction.execute<ResultSetHeader>(`UPDATE hosted_token_budget SET allocated = allocated + ?
            WHERE utc_day = ? AND scope = ? AND allocated + ? <= ?`, [total(estimate), utcDay, scope, total(estimate), cap]);
          if (!result.affectedRows) throw new HostedBudgetError();
        }
        await transaction.execute(`INSERT INTO hosted_attempts (request_id, attempt, github_id, utc_day, route, model, price_version,
          status, reserved_tokens, input_tokens, output_tokens, cost_microusd) VALUES (?, ?, ?, ?, ?, ?, ?, 'reserved', ?, ?, ?, ?)`,
          [attempt.requestId, attempt.index, attempt.githubId, utcDay, attempt.model.id, attempt.model.config.name,
            attempt.model.priceVersion, total(estimate), estimate.input, estimate.output, cost(attempt.model, estimate)]);
        return { ...attempt, scopes, utcDay, estimate } satisfies Reservation;
      });
    },
    settle(reservation: Reservation, usage: TokenCount | undefined, result: string, elapsed: number, headersMs?: number) {
      return inTransaction(database, async transaction => {
        const [ledger] = await rows<{ status: string }>(transaction,
          'SELECT status FROM hosted_attempts WHERE request_id = ? AND attempt = ? FOR UPDATE', [reservation.requestId, reservation.index]);
        if (ledger?.status !== 'reserved') return;
        const count = usage ?? reservation.estimate;
        for (const [scope] of reservation.scopes) {
          await transaction.execute(`UPDATE hosted_token_budget SET allocated = CAST(allocated AS SIGNED) + ?
            WHERE utc_day = ? AND scope = ?`, [total(count) - total(reservation.estimate), reservation.utcDay, scope]);
        }
        await transaction.execute(`UPDATE hosted_attempts SET status = ?, input_tokens = ?, output_tokens = ?, cost_microusd = ?,
          result = ?, elapsed_ms = ?, headers_ms = ? WHERE request_id = ? AND attempt = ?`,
          [usage ? 'measured' : 'estimated', count.input, count.output, cost(reservation.model, count), result,
            elapsed, headersMs ?? null, reservation.requestId, reservation.index]);
      });
    },
  };
}
