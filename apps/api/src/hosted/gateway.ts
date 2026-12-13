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
  // 单 API 实例各模型独立熔断。冷却结束后只允许一个请求探测恢复。
  const [primary, fallback] = config.models;
  const models = fallback ? [primary, fallback] : [primary];
  const circuits = new Map<string, Circuit>(models.map(model => [model.id, { failures: 0, reopenAt: 0, probing: false }]));
  function acquireCircuit(model: HostedModel) {
    const circuit = circuits.get(model.id)!;
    if (circuit.reopenAt > Date.now() || circuit.probing) return;
    if (circuit.reopenAt) circuit.probing = true;
    return circuit;
  }

  return async function guide(call: Call): Promise<Decision> {
    const { request, signal, report } = call;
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
          // 用实际发送的字节数为输入预留上界，输出按同一个客户端的生成上限预留。
          const input = Buffer.byteLength(String(init?.body ?? ''));
          try {
            reservation = await meter.reserve({ requestId: call.requestId, githubId: call.githubId, index, model },
              { input, output: modelOutputTokens });
          } catch (error) { reserveError = error; throw error; }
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
        if (failure.fault && (++circuit.failures >= 3 || circuit.reopenAt)) circuit.reopenAt = Date.now() + 30_000;
        if (!failure.fault) { circuit.failures = 0; circuit.reopenAt = 0; }
        if (!failure.retry) throw new HostedCallError(failed);
      } finally {
        circuit.probing = false;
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
