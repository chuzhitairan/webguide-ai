/**
 * 扩展后台调用大模型的统一入口，串联内置站点经验、密钥直连、托管网关、联网搜索与决策协议校验。
 *
 * 协作关系：`controller.ts`、`model-round.ts`、`session.ts` → 本模块 → `@webguide/model-client/guide`、`hosted-client.ts`、`search-sources.ts`、`@webguide/shared/decision`
 * 核心职责：
 * 1. 输入校验与目标汇聚（`userDestinations`）：校验请求结构，并合并去重用户原话中的公开 URL（网页地址）、联网搜索结果与站点经验目录入口。
 * 2. 双模式推理调度（`chooseGuide`）：支持托管模式（`chooseHosted`，22 秒超时）与密钥直连（`createModelGuide`，15 秒超时、统计首响应头耗时 `headersMs` 及原生联网）。
 * 3. 异常分类与诊断上报：区分取消、单次或回合超时、HTTP（超文本传输协议）401/403/429 及联网失败，抛出 `GuideResponseTimeout`/`GuideModelAccessError`/`GuideSearchError` 并输出诊断。
 * 4. 来源清洗与决策验真：联网结果经 `prepareSearchSources` 返回 `webSources`；普通决策经 `checkDecision` 校验，不合规则抛 `RejectedGuideDecision` 并在路线缺终点时附单步高亮兜底。
 * 约束边界：模型 API（应用程序接口）密钥与请求全部隔离于扩展后台；剔除含账号密码的 URL，已收响应头后超时单列 `GuideResponseTimeout` 避免静默自动重试导致重复计费。
 */
import catalog from '@webguide/shared/experience-catalog.json';
import { createModelGuide, ModelRequestError, requestsWebSearch } from '@webguide/model-client/guide';
import type { ModelConfig } from '@webguide/model-client/guide';
import { checkDecision } from '@webguide/shared/decision';
import type { DecisionRejection } from '@webguide/shared/decision';
import { destinationsForSite, experienceForSite } from '@webguide/shared/experience-catalog';
import type { ExperienceCatalog, ExperienceHint, VerifiedDestination } from '@webguide/shared/experience-catalog';
import { isGuideRequest } from '@webguide/shared/guide-protocol';
import type { Decision, GuideRequest } from '@webguide/shared/guide-protocol';
import { GuideInterrupted } from './diagnostics.js';
import type { RequestDiagnostic, RequestResult } from './diagnostics.js';
import { prepareSearchSources } from './search-sources.js';
import { chooseHosted, HostedAuthenticationError } from './hosted-client.js';
import type { HostedProgress } from '@webguide/shared/hosted';

const requestTimeoutMs = 15_000;

export type WebSearchContext = { available: boolean; results: readonly VerifiedDestination[] };
type GuideRequestOptions = {
  useExperience?: boolean;
  allowOpenPage?: boolean;
  webSearch?: WebSearchContext;
  onDiagnostic?: (info: RequestDiagnostic) => void;
  localHints?: readonly ExperienceHint[];
  onHostedProgress?: (stage: HostedProgress) => void;
  onHostedRequestId?: (id: string) => void;
};

export class RejectedGuideDecision extends Error {
  constructor(readonly rejection: DecisionRejection, readonly fallback?: Extract<Decision, { kind: 'highlight' }>) {
    super(rejection.reason === 'unknown-reference' || rejection.reason === 'point-target-unverified'
      ? '这次指引的位置未能核对。可以调整页面后继续引导。'
      : '模型返回了无法识别的指引，可以重试。');
  }
}

export class GuideSearchError extends Error {}
export class GuideModelAccessError extends Error {}
export class GuideResponseTimeout extends Error {}

