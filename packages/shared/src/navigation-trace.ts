/**
 * 端云协同导航诊断追踪（Agent Trace）的协议常量、类型契约与入站校验器。
 *
 * 定义引导阶段与结果枚举、扩展批量上报载荷（`TraceBatch`）、服务端模型尝试明细及公开演示快照的格式约束。
 */
import { exactObject } from './console.js';
import { hostedAuthPath, isHostedRequestId } from './hosted.js';

export const traceAuthPath = hostedAuthPath + '/trace';
export const traceBatchPath = '/api/v2/traces/batches';
export const traceStages = ['observe', 'read', 'cache', 'experience', 'model', 'fallback', 'retry', 'verify', 'result'] as const;
export const traceOutcomes = ['ok', 'empty', 'hit', 'miss', 'wait', 'rejected', 'timeout', 'cancelled', 'failed',
  'complete', 'paused', 'stopped'] as const;
export type TraceStage = typeof traceStages[number];
export type TraceOutcome = typeof traceOutcomes[number];
export type TraceMode = 'direct' | 'hosted';
export type TraceSpan = { stage: TraceStage; outcome: TraceOutcome; atMs: number; durationMs: number; count: number | null;
  headersMs: number | null };
export type TraceEvent = TraceSpan & { sequence: number; requestId: string | null };
export type TraceBatch = { version: 1; runId: string; mode: TraceMode; events: TraceEvent[] };
export type TraceAttempt = { model: string; status: 'estimated' | 'measured' | 'reserved'; result: string | null;
  inputTokens: number; outputTokens: number; headersMs: number | null; durationMs: number | null };
export type TraceDetail = { mode: TraceMode; createdAt: number; events: (TraceEvent & { attempts: TraceAttempt[] })[] };
export type PublicTrace = { version: 1; date: string; source: 'browser-fixture'; mode: TraceMode; spans: TraceSpan[] };
export const maxTraceEvents = 256;
export const traceBatchSize = 32;
export const maxTraceMs = 7_200_000;

const spanKeys = ['stage', 'outcome', 'atMs', 'durationMs', 'count', 'headersMs'];
const natural = (value: unknown, limit: number) => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= limit;
const isMode = (value: unknown) => value === 'direct' || value === 'hosted';

function validSpan(value: Record<string, unknown>) {
  return traceStages.some(stage => stage === value.stage) && traceOutcomes.some(outcome => outcome === value.outcome)
    && natural(value.atMs, maxTraceMs) && natural(value.durationMs, maxTraceMs)
    && (value.count === null || natural(value.count, 1000)) && (value.headersMs === null || natural(value.headersMs, maxTraceMs));
}

export function isTraceBatch(value: unknown): value is TraceBatch {
  return exactObject(value, ['version', 'runId', 'mode', 'events']) && value.version === 1 && isHostedRequestId(value.runId)
    && isMode(value.mode) && Array.isArray(value.events) && value.events.length > 0 && value.events.length <= traceBatchSize
    && value.events.every((event, index, events) => exactObject(event, [...spanKeys, 'sequence', 'requestId']) && validSpan(event)
      && natural(event.sequence, maxTraceEvents) && Number(event.sequence) > (index ? events[index - 1].sequence : 0)
      && (event.requestId === null || value.mode === 'hosted' && event.stage === 'model' && isHostedRequestId(event.requestId)));
}

export function isPublicTrace(value: unknown): value is PublicTrace {
  return exactObject(value, ['version', 'date', 'source', 'mode', 'spans']) && value.version === 1
    && value.source === 'browser-fixture' && isMode(value.mode) && typeof value.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.date)
    && Array.isArray(value.spans) && value.spans.length > 0 && value.spans.length <= maxTraceEvents
    && value.spans.every(span => exactObject(span, spanKeys) && validSpan(span));
}
