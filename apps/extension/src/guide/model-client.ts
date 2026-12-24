/**
 * 【它是干什么的】
 * 扩展后台调用大模型的统一总入口。它负责把内置站点经验、用户自带密钥直连、云端托管网关、联网搜索和协议校验
 * 串成一条标准调用链，并把五花八门的网络/模型故障翻译成会话状态机能看懂的异常类型。
 *
 * 【上下游关系】
 * - 上游：`controller.ts` 调用 `chooseGuide` 注入给引导会话；`model-round.ts` 与 `session.ts` 捕获本模块导出的各类错误做重试或暂停提示。
 * - 下游：直连走 `@webguide/model-client/guide`（模型协议适配）；托管走 `hosted-client.ts`；联网来源交 `search-sources.ts` 清洗；
 *   结果经 `@webguide/shared/decision` 的 `checkDecision` 核验，并结合内置 `experience-catalog.json` 站点目录。
 *
 * 【文件内部主要干哪几件事】
 * 1. 输入校验与目标地址汇聚（`userDestinations`）：检查请求结构合法后，把用户原话明写的公开 URL（网页地址）、
 *    本轮联网搜索结果与静态站点经验目录里的推荐入口合并去重，供允许开页时使用。
 * 2. 双模式发起模型请求：支持「托管模式」（走 `chooseHosted`，22 秒超时）和「自带密钥直连」（走 `createModelGuide`，
 *    15 秒超时，记录首响应头耗时 `headersMs`，按需开启原生联网搜索）。
 * 3. 错误精细分类与诊断上报：区分手动取消、单次请求超时、回合超时、鉴权拒访（HTTP 401/403）、限流（HTTP 429）与联网报错，
 *    分别抛出 `GuideResponseTimeout`、`GuideModelAccessError`、`GuideSearchError` 等类型并触发 `onDiagnostic`。
 * 4. 联网结果整理与决策验真：有联网结果时调用 `prepareSearchSources` 返回 `webSources`；否则用 `checkDecision` 校验决策与路线号
 *    （`routeId`），不合规则抛出 `RejectedGuideDecision`（若仅缺终点且带路线号，会附带一条核验过的单步高亮兜底 `fallback`）。
 *
 * 【关键防坑与边界】
 * - 密钥隔离与网址过滤：模型 API（接口）密钥和网络请求全部留在扩展后台，网页脚本碰不到；提取用户原话网址时过滤带账号密码的链接。
 * - 防模型幻觉与超时防误重试：所有决策必须过 `checkDecision` 严格校验；已收到服务器响应头再超时的情况会单独抛出
 *   `GuideResponseTimeout`，避免后台静默自动重发导致重复扣费。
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
