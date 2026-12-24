/**
 * 【它是干什么的】
 * 大模型调用的「双层预算与自动纠错重试控制器」，防止单次引导无限调用浪费额度或卡死页面。
 * 【谁会用到它】
 * `session.ts` 在每轮判断时通过 `createModelBudget` 发起模型调用；`controller.ts` 引用 `guideRequestLimit` 展示与校验额度上限。
 * 【核心做的事】
 * - 双层限流：任务级累计最多 12 次请求（跨暂停与换页保留计数），回合级限 3 次判断与 45 秒推理耗时，触顶自动切为仅靠现有证据收尾（`finishOnly`）。
 * - 请求装配：用 `formatGuideFeedback` 截断并优先保留最新纠错说明；仅在新任务首次用户触发时放行联网搜索与到达线索。
 * - 分级重试：权限/超时/联网故障直接报错，普通异常或输出不合规（`RejectedGuideDecision`）每轮最多重试一次，并调用 `decision-recovery.ts` 生成纠错提示与本地补看。
 */
import { guideFeedbackLimit } from '@webguide/shared/guide-protocol';
import type { Decision, GuideRequest } from '@webguide/shared/guide-protocol';
import type { ExperienceHint, VerifiedDestination } from '@webguide/shared/experience-catalog';
import type { RecalledArrivalHint } from './arrival-experience.js';
import { decisionCorrection, recoveryQueries } from './decision-recovery.js';
import { GuideModelAccessError, GuideResponseTimeout, GuideSearchError, RejectedGuideDecision } from './model-client.js';
import type { WebSearchContext } from './model-client.js';
import type { createRoundEvidence } from './round-evidence.js';
import type { RecordTrace } from './trace-recorder.js';

export type ChooseGuide = (input: GuideRequest, signal: AbortSignal, webSearch?: WebSearchContext,
  experience?: readonly ExperienceHint[]) => Promise<Decision | { kind: 'webSources'; results: VerifiedDestination[] }>;

export const guideRequestLimit = 12;
const maxJudgments = 3;
// 用户按提示操作的时间不计入当前引导回合。
const roundTimeMs = 45_000;

interface ModelTurnContext {
  signal: AbortSignal;
  userDriven: boolean;
  finishWithKnownEvidence: boolean;
  evidence: ReturnType<typeof createRoundEvidence>;
  webResults: VerifiedDestination[];
  hints?: ExperienceHint[];
  arrivalHint?: Promise<RecalledArrivalHint | undefined>;
  markArrivalHintUsed?(id: string): void;
}

export function formatGuideFeedback(previous?: string, correction?: string) {
  if (!correction) return previous?.slice(0, guideFeedbackLimit);
  // 优先保留本次纠错。旧说明只占用剩余空间，换行也算一个字符。
  const latest = correction.slice(0, guideFeedbackLimit);
  const earlier = previous?.slice(0, Math.max(0, guideFeedbackLimit - latest.length - 1));
  return earlier ? `${earlier}\n${latest}` : latest;
}

/** 任务累计请求数贯穿暂停和换页。每个新回合单独计时、计判断和重试。 */
export function createModelBudget(options: { choose: ChooseGuide; useNativeSearch?: boolean;
  used?: number; saveUsed?(used: number): Promise<void>; trace?: RecordTrace }) {
  let used = options.used ?? 0;

  function startRound() {
    let judgments = 0;
    let elapsed = 0;
    let retried = false;
    const lastRequest = () => judgments === maxJudgments || used + 1 >= guideRequestLimit;

    async function judge(input: Omit<GuideRequest, 'finishOnly' | 'reads'>, context: ModelTurnContext) {
      const { signal, userDriven, finishWithKnownEvidence, evidence, webResults, hints } = context;
      signal.throwIfAborted();
      judgments++;

      async function send(correction?: string) {
        signal.throwIfAborted();
        if (used >= guideRequestLimit) throw new Error('本次引导已用完调用额度。');
        const hint = !used && userDriven ? await context.arrivalHint : undefined;
        signal.throwIfAborted();
        // 只有新任务的第一条模型请求可以联网，自动重试用普通指引。
        const canSearch = options.useNativeSearch === true && used === 0 && userDriven;
        const finishOnly = finishWithKnownEvidence || lastRequest();
        used++;
        await options.saveUsed?.(used);
        signal.throwIfAborted();
        const request = { ...input, reads: [...evidence.reads], finishOnly, feedback: formatGuideFeedback(input.feedback, correction) };
        const webSearch = options.useNativeSearch || webResults.length ? { available: canSearch, results: webResults } : undefined;
        if (hint) context.markArrivalHintUsed?.(hint.id);
        const requestHints = hint ? [...(hints ?? []), hint.text] : hints;
        const result = requestHints?.length ? await options.choose(request, signal, webSearch, requestHints)
          : webSearch ? await options.choose(request, signal, webSearch) : await options.choose(request, signal);
        signal.throwIfAborted();
        return { result, finishOnly };
      }

      try {
        return await send();
      } catch (error) {
        signal.throwIfAborted();
        const fallback = error instanceof RejectedGuideDecision && error.fallback
          ? { result: error.fallback, finishOnly: false } : undefined;
        // 错误重试分层：
        // - 不可重试（直接抛出或采用 fallback）：联网检索失败、密钥/权限访问错误、单次请求超时，
        //   或已处于只用现有证据收尾阶段、本轮已用完唯一一次自动重试、任务总额度耗尽；
        // - 可重试一次：临时网络/格式波动直接原样重试；协议校验拒绝（RejectedGuideDecision）则把
        //   拒绝原因翻译成纠错提示，并在仍有额度时顺带执行本地只读补看再发纠错请求。
        if (error instanceof GuideSearchError || error instanceof GuideModelAccessError
          || error instanceof GuideResponseTimeout || finishWithKnownEvidence || retried || used >= guideRequestLimit) {
          if (fallback) return fallback;
          throw error;
        }
        retried = true;
        options.trace?.('retry', error instanceof RejectedGuideDecision ? 'rejected' : 'failed');
        if (!(error instanceof RejectedGuideDecision)) return await send();

        let correction = decisionCorrection(error.rejection);
        // 纠错补看是本地只读操作。最后一次请求留给现有证据。
        if (!fallback && !lastRequest()) {
          const queries = evidence.newQueries(recoveryQueries(error.rejection, input, evidence.nodes));
          if (queries.length) {
            const results = await evidence.read(queries);
            correction += results.some(result => result.status === 'ok' && result.nodes.length)
              ? ' 扩展已补看当前页面，请核对新出现的候选及其所属区域。'
              : ' 本地补看未找到候选。请用已有线索给出一步，或说明当前缺什么。';
          }
        }
        try {
          return await send(correction);
        } catch (retryError) {
          signal.throwIfAborted();
          if (fallback) return fallback;
          throw retryError;
        }
      }
    }

    return { judge,
      canJudge: () => judgments < maxJudgments && elapsed < roundTimeMs,
      remainingMs: () => roundTimeMs - elapsed,
      recordElapsed(ms: number) { elapsed += ms; },
    };
  }

  return { startRound,
    get used() { return used; },
    get exhausted() { return used >= guideRequestLimit; },
  };
}
