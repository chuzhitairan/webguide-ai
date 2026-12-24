/**
 * 【它是干什么的】
 * 扩展端脱敏导航诊断（Agent Trace，记录各阶段耗时与结果的轨迹日志）采集与批量上报器，供开发者在个人控制台排查慢点与卡点。
 * 【谁会用到它】
 * `controller.ts` 在每次引导开始时调用 `beginNavigationTrace` 创建记录器，透传给 `session.ts`、`model-round.ts` 与 `session-experience.ts` 埋点。
 * 【核心做的事】
 * - 严控隐私与容量：未开启诊断登录时直接跳过；仅上报阶段名、结果状态、耗时毫秒数、数量与 `requestId`，绝不含网页文字或任务原句，并受事件条数与总时长上限约束。
 * - 合并节流发包（`flush`）：满批或收到最终 `result` 立即上传，平时延时 750 毫秒合并批量提交；服务端 5xx 错误最多重试 1 次，4xx 错误直接停止本轮上报。
 * - 实时核对登出状态：每次发送前都重查 `loadTraceSession()` 的通行证（Token）未变更，用户关闭诊断或切换账号后立即清空队列停止上传。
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
