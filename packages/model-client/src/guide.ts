/**
 * 导航模型调用入口：同时服务于扩展直连（自带 Key）和托管网关（apps/api）两种模式。
 * 负责把页面证据和补看结果整理成模型易读的上下文、按需拼装系统提示词、调用传输层并分层报告错误。
 * 取消控制、重试预算与决策语义校验由调用方（扩展 session 或网关）负责。
 */
import type { ExperienceHint, VerifiedDestination } from '@webguide/shared/experience-catalog';
import { pointRoles } from '@webguide/shared/guide-protocol';
import type { Evidence, GuideRequest, ReadResult } from '@webguide/shared/guide-protocol';
import {
  clarificationInstruction,
  clickReviewInstruction,
  completionInstructions,
  entranceInstruction,
  explicitSearchInstruction,
  instruction,
  interactionInstruction,
  legacyCompletion,
  nativeSearchInstruction,
  openPageInstruction,
} from './guide-prompts.js';
import { selectModelTransport } from './model-transport.js';
import type { GuideMessage, ModelConfig, SearchSource } from './model-transport.js';

export { configureModel } from './model-transport.js';
export type { ModelConfig } from './model-transport.js';

// 两端共用同一套请求、搜索来源和回复格式。调用方负责取消、重试和后续核验。
export type ModelGuide = (input: GuideRequest, signal: AbortSignal, experience?: readonly ExperienceHint[],
  destinations?: readonly VerifiedDestination[], allowPageLinks?: boolean) => Promise<unknown>;

export type ModelFailure =
  | { outcome: 'model-http'; upstreamStatus: number }
  | { outcome: 'model-connection' | 'model-body' | 'model-empty' | 'model-truncated' | 'model-json'
    | 'search-not-configured' | 'search-failed' };

export class ModelRequestError extends Error {
  constructor(readonly failure: ModelFailure) {
    super(failure.outcome);
  }
}

export function requestsWebSearch(goal: string): boolean {
  return /联网|上网查|网上查|网络搜索|网络检索|search (?:the web|online)|look (?:it )?up online/i.test(goal);
}

interface PromptContext {
  goal: string;
  hasRequirements: boolean;
  allowPageLinks: boolean;
  hasWebSources: boolean;
  hasEntrance: boolean;
  hasInteractionOptions: boolean;
  hasClickLabelMatches: boolean;
}

/**
 * 按当前轮次的特征按需拼装系统提示词：
 * 明确要求联网时只下发检索指令，先专心拿到来源；普通导航轮次再按需追加
 * 终点条件规范、开页规则、入口归属、多步路线和刚点击核对等片段，减少无关提示干扰。
 */
function buildSystemPrompt(context: PromptContext): string {
  if (context.hasWebSources && requestsWebSearch(context.goal)) return explicitSearchInstruction;
  const sections = [
    instruction,
    context.hasRequirements ? completionInstructions : legacyCompletion,
  ];
  if (context.allowPageLinks) sections.push(openPageInstruction);
  if (context.hasWebSources) sections.push(nativeSearchInstruction);
  if (context.hasEntrance) sections.push(entranceInstruction);
  if (context.hasInteractionOptions) sections.push(interactionInstruction);
  if (context.hasClickLabelMatches) sections.push(clickReviewInstruction);
  sections.push(clarificationInstruction);
  return sections.join('\n');
}

function parseJsonDecision(content: unknown, truncated: boolean | undefined): unknown {
  if (typeof content !== 'string' || !content.trim()) {
    throw new ModelRequestError({ outcome: truncated ? 'model-truncated' : 'model-empty' });
  }
  try {
    const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(content.trim());
    return JSON.parse(fenced?.[1] ?? content) as unknown;
  } catch {
    throw new ModelRequestError({ outcome: truncated ? 'model-truncated' : 'model-json' });
  }
}

