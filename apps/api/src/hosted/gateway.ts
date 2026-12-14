import { checkDecision } from '@webguide/shared/decision';
import type { Decision, GuideRequest } from '@webguide/shared/guide-protocol';
import type { HostedError, HostedProgress } from '@webguide/shared/hosted';
import type { ExperienceCatalog } from '@webguide/shared/experience-catalog';
import { destinationsForSite, experienceForSite } from '@webguide/shared/experience-catalog';
import { createModelGuide, ModelRequestError } from '@webguide/model-client/guide';
import { modelOutputTokens } from '@webguide/model-client/model-endpoint';
import type { HostedConfig, HostedModel } from './config.js';
import { HostedBudgetError } from './metering.js';
import type { createHostedMeter, TokenCount } from './metering.js';

/**
 * 托管模型调度网关：负责复杂度路由、三态熔断降级、精确字节预留与确定性账本结算。
 *
 * 调度与容错流程：
 * 1. **复杂度路由**：当页面节点较多（≥120）、已有多次局部补看（≥2）或带纠错反馈时，
 *    若配置了备用/强模型（`models[1]`），优先路由到备用模型，主模型退居兜底。
 * 2. **三态半开熔断器**：每个模型维护独立状态（关闭 → 连续 3 次上游故障后打开冷却 30 秒 →
 *    冷却到期进入半开，且仅放行 1 个 `probing` 请求探活，避免惊群压垮刚恢复的上游）。
 * 3. **拦截自定义 fetch 精确预留 + `finally` 必结算**：在真正发 HTTP 前根据序列化后的请求体字节数
 *    调用 `meter.reserve()`，确保未超预算才出网；无论成功、超时、被拒还是用户取消，都在 `finally` 中结算。
 */

export class HostedCallError extends Error {
  constructor(readonly code: HostedError) { super(code); }
}
type Meter = ReturnType<typeof createHostedMeter>;
type Circuit = { failures: number; reopenAt: number; probing: boolean };
type Call = { requestId: string; githubId: string; request: GuideRequest; signal: AbortSignal; useExperience: boolean;
  allowOpenPage: boolean; report(stage: HostedProgress): void };

function providerUsage(value: unknown): TokenCount | undefined {
  if (!value || typeof value !== 'object') return;
  const fields = value as Record<string, unknown>;
  const input = fields.prompt_tokens ?? fields.input_tokens ?? fields.promptTokenCount;
  const output = fields.completion_tokens ?? fields.output_tokens ?? fields.candidatesTokenCount;
  if (typeof input === 'number' && typeof output === 'number' && [input, output].every(count => Number.isSafeInteger(count) && count >= 0 && count <= 1_000_000)) {
    return { input, output };
  }
}

function failureOf(error: unknown, timedOut: boolean): { code: HostedError; retry: boolean; fault: boolean } {
  if (timedOut) return { code: 'timeout', retry: true, fault: true };
  if (error instanceof HostedCallError) return { code: error.code, retry: error.code === 'rejected', fault: false };
  if (!(error instanceof ModelRequestError)) return { code: 'unavailable', retry: false, fault: false };
  const failure = error.failure;
  if (failure.outcome === 'model-http') {
    const retry = failure.upstreamStatus === 429 || failure.upstreamStatus >= 500;
    return { code: 'upstream', retry, fault: retry };
  }
  if (failure.outcome === 'model-connection') return { code: 'upstream', retry: true, fault: true };
  return { code: 'rejected', retry: true, fault: false };
}

