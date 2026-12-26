/**
 * 脱敏导航诊断日志（Agent Trace，记录各阶段耗时与结果）的采集与批量上报器。
 *
 * 调用方：`controller.ts`（经 `beginNavigationTrace` 创建并透传给 `session.ts`、`model-round.ts`、`session-experience.ts`）。
 * 核心能力：仅存在有效诊断会话时启用，采集不含网页正文与任务原句的阶段耗时统计并受总条数与时长上限约束；750 毫秒节流合批（满批或 `result` 立即发送），5xx 最多重试一次、4xx 停止，每次发送前核验 `loadTraceSession` 返回的 Token（访问令牌）一致以防登出后继续上报。
 */
import { hostedOrigin } from '@webguide/shared/hosted';
import { maxTraceEvents, maxTraceMs, traceBatchPath, traceBatchSize } from '@webguide/shared/navigation-trace';
import type { TraceBatch, TraceEvent, TraceMode, TraceOutcome, TraceStage } from '@webguide/shared/navigation-trace';
import { loadTraceSession } from './hosted-client.js';

export type RecordTrace = (stage: TraceStage, outcome: TraceOutcome, detail?: { durationMs?: number; count?: number;
  headersMs?: number; requestId?: string }) => void;

export async function beginNavigationTrace(mode: TraceMode) {
  const authorization = await loadTraceSession().catch(() => undefined);
  if (!authorization) return;
  const { accessToken } = authorization;
  // 对一个诊断授权，只记录它启用后开始的引导。批次严格使用观测协议里的统计字段。
  const runId = crypto.randomUUID();
  const start = performance.now();
  const queue: TraceEvent[] = [];
  let sequence = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending = false;

  async function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (sending || !queue.length || stopped) return;
    sending = true;
    try {
      const events = queue.splice(0, traceBatchSize);
      const payload: TraceBatch = { version: 1, runId, mode, events };
      for (let attempt = 0; attempt < 2; attempt++) {
        // 每次上传都核对存储中的授权，退出或更换账号后不会继续上传旧任务。
        if ((await loadTraceSession())?.accessToken !== accessToken) { stopped = true; break; }
        const response = await fetch(hostedOrigin + traceBatchPath, { method: 'POST', credentials: 'omit', redirect: 'error',
          headers: { authorization: 'Bearer ' + accessToken, 'content-type': 'application/json' },
          body: JSON.stringify(payload), signal: AbortSignal.timeout(4_000) }).catch(() => undefined);
        if (response?.ok) break;
        if (response && response.status < 500) { stopped = true; break; }
      }
    } catch { stopped = true; }
    finally {
      sending = false;
      if (stopped) queue.length = 0;
      else if (queue.length) timer = setTimeout(() => void flush(), 400);
    }
  }

  const record: RecordTrace = (stage, outcome, detail = {}) => {
    if (stopped || sequence >= maxTraceEvents) return;
    const elapsed = Math.round(performance.now() - start);
    if (elapsed > maxTraceMs) return;
    const durationMs = Math.min(elapsed, Math.max(0, Math.round(detail.durationMs ?? 0)));
    queue.push({ stage, outcome, sequence: ++sequence, atMs: elapsed - durationMs, durationMs,
      count: detail.count ?? null, headersMs: detail.headersMs ?? null, requestId: detail.requestId ?? null });
    if (stage === 'result' || queue.length >= traceBatchSize) void flush();
    else timer ??= setTimeout(() => void flush(), 750);
  };
  return record;
}