function comparableLabel(label: string): string {
  return label.normalize('NFKC').replace(/\[(?:邮箱|地址)\]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();
}

function findClickLabelMatches(click: GuideRequest['recentClick'], page: GuideRequest['page'],
  reads: GuideRequest['reads']): number[] | undefined {
  if (!click) return;
  const name = comparableLabel(click.label);
  if (name.length < 2) return;

  // 当前轮中的同名文字只是候选线索，列表和帮助文案可能提到同一个名字。
  const nodes = new Map<number, Evidence>();
  for (const node of page.nodes) nodes.set(node.id, node);
  for (const read of reads) for (const node of read.nodes) nodes.set(node.id, node);
  const matches: number[] = [];
  for (const node of nodes.values()) {
    if (!node.viewport || !node.available) continue;
    const mayShowCurrent = node.selected || node.checked
      || ['text', 'heading', 'status', 'button', 'combobox'].includes(node.role);
    if (!mayShowCurrent || !(' ' + comparableLabel(node.label) + ' ').includes(' ' + name + ' ')) continue;
    matches.push(node.id);
    if (matches.length === 4) break;
  }
  return matches.length ? matches : undefined;
}

/**
 * 在发给模型前预先整理补看结果：
 * - 给 `search` 补上 `scope: 'current-page'`，提醒模型它只覆盖当前已渲染文档；
 * - 对 `inspect(scope)` 预先把每个同名候选控件沿 `region` 向上串联最多 4 层区域路径、
 *   区域标题和所属 `object`，避免模型跨节点自行拼接父子关系导致选错 `targetId`/`scopeId`。
 */
function modelReads(page: GuideRequest['page'], reads: ReadResult[]) {
  const known = new Map([...page.nodes, ...reads.flatMap(read => read.nodes)].map(node => [node.id, node]));
  return reads.map(read => {
    if (read.query.type === 'search') return { ...read, scope: 'current-page' };
    if (read.query.type !== 'inspect' || read.query.property !== 'scope' || read.status !== 'ok') return read;
    const first = read.nodes[0];
    const candidates = read.nodes.filter(node => pointRoles.has(node.role) && node.label.toLowerCase() === first?.label.toLowerCase());
    return { ...read, candidates: candidates.map(node => {
      const path: { id: number; label: string; headings: string[] }[] = [];
      for (let scopeId = node.region; scopeId !== undefined && path.length < 4;) {
        const scope = known.get(scopeId);
        if (!scope) break;
        const headings = [...known.values()].filter(item => item.role === 'heading' && item.region === scope.id)
          .map(item => item.label).slice(0, 3);
        path.push({ id: scope.id, label: scope.label, headings });
        scopeId = scope.region;
      }
      const object = node.object === undefined ? undefined : known.get(node.object);
      return { targetId: node.id, name: node.label, viewport: node.viewport, path,
        ...(node.panel ? { panel: node.panel } : {}),
        ...(object ? { object: { id: object.id, label: object.label } } : {}) };
    }) };
  });
}

function normalizeSearchSources(sources: SearchSource[]): VerifiedDestination[] {
  const found = new Map<string, VerifiedDestination>();
  for (const source of sources) {
    const url = typeof source.url === 'string' ? URL.parse(source.url) : null;
    if (url?.protocol !== 'https:' || url.username || url.password || found.has(url.href)) continue;
    const title = typeof source.title === 'string' ? source.title.trim().slice(0, 160) : '';
    const snippet = typeof source.snippet === 'string' ? source.snippet.replace(/\s+/g, ' ').trim().slice(0, 240) : '';
    found.set(url.href, { id: 'web-search-' + (found.size + 1), url: url.href, title: title || url.hostname,
      ...(snippet ? { snippet } : {}) });
    if (found.size === 6) break;
  }
  return [...found.values()];
}

export function createModelGuide(config: ModelConfig, request: typeof fetch = fetch,
  onWebSources?: (sources: VerifiedDestination[]) => void, onUsage?: (usage: unknown) => void): ModelGuide {
  const { transport, search: supportsSearch } = selectModelTransport(config.url);
  return async ({ goal, userAnswer, finishOnly, page, reads, previous, recentAction, recentClick, feedback, requirements,
    reviewRequirements, verifiedRequirements }, signal,
    experience = [], destinations = [], allowPageLinks = false) => {
    if (onWebSources && !supportsSearch) throw new ModelRequestError({ outcome: 'search-not-configured' });
    const reviewClick = requirements && (!requirements.length
      || requirements.some(item => item.source === 'arrival' || item.source === 'page' || item.source === 'disclosure'));
    const clickLabelMatches = reviewClick ? findClickLabelMatches(recentClick, page, reads) : undefined;
    // 把路线编号和这个页面已经定位的下一步配成一组，放在用户目标旁边。
    const interactionOptions = reads.flatMap(({ query, interaction }) => interaction && query.type === 'inspect' ? [{
      routeId: interaction.id, targetId: query.id,
      pendingSteps: interaction.steps.slice(interaction.next).map(step => ({
        control: step.control.label, field: step.field, after: step.after,
      })),
    }] : []);
    const system = buildSystemPrompt({
      goal,
      hasRequirements: Boolean(requirements),
      allowPageLinks,
      hasWebSources: Boolean(onWebSources),
      hasEntrance: reads.some(read => read.entrance),
      hasInteractionOptions: interactionOptions.length > 0,
      hasClickLabelMatches: Boolean(clickLabelMatches),
    });
    const scopedReads = modelReads(page, reads);
    const messages: GuideMessage[] = [
      { role: 'system', content: system },
      { role: 'user', content: JSON.stringify({ goal, userAnswer, finishOnly, requirements, reviewRequirements, verifiedRequirements,
        ...(interactionOptions.length ? { interactionOptions } : {}) }) },
      { role: 'user', content: JSON.stringify({ page, reads: scopedReads, previous, recentAction, recentClick, feedback,
        ...(destinations.length ? { destinations: destinations.map(({ id, title, url, snippet }) => ({ id, title, url, snippet })) } : {}),
        experience: experience.map(({ goal, when, advice, check }) => ({ goal, when, advice, check })), clickLabelMatches }) },
    ];
    const { headers, body } = transport.prepare(config, messages, Boolean(onWebSources));
    // 错误分三层上报，便于日志和重试策略区分故障位置：
    // 1. 网络与 HTTP 状态层（model-connection / model-http）；
    // 2. 上游响应体与模型文本抽取层（model-body / model-empty / model-truncated / search-failed）；
    // 3. 导航决策 JSON 解析层（model-json / model-truncated）。
    let response: Response;
    try {
      response = await request(config.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        signal,
        redirect: 'error',
        credentials: 'omit',
        body: JSON.stringify(body),
      });
    } catch {
      signal.throwIfAborted();
      throw new ModelRequestError({ outcome: 'model-connection' });
    }
    if (!response.ok) throw new ModelRequestError({ outcome: 'model-http', upstreamStatus: response.status });

    let result: unknown;
    try {
      result = await response.json();
    } catch {
      signal.throwIfAborted();
      throw new ModelRequestError({ outcome: 'model-body' });
    }
    if (result && typeof result === 'object') {
      onUsage?.('usage' in result ? result.usage : 'usageMetadata' in result ? result.usageMetadata : undefined);
    }
    const { content, truncated, sources: reportedSources, searchError } = transport.read(result, Boolean(onWebSources));
    if (onWebSources) {
      const sources = normalizeSearchSources(reportedSources ?? []);
      if (!sources.length && searchError) throw new ModelRequestError({ outcome: 'search-failed' });
      if (sources.length || reportedSources !== undefined) {
        onWebSources(sources);
        return;
      }
    }
    return parseJsonDecision(content, truncated);
  };
}