export function createHostedGateway(config: HostedConfig, meter: Meter, catalog?: ExperienceCatalog, fetchModel = fetch) {
  // 单 API 实例各模型独立熔断。冷却结束后只允许一个请求（probing）进入半开状态探测恢复。
  const [primary, fallback] = config.models;
  const models = fallback ? [primary, fallback] : [primary];
  const circuits = new Map<string, Circuit>(models.map(model => [model.id, { failures: 0, reopenAt: 0, probing: false }]));
  function acquireCircuit(model: HostedModel) {
    const circuit = circuits.get(model.id)!;
    // 打开冷却期内直接跳过；已有探测请求在途时也跳过，防止并发请求同时击中半开上游。
    if (circuit.reopenAt > Date.now() || circuit.probing) return;
    if (circuit.reopenAt) circuit.probing = true;
    return circuit;
  }

  return async function guide(call: Call): Promise<Decision> {
    const { request, signal, report } = call;
    // 复杂轮次优先尝试备用/更强模型（models[1]），简单轮次默认走低延迟主模型（models[0]）。
    const complex = request.page.nodes.length >= 120 || request.reads.length >= 2 || Boolean(request.feedback);
    const ordered = complex && fallback ? [fallback, primary] : models;
    let failed: HostedError = 'capacity';
    let attempts = 0;
    const experience = call.useExperience ? experienceForSite(catalog, request.page.site) : [];
    const destinations = call.allowOpenPage ? destinationsForSite(experience, request.page.site) : [];
    for (const model of ordered) {
      signal.throwIfAborted();
      const circuit = acquireCircuit(model);
      if (!circuit) continue;
      const index = ++attempts;
      const started = performance.now();
      const deadline = AbortSignal.timeout(config.attemptMs);
      const upstream = AbortSignal.any([signal, deadline]);
      let headers: number | undefined;
      let usage: TokenCount | undefined;
      let reservation: Awaited<ReturnType<Meter['reserve']>> | undefined;
      let reserveError: unknown;
      let result = 'cancelled';
      report(index > 1 || model !== ordered[0] ? 'fallback' : 'model');
      try {
        const modelGuide = createModelGuide(model.config, async (address, init) => {
          // 拦截序列化后的真实 HTTP Body：按精确字节数作为输入 Token 上界预留额度，超限直接拦截不出网。
          const input = Buffer.byteLength(String(init?.body ?? ''));
          try {
            reservation = await meter.reserve({ requestId: call.requestId, githubId: call.githubId, index, model },
              { input, output: modelOutputTokens });
          } catch (error) { reserveError = error; throw error; }
          // 若预留期间客户端已断开，把用量清零并立刻中止，不再真正发起上游请求。
          if (upstream.aborted) { usage = { input: 0, output: 0 }; upstream.throwIfAborted(); }
          const response = await fetchModel(address, init);
          headers = Math.round(performance.now() - started);
          return response;
        }, undefined, value => { usage = providerUsage(value); });
        const reply = await modelGuide(request, upstream, experience, destinations, call.allowOpenPage);
        upstream.throwIfAborted();
        report('checking');
        const decision = checkDecision(reply, request, destinations, call.allowOpenPage);
        if ('reason' in decision) throw new HostedCallError('rejected');
        circuit.failures = 0;
        circuit.reopenAt = 0;
        result = 'ok';
        return decision;
      } catch (error) {
        signal.throwIfAborted();
        if (reserveError) {
          const code = reserveError instanceof HostedBudgetError ? 'budget' : 'unavailable';
          result = code;
          throw new HostedCallError(code);
        }
        const failure = failureOf(error, deadline.aborted);
        failed = failure.code;
        result = failure.code;
        // 连续 3 次上游故障或半开探测再次失败时进入 30 秒冷却；非上游故障（如格式被拒）清零故障计数。
        if (failure.fault && (++circuit.failures >= 3 || circuit.reopenAt)) circuit.reopenAt = Date.now() + 30_000;
        if (!failure.fault) { circuit.failures = 0; circuit.reopenAt = 0; }
        if (!failure.retry) throw new HostedCallError(failed);
      } finally {
        circuit.probing = false;
        // 只要完成了预留，无论成功、取消还是异常都必须在 finally 结算，保证多扣额度及时退还。
        if (reservation) {
          await meter.settle(reservation, usage, result, Math.round(performance.now() - started), headers).catch(() => {
            // 已预留的用量仍在账上，留待对账。这里不再向上游重发。
            console.warn('[hosted] 用量待对账', { requestId: call.requestId, attempt: index });
          });
        }
      }
    }
    throw new HostedCallError(failed);
  };
}