function userDestinations(input: GuideRequest): VerifiedDestination[] {
  const destinations = new Map<string, string>();
  // 只从用户原话取明写的地址。保留正常的路径和查询参数。
  for (const [address] of [input.goal, input.userAnswer ?? ''].join(' ')
    .matchAll(/https?:\/\/[^\s<>"'“”‘’）】〉》。，、；！？]+/gi)) {
    // 英文括号可出现在 URL 内。只去掉包住整条 URL 的多余右括号。
    const opens = address.match(/\(/g)?.length ?? 0;
    const closes = address.match(/\)/g)?.length ?? 0;
    const trailing = address.match(/\)+$/)?.[0].length ?? 0;
    const trim = Math.min(trailing, Math.max(0, closes - opens));
    const url = URL.parse(address.slice(0, address.length - trim));
    if (url && !url.username && !url.password) destinations.set(url.href, url.hostname);
  }
  return [...destinations].map(([url, title], index) => ({ id: 'user-url-' + (index + 1), url, title }));
}

export async function chooseGuide(input: GuideRequest, model: ModelConfig | 'hosted', signal: AbortSignal,
  { useExperience = false, allowOpenPage = false, webSearch, onDiagnostic, localHints = [], onHostedProgress, onHostedRequestId }: GuideRequestOptions = {}) {
  const started = performance.now();
  let headersMs: number | undefined;
  function report(result: RequestResult, routeChoice?: RequestDiagnostic['routeChoice']) {
    const diagnostic = { ...result, elapsedMs: Math.round(performance.now() - started),
      ...(headersMs === undefined ? {} : { headersMs }), ...(routeChoice ? { routeChoice } : {}) };
    if (result.outcome !== 'ok' && result.outcome !== 'web-sources') console.debug('[guide]', diagnostic);
    onDiagnostic?.(diagnostic);
  }
  if (!isGuideRequest(input)) {
    report({ outcome: 'input-rejected' });
    throw new Error('当前页面信息的格式无法用于引导，可以重新试一次。');
  }
  let value: unknown;
  const timeout = AbortSignal.timeout(model === 'hosted' ? 22_000 : requestTimeoutMs);
  const requestSignal = AbortSignal.any([signal, timeout]);
  const siteExperience = useExperience ? experienceForSite(catalog as ExperienceCatalog, input.page.site) : [];
  const maySearch = model !== 'hosted' && webSearch?.available === true && !input.finishOnly;
  // 用户明确要求联网时，先提供搜索线索，等查过一次再提供目录里的捷径。
  const wantsWebSearch = requestsWebSearch(input.goal);
  const catalogDestinations = maySearch && wantsWebSearch ? [] : destinationsForSite(siteExperience, input.page.site);
  const results = webSearch?.results ?? [];
  const catalogByUrl = new Map(catalogDestinations.map(entry => [entry.url, entry]));
  // 同一地址以本次搜索结果为入口，同时沿用经验里需要用户核对的事项。
  const searched = results.map(result => {
    const confirmation = catalogByUrl.get(result.url)?.confirmation;
    return confirmation ? { ...result, confirmation } : result;
  });
  const foundUrls = new Set(searched.map(result => result.url));
  const destinations = allowOpenPage
    ? [...userDestinations(input), ...searched, ...catalogDestinations.filter(entry => !foundUrls.has(entry.url))]
    : searched;
  let webSources: VerifiedDestination[] | undefined;
  try {
    if (model === 'hosted') {
      value = await chooseHosted(input, requestSignal, { useExperience, allowOpenPage, onProgress: onHostedProgress, onRequestId: onHostedRequestId });
    } else {
      // 页面脚本只提供观察。模型密钥和网络请求都留在扩展后台。
      const decide = createModelGuide(model, async (url, init) => {
        const response = await fetch(url, init);
        headersMs = Math.round(performance.now() - started);
        return response;
      }, maySearch ? sources => { webSources = sources; } : undefined);
      value = await decide(input, requestSignal, [...siteExperience, ...localHints], destinations, allowOpenPage);
    }
    requestSignal.throwIfAborted();
  } catch (error) {
    if (requestSignal.aborted) {
      // 先触发的信号才是这次请求的取消原因。
      const requestExpired = timeout.aborted && requestSignal.reason === timeout.reason;
      const reason: unknown = requestSignal.reason;
      if (requestExpired) report({ outcome: 'request-deadline' });
      else if (reason instanceof DOMException && reason.name === 'TimeoutError') report({ outcome: 'round-deadline' });
      else report(reason instanceof GuideInterrupted ? { outcome: 'guide-interrupted', trigger: reason.trigger }
        : { outcome: 'guide-interrupted' });
      if (requestExpired) {
        const message = '等待模型响应超时，可以重试。';
        // 已收到响应头时，这次连接已经建立。由用户决定何时再等一轮。
        throw headersMs === undefined ? new Error(message) : new GuideResponseTimeout(message);
      }
      requestSignal.throwIfAborted();
    }
    if (error instanceof HostedAuthenticationError) throw new GuideModelAccessError(error.message);
    if (!(error instanceof ModelRequestError)) { report({ outcome: 'unexpected-error' }); throw error; }
    const failure = error.failure;
    report(failure);
    if (failure.outcome === 'search-not-configured') throw new GuideSearchError('当前接口的联网搜索尚未接入。');
    if (failure.outcome === 'search-failed') throw new GuideSearchError('模型服务的联网搜索失败了。');
    if (failure.outcome === 'model-connection') throw new Error('无法连接模型服务。请检查网络和模型 API 地址。');
    if (failure.outcome === 'model-http') {
      if (failure.upstreamStatus === 401 || failure.upstreamStatus === 403) {
        throw new GuideModelAccessError('模型服务拒绝访问。请检查 API 密钥和接口权限。');
      }
      if (failure.upstreamStatus === 429) throw new Error('模型服务请求过多或额度不足，可以稍后重试。');
      if (failure.upstreamStatus === 504) throw new Error('等待模型响应超时，可以重试。');
      if (maySearch && [400, 404, 422].includes(failure.upstreamStatus)) {
        throw new GuideSearchError(`模型服务拒绝了这次联网请求（HTTP ${failure.upstreamStatus}）。`);
      }
    }
    if (maySearch && wantsWebSearch && ['model-empty', 'model-json'].includes(failure.outcome)) {
      throw new GuideSearchError('本次未取得联网结果。');
    }
    throw new Error('暂时没有取得模型指引，可以重试。');
  }
  if (maySearch && wantsWebSearch && !webSources?.length) {
    report({ outcome: 'search-no-sources' });
    throw new GuideSearchError('本次未取得联网结果。');
  }
  if (webSources) {
    report({ outcome: 'web-sources' });
    return { kind: 'webSources', results: await prepareSearchSources(webSources, input.goal, signal) } as const;
  }
  const decision = checkDecision(value, input, allowOpenPage ? destinations : [], allowOpenPage);
  const offered = input.reads.flatMap(read => read.interaction ? [read.interaction.id] : []);
  const suggested = value && typeof value === 'object' && 'routeId' in value ? value.routeId : undefined;
  const routeChoice = offered.length ? { offered,
    ...(typeof suggested === 'number' && Number.isSafeInteger(suggested) ? { proposed: suggested } : {}),
    ...(!('reason' in decision) && decision.kind === 'highlight' && decision.routeId !== undefined ? { accepted: decision.routeId } : {}),
  } : undefined;
  if ('reason' in decision) {
    report({ outcome: 'decision-rejected', rejection: decision }, routeChoice);
    // 路线缺终点时仍可保留经校验的单步。只有纠正失败才会用到它。
    const fallback = decision.reason === 'missing-requirements' && suggested !== undefined
      ? checkDecision(value, { ...input, finishOnly: true }, allowOpenPage ? destinations : [], allowOpenPage) : undefined;
    throw new RejectedGuideDecision(decision, fallback && 'kind' in fallback && fallback.kind === 'highlight' ? fallback : undefined);
  }
  report({ outcome: 'ok' }, routeChoice);
  return decision;
}
