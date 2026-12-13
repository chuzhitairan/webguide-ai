import type { Pool } from 'mysql2/promise';
import type { TraceAttempt, TraceBatch, TraceDetail, TraceEvent, TraceMode } from '@webguide/shared/navigation-trace';
import { inTransaction, rows } from '../governance/database.js';

const retentionMs = 30 * 86_400_000;
export class TraceConflict extends Error {}

export function createTraceStore(database: Pool, now = Date.now) {
  return {
    store(githubId: string, batch: TraceBatch) {
      return inTransaction(database, async transaction => {
        await transaction.execute(`INSERT INTO navigation_traces (id, github_id, mode, created_at) VALUES (?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE id = navigation_traces.id`, [batch.runId, githubId, batch.mode, now()]);
        const [owner] = await rows<{ mode: TraceMode }>(transaction,
          'SELECT mode FROM navigation_traces WHERE id = ? AND github_id = ? FOR UPDATE', [batch.runId, githubId]);
        if (owner?.mode !== batch.mode) throw new TraceConflict();
        const references = [...new Set(batch.events.flatMap(event => event.requestId ?? []))];
        if (references.length) {
          const known = await rows(transaction, `SELECT id FROM hosted_requests WHERE github_id = ? AND id IN (${references.map(() => '?').join(',')})`,
            [githubId, ...references]);
          if (known.length !== references.length) throw new TraceConflict();
        }
        // 每个序号只写一次。迟到的旧批次不会覆盖已经收到的终态。
        await transaction.execute(`INSERT INTO navigation_trace_spans
          (run_id, sequence, stage, outcome, offset_ms, duration_ms, sample_count, headers_ms, model_request)
          VALUES ${batch.events.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(',')}
          ON DUPLICATE KEY UPDATE sequence = navigation_trace_spans.sequence`,
        batch.events.flatMap(event => [batch.runId, event.sequence, event.stage, event.outcome, event.atMs,
          event.durationMs, event.count, event.headersMs, event.requestId]));
        if (batch.events.some(event => event.stage === 'result')) {
          const [last] = await rows<{ sequence: number; outcome: string }>(transaction, `SELECT sequence, outcome
            FROM navigation_trace_spans WHERE run_id = ? AND stage = 'result' ORDER BY sequence DESC LIMIT 1`, [batch.runId]);
          if (last) await transaction.execute('UPDATE navigation_traces SET result = ?, result_sequence = ? WHERE id = ? AND result_sequence < ?',
            [last.outcome, last.sequence, batch.runId, last.sequence]);
        }
      });
    },
    async list(githubId: string, offset: number) {
      return rows<{ id: string; createdAt: number; mode: TraceMode; result: string | null }>(database, `SELECT id, created_at AS createdAt, mode, result
        FROM navigation_traces WHERE github_id = ? AND created_at >= ? ORDER BY created_at DESC, id LIMIT 25 OFFSET ?`,
      [githubId, now() - retentionMs, offset]);
    },
    async detail(githubId: string, id: string): Promise<TraceDetail | undefined> {
      const [run] = await rows<Pick<TraceDetail, 'mode' | 'createdAt'>>(database, `SELECT mode, created_at AS createdAt
        FROM navigation_traces WHERE id = ? AND github_id = ? AND created_at >= ?`, [id, githubId, now() - retentionMs]);
      if (!run) return;
      const events = await rows<TraceEvent>(database, `SELECT sequence, stage, outcome, offset_ms AS atMs, duration_ms AS durationMs,
        sample_count AS count, headers_ms AS headersMs, model_request AS requestId FROM navigation_trace_spans WHERE run_id = ? ORDER BY sequence`, [id]);
      const linked = [...new Set(events.flatMap(event => event.requestId ?? []))];
      const attempts = linked.length ? await rows<TraceAttempt & { requestId: string }>(database, `SELECT request_id AS requestId,
        model, status, result, input_tokens AS inputTokens, output_tokens AS outputTokens, headers_ms AS headersMs, elapsed_ms AS durationMs
        FROM hosted_attempts WHERE github_id = ? AND request_id IN (${linked.map(() => '?').join(',')}) ORDER BY request_id, attempt`,
      [githubId, ...linked]) : [];
      return { ...run, events: events.map(event => ({ ...event, attempts: attempts.filter(attempt => attempt.requestId === event.requestId) })) };
    },
  };
}

export async function pruneNavigationTraces(database: Pool, time = Date.now()) {
  await database.execute('DELETE FROM navigation_traces WHERE created_at < ? ORDER BY created_at LIMIT 50', [time - retentionMs]);
  await database.execute('DELETE FROM trace_signins WHERE expires_at < ? LIMIT 100', [time]);
  await database.execute('DELETE FROM trace_sessions WHERE expires_at < ? LIMIT 100', [time]);
}
