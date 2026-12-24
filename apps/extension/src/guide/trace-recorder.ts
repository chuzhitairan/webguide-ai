/**
 * 扩展端脱敏导航诊断（Agent Trace）采集与批量上报器。
 * 仅记录枚举阶段名称、相对毫秒耗时与节点计数（不采集网页文本和目标原句），按批提交到个人控制台排查。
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
