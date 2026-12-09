import catalog from '../../../api/experience-catalog.json';
import { checkDecision, createModelGuide, ModelRequestError, requestsWebSearch } from '../../../api/src/guide.js';
import type { DecisionRejection, ModelConfig } from '../../../api/src/guide.js';
import { destinationsForSite, experienceForSite } from '../../../api/src/experience-catalog.js';
import type { ExperienceCatalog, ExperienceHint, VerifiedDestination } from '../../../api/src/experience-catalog.js';
import { isGuideRequest } from '../../../api/src/guide-protocol.js';
import type { GuideRequest } from '../../../api/src/guide-protocol.js';
import { GuideInterrupted } from './diagnostics.js';
import type { RequestDiagnostic, RequestResult } from './diagnostics.js';

const requestTimeoutMs = 15_000;

export type WebSearchContext = { available: boolean; results: readonly VerifiedDestination[] };

export class RejectedGuideDecision extends Error {
  constructor(readonly rejection: DecisionRejection) {
    super(rejection.reason === 'unknown-reference' || rejection.reason === 'point-target-unverified'
      ? '这次指引的位置未能核对。可以调整页面后继续引导。'
      : '模型返回了无法识别的指引，可以重试。');
  }
}

export class GuideSearchError extends Error {}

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

export async function chooseGuide(input: GuideRequest, model: ModelConfig, signal: AbortSignal,
  useExperience = false, allowOpenPage = false, webSearch?: WebSearchContext, onDiagnostic?: (info: RequestDiagnostic) => void,
  localHints: readonly ExperienceHint[] = []) {
  const started = performance.now();
  let headersMs: number | undefined;
  function report(result: RequestResult) {
    const diagnostic = { ...result, elapsedMs: Math.round(performance.now() - started),
      ...(headersMs === undefined ? {} : { headersMs }) };
    if (result.outcome !== 'ok' && result.outcome !== 'web-sources') console.debug('[guide]', diagnostic);
    onDiagnostic?.(diagnostic);
  }
  if (!isGuideRequest(input)) {
    report({ outcome: 'input-rejected' });
    throw new Error('当前页面信息的格式无法用于引导，可以重新试一次。');
  }
  let value: unknown;
  const timeout = AbortSignal.timeout(requestTimeoutMs);
  const requestSignal = AbortSignal.any([signal, timeout]);
  const siteExperience = useExperience ? experienceForSite(catalog as ExperienceCatalog, input.page.site) : [];
  const maySearch = webSearch?.available === true && !input.finishOnly;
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
    // 页面脚本只提供观察。模型密钥和网络请求都留在扩展后台。
    const decide = createModelGuide(model, async (url, init) => {
      const response = await fetch(url, init);
      headersMs = Math.round(performance.now() - started);
      return response;
    }, maySearch ? sources => { webSources = sources; } : undefined);
    value = await decide(input, requestSignal, [...siteExperience, ...localHints], destinations, allowOpenPage);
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
      if (requestExpired) throw new Error('等待模型响应超时，可以重试。');
      requestSignal.throwIfAborted();
    }
    if (!(error instanceof ModelRequestError)) { report({ outcome: 'unexpected-error' }); throw error; }
    const failure = error.failure;
    report(failure);
    if (failure.outcome === 'search-not-configured') throw new GuideSearchError('当前接口的联网搜索尚未接入。');
    if (failure.outcome === 'search-failed') throw new GuideSearchError('模型服务的联网搜索失败了。');
    if (failure.outcome === 'model-connection') throw new Error('无法连接模型服务。请检查网络和模型 API 地址。');
    if (failure.outcome === 'model-http') {
      if (failure.upstreamStatus === 401 || failure.upstreamStatus === 403) {
        throw new Error('模型服务拒绝访问。请检查 API 密钥和网络权限。');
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
    return { kind: 'webSources', results: webSources } as const;
  }
  const decision = checkDecision(value, input, allowOpenPage ? destinations : [], allowOpenPage);
  if ('reason' in decision) {
    report({ outcome: 'decision-rejected', rejection: decision });
    throw new RejectedGuideDecision(decision);
  }
  report({ outcome: 'ok' });
  return decision;
}
