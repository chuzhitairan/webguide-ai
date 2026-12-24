/**
 * 【它是干什么的】
 * 单次网页引导任务的纯核心状态机（按当前状态决定下一步怎么流转的逻辑中枢）。它不直接调用浏览器标签页
 * 接口，而是通过抽象的 `GuidePage` 通道指挥页面读取元素、核验状态和画高亮框，串起一次引导从开始到完成的全流程。
 *
 * 【上下游关系】
 * - 上游：`controller.ts` 创建会话并注入模型与经验配置；`browser-link.ts` 把标签页换页、点击、路由变化转给本模块。
 * - 下游：调用 `session-recall.ts`（经验召回）、`model-round.ts`（模型预算与重试）、`round-evidence.ts`（证据去重）、
 *   `completion.ts`（完成规划）以及 `GuidePage` 提供的网页 DOM（网页元素结构树）读取、高亮和现场核验能力。
 *
 * 【文件内部主要干哪几件事】
 * 1. 状态与两级证明管理（`saveProgress` / `cancel` / `halt`）：维护条件完成进度、暂停/卡点标志，以及两套证明缓存——
 *    `proofs` 只对当前这一次页面观察有效，`retainedProofs` 跨同文档操作保留并可在下轮免费复验。
 * 2. 现场核验与收尾交付（`settleCompletion`）：条件凑齐后由 `completion.ts` 规划展示顺序，让网页实测真值，
 *    通过后再沉淀字号、入口、查词与跨页路线经验，或分步标出多个入口、弹出用户确认卡片。
 * 3. 核心刷新主循环（`refresh`）：依次完成「采集快照 → 具名定义直达 → 复验保留证明 → 经验优先召回 → 模型多轮推理
 *    与局部补看（`reread`/`readArrivalContent`）→ 开页/部分证明追问/高亮与入口复核（`reviewingPoint`）」。
 * 4. 外部生命周期控制：暴露 `attach`（接入新文档并预查到达线索）、`invalidate`（点击或路由变化后失效旧指引）、
 *    `detach`、`pause`/`resume`、`reply`（接收用户回答重算条件）与 `confirm`（确认外部结果并推进收尾）。
 *
 * 【关键防坑与边界】
 * - 并发与过期保护：借助 `AbortController`（异步取消控制器）、递增版本号 `revision` 和 `current()` 守卫，
 *   配合 `softPending` 软更新排队，确保换页、暂停或新一轮操作后，滞后的模型回包绝不会污染新页面。
 * - 额度与安全边界：换页立即清空旧证明防元素编号错位；采用两段额度检查（额度用完仍先放行免费本地复验以完成最后收尾）；
 *   非用户主动触发的后台刷新（`soft`）禁止擅自开新页或滚动用户当前视口（浏览器当前看到的画面区域）。
 */
import { acceptsRequirements, canReviewRequirements, guideReadLimit, pointRoles, requestsEditorArrival } from '@webguide/shared/guide-protocol';
import type { GuideRequest, LookupSuggestion, Observation, PageDestination, ReadQuery, ReadResult, RecentClick, Requirement } from '@webguide/shared/guide-protocol';
import type { VerifiedDestination } from '@webguide/shared/experience-catalog';
import type { SharedInteraction, SharedNavigation } from '@webguide/shared/shared-lookup';
import { GuideModelAccessError, GuideResponseTimeout, GuideSearchError, RejectedGuideDecision } from './model-client.js';
import { createModelBudget } from './model-round.js';
import type { ChooseGuide } from './model-round.js';
import { createRoundEvidence, queryKey } from './round-evidence.js';
import { GuideInterrupted } from './diagnostics.js';
import type { Interruption } from './diagnostics.js';
import { inferLookupTerm, isDirectHeadingSizeGoal, mentionsSubject } from './experience-map.js';
import type { ScopedEntrance, ScopedLookup } from './experience-map.js';
import type { HeadingSizeExperience, HeadingSizeSample, RecalledHeadingSize, SizeDirection } from './learned-experience.js';
import type { EntranceRecall, ExperienceRecall, InteractionFinish, InteractionRecall, NavigationRecall,
  PageDecision, PageProof, PageVerification, PageVerificationRequest } from './page-messages.js';
import type { InteractionExperience, NavigationClick, NavigationRecallStep } from './interaction-experience.js';
import { createSessionRecall } from './session-recall.js';
import type { RecordTrace } from './trace-recorder.js';
import type { GuideDocument } from './navigation-trace.js';
import type { RecalledArrivalHint } from './arrival-experience.js';
import { canRetainProof, conflictingPointTargets, pendingPageRequirements, planCompletion, pointScopeIds, remapArrivalConfirmation,
  requestedDefinition, resolveSubmittedProof, sameRequirement } from './completion.js';
import type { ArrivalConfirmation } from './completion.js';

export type GuideStatus = {
  kind: 'reading' | 'guiding' | 'asking' | 'waiting' | 'paused' | 'complete';
  text: string;
  searchProblem?: boolean;
  modelAccessProblem?: boolean;
} | { kind: 'confirm'; text: string; index: number; result: string; source: 'user' | 'point' };

export type GuideProgress = { requirements: Requirement[]; confirmed: number[]; pointed?: number[]; answer?: string;
  recentAction?: string; recentClick?: RecentClick; arrivalConfirmation?: ArrivalConfirmation;
  webSources?: VerifiedDestination[] };

export interface GuidePage {
  snapshot(newRound: boolean, goal?: string, retained?: number[], allowBaseline?: false, learnInteractions?: true): Promise<Observation>;
  read(queries: ReadQuery[]): Promise<ReadResult[]>;
  recall?(entries: RecalledHeadingSize[], show?: true): Promise<ExperienceRecall>;
  recallEntrances?(entries: ScopedEntrance[], lookups?: ScopedLookup[], allowRepeat?: true): Promise<EntranceRecall>;
  recallInteraction?(entries?: InteractionExperience[], shared?: SharedInteraction[], finish?: InteractionFinish): Promise<InteractionRecall>;
  recallNavigation?(step: NavigationRecallStep): Promise<NavigationRecall>;
  apply(decision: PageDecision): Promise<boolean>;
  verify(request: PageVerificationRequest): Promise<PageVerification>;
  finishDefinition?(anchor: string): Promise<string | false>;
  trackScroll(id?: number): void;
  clear(invalidate?: boolean): void;
  open?(destination: PageDestination, signal: AbortSignal): Promise<boolean>;
}

type SharedExperienceOutcome = 'matched' | 'mismatch';

export interface SessionOptions {
  trace?: RecordTrace;
  choose: ChooseGuide;
  useNativeSearch?: boolean;
  resumed?: boolean;
  report(status: GuideStatus): void;
  used?: number;
  saveUsed?(used: number): Promise<void>;
  progress?: GuideProgress;
  saveProgress?(progress: GuideProgress): void;
  verifiedArrival?(click: NavigationClick): void;
  arrivalExperience?: {
    recall(address: string): Promise<RecalledArrivalHint | undefined>;
    markUsed(id: string): void;
  };
  markExperienceUsed?(id: string): void;
  reportExperienceOutcome?(id: string, outcome: SharedExperienceOutcome): void;
  entranceExperience?: {
    recallLocal?(site: string): Promise<ScopedEntrance[]>;
    recall(site: string): Promise<ScopedEntrance[]>;
    save(entry: ScopedEntrance): Promise<void>;
    recallLookups?(site: string, goal: string): Promise<ScopedLookup[]>;
    saveLookup?(entry: ScopedLookup): Promise<void>;
  };
  interactionExperience?: {
    recall(site: string): Promise<InteractionExperience[]>;
    recallShared?(site: string): Promise<SharedInteraction[]>;
    recallSharedNavigation?(site: string): Promise<SharedNavigation[]>;
    save(entry: InteractionExperience): Promise<void>;
  };
  headingExperience?: {
    direction: SizeDirection;
    mode: 'adaptive' | 'map' | 'text' | 'fast';
    recall(site: string, direction: SizeDirection): Promise<RecalledHeadingSize[]>;
    save(entry: HeadingSizeExperience, source?: HeadingSizeSample): Promise<void>;
  };
}

const noEvidence = '本轮已结束。当前页面还没有足够的线索确定下一步。可以补充想找的具体入口，或切到相关页面后再试。';

export function createGuideSession(goal: string, options: SessionOptions) {
  let page: GuidePage | undefined;
  let inFlight: AbortController | undefined;
  const budget = createModelBudget(options);
  let round = budget.startRound();
  let shown: NonNullable<GuideRequest['previous']> | undefined;
  const directHeadingGoal = isDirectHeadingSizeGoal(goal);
  const definition = requestedDefinition(goal);
  let recentAction = options.progress?.recentAction;
  let recentClick = options.progress?.recentClick;
  // 会话核心控制标志：
  // - `softPending`：本轮模型判断进行中又收到软变化（DOM 微调），排一次队等本轮结束再补刷；
  // - `pausedAfterError`：遇到非致命错误后静默暂停，等用户操作或手动继续才重开判断；
  // - `halted`：进入 ask（等待回答）或 paused（卡点/访问错误），普通页面变化不再自动唤醒模型；
  // - `pending` / `confirming`：等待用户在侧栏确认外部结果或依次查看多个已完成入口。
  let softPending = false;
  let pausedAfterError = false;
  let pausedByUser = false;
  let halted: { status: GuideStatus; waitForRetry: boolean } | undefined;
  let completed = false;
  let webResults = options.progress?.webSources ?? [];
  let answer = options.progress?.answer;
  let requirements = options.progress?.requirements ?? [];
  const confirmed = new Set(options.progress?.confirmed);
  const pointed = new Set(options.progress?.pointed);
  // 两级证明缓存：
  // - `proofs`：仅对应当前这一次观察代次的待收尾证明，任何取消或换页都会清空；
  // - `retainedProofs`：跨用户操作保留的同文档到达/状态证明，下轮刷新先按原节点编号免费复验，失配即删。
  const proofs = new Map<number, PageProof>();
  const retainedProofs = new Map<number, PageProof>();
  const interactionExperience = options.interactionExperience;
  const experienceRecall = createSessionRecall(goal, options, () => { void refresh('soft'); });
  const navigationTrace = experienceRecall.navigation;
  let hintAddress: string | undefined;
  let arrivalHint: Promise<RecalledArrivalHint | undefined> | undefined;
  let attached = false;
  let useBaseline = !options.resumed;
  let arrivalConfirmation = options.progress?.arrivalConfirmation;
  let pending: { index: number; source: 'point' | 'user' } | undefined;
  let confirming = false;
  let revision = 0;

  function saveProgress() {
    options.saveProgress?.({ requirements, confirmed: [...confirmed], pointed: [...pointed], answer,
      ...(webResults.length ? { webSources: webResults } : {}),
      ...(recentClick === undefined ? {} : { recentClick }),
      ...(recentAction === undefined ? {} : { recentAction }), arrivalConfirmation });
  }

  function rememberAction(instruction?: string) {
    if (instruction === recentAction) return;
    recentAction = instruction;
    saveProgress();
  }

  function markPointed(targetId: number) {
    // 成功画过高亮就是一次已交付的指路。换页后不需要从旧页面重新证明它。
    for (const [index, proof] of proofs) {
      if (proof.source === 'point' && proof.targetId === targetId) {
        pointed.add(index);
        proofs.delete(index);
      }
    }
    saveProgress();
  }

  function cancel(trigger: Interruption) {
    revision++;
    inFlight?.abort(new GuideInterrupted(trigger));
    inFlight = undefined;
    softPending = false;
    pending = undefined;
    confirming = false;
    proofs.clear();
  }

  function halt(kind: 'asking' | 'paused', text: string, problem?: 'access' | 'timeout') {
    page?.clear(true);
    shown = undefined;
    const status: GuideStatus = { kind, text, ...(problem === 'access' ? { modelAccessProblem: true } : {}) };
    halted = { status, waitForRetry: Boolean(problem) };
    options.report(status);
  }

  function acceptNavigation(trigger: Interruption) {
    // 结束本轮后，普通点击和页面更新不重启模型。真正到达下一页时可以继续核对。
    if (trigger === 'navigation' && halted?.status.kind === 'paused' && !halted.waitForRetry) halted = undefined;
  }

  // 先让网页复核，再决定展示完成提示、逐个标出入口，还是请用户确认。
  async function settleCompletion(view: GuidePage, current: () => boolean, reveal = false,
    lookup?: LookupSuggestion, sharedMatch?: string) {
    if (!requirements.length || pendingPageRequirements(requirements, pointed).some(index => !proofs.has(index))) return false;
    const plan = planCompletion(requirements, proofs, confirmed, arrivalConfirmation);
    const canLearn = plan.kind === 'complete' && !answer;
    const only = requirements.length === 1 ? requirements[0] : undefined;
    const headingExperience = canLearn && only?.source === 'page' ? options.headingExperience : undefined;
    const learnEntrance = canLearn && only?.source === 'point' && plan.entrance && options.entranceExperience;
    const arrived = navigationTrace.lastArrival();
    const learnInteraction = canLearn && interactionExperience && requirements.every(item =>
      item.source === 'page' || item.source === 'disclosure' || (arrived && item.source === 'arrival'));
    const verifyStarted = performance.now();
    const verification = await view.verify({ proofs: [...proofs.values()],
      ...(reveal && plan.entrance ? { reveal: true } : {}),
      ...(plan.kind === 'complete' ? { finish: { text: plan.text,
        ...(headingExperience ? { learnHeadingSize: headingExperience.direction } : {}),
        ...(learnEntrance ? { learnEntrance: true, ...(lookup ? { learnLookup: lookup } : {}) } : {}),
        ...(learnInteraction ? { learnInteraction: arrived && proofs.size === requirements.length && !arrivalConfirmation ? 'completion' : true } : {}),
      } } : {}),
    });
    options.trace?.('verify', current() ? verification ? 'ok' : 'rejected' : 'cancelled',
      { durationMs: performance.now() - verifyStarted, count: proofs.size });
    if (!verification || !current()) return false;
    if (plan.kind === 'complete') {
      completed = true;
      if (typeof verification === 'object') {
        if (verification.experience) {
          void headingExperience?.save(verification.experience, directHeadingGoal ? verification.source : undefined).catch(() => {});
        }
        if (verification.entrance) void options.entranceExperience?.save(verification.entrance).catch(() => {});
        if (verification.lookup) void options.entranceExperience?.saveLookup?.(verification.lookup).catch(() => {});
        if (verification.interaction) {
          void interactionExperience?.save(verification.interaction).catch(() => {});
          void navigationTrace.learned(verification.interaction, goal).then(route => {
            if (route) return interactionExperience?.save(route);
          }).catch(() => {});
        }
      }
      if (sharedMatch) options.reportExperienceOutcome?.(sharedMatch, 'matched');
      experienceRecall.reportCompletion(typeof verification === 'object' && verification.replayCompleted === true);
      options.report({ kind: 'complete', text: plan.text });
      return true;
    }
    if (plan.entrance) {
      const { index, proof } = plan.entrance;
      const scopeIds = pointScopeIds(proof);
      if (!await view.apply({ kind: 'highlight', targetId: proof.targetId, instruction: requirements[index].result,
        ...(scopeIds.length ? { scopeIds } : {}), ...(reveal ? { reveal: true } : {}) }) || !current()) {
        return false;
      }
      markPointed(proof.targetId);
      if (plan.kind === 'next-entrance') {
        pending = { index, source: 'point' };
        options.report({ kind: 'confirm', ...pending, result: requirements[index].result, text: '已标出一个入口。' });
        return true;
      }
    } else view.clear();
    if (plan.kind !== 'user-confirmation') return false;
    shown = undefined;
    pending = { index: plan.index, source: 'user' };
    options.report({ kind: 'confirm', ...pending, result: plan.result, text: plan.text });
    return true;
  }

  async function refresh(reason: 'user' | 'soft' | 'lost') {
    if (!page || completed || pausedByUser || halted || ((pending || confirming) && reason === 'soft')) return;
    // 当前路线有可用高亮时，网页会单独通知控件失效。背景变化无需再问模型，也不覆盖点击前的证据。
    if (reason === 'soft' && experienceRecall.active && shown?.target) return;
    if (reason === 'soft' && inFlight) {
      softPending = true;
      return;
    }
    if (reason === 'user') {
      cancel('new-round');
      round = budget.startRound();
      pausedAfterError = false;
    }
    if (reason === 'lost') {
      cancel('target-lost');
      shown = undefined;
    }
    if (inFlight || pausedAfterError) return;
    // 第一次额度检查：若还有已保留的同文档证明（retainedProofs），即使模型额度用尽也先放行做免费本地复验，
    // 让用户刚完成最后一步时仍能直接收尾。
    if (budget.exhausted && !retainedProofs.size) {
      halt('paused', '本次引导已用完调用额度。可以继续尝试。');
      return;
    }
    if (!round.canJudge()) {
      if (!shown) halt('paused', noEvidence);
      return;
    }
    const targetPage = page;
    const runningRound = round;
    const started = Date.now();
    const controller = new AbortController();
    inFlight = controller;
    const deadline = AbortSignal.timeout(runningRound.remainingMs());
    const signal = AbortSignal.any([controller.signal, deadline]);
    const current = () => page === targetPage && inFlight === controller && !signal.aborted;
    let finishWithKnownEvidence = false;
    let reviewingPoint = false;
    let unverifiedTarget: string | undefined;
    const pauseMessage = () => unverifiedTarget
      ? `找到了候选入口「${unverifiedTarget}」，但未能核对它的位置。可以调整页面后继续。`
      : noEvidence;
    const wasWaitingForPage = experienceRecall.waiting;
    if (!shown && !wasWaitingForPage) options.report({ kind: 'reading', text: '正在查看当前页面…' });

    try {
      const observeStarted = performance.now();
      const retained = [...new Set([...retainedProofs.values()].flatMap(proof => proof.checks.map(check => check.id)))];
      let snapshot = retained.length || !useBaseline || interactionExperience
        ? await targetPage.snapshot(reason === 'user', goal, retained, useBaseline ? undefined : false,
          interactionExperience && !answer ? true : undefined)
        : await targetPage.snapshot(reason === 'user', goal);
      if (!current()) return;
      options.trace?.('observe', snapshot.nodes.length ? 'ok' : 'empty',
        { durationMs: performance.now() - observeStarted, count: snapshot.nodes.length });
      navigationTrace.observe(snapshot.title, snapshot.nodes.length > 0);
      const observations = createRoundEvidence(snapshot.nodes, async queries => {
        const startedAt = performance.now();
        const result = await targetPage.read(queries);
        options.trace?.('read', result.some(read => read.nodes.length) ? 'ok' : 'empty',
          { durationMs: performance.now() - startedAt, count: queries.length });
        return result;
      }, signal);
      const { nodes: evidence, reads, addReads, newQueries } = observations;
      if (definition && !answer && !arrivalConfirmation && targetPage.finishDefinition
        && (requirements.length === 0 || requirements.length === 1 && requirements[0].source === 'arrival')) {
        const startedAt = performance.now();
        const finished = await targetPage.finishDefinition(definition);
        if (!current()) return;
        options.trace?.('verify', finished ? 'ok' : 'rejected', { durationMs: performance.now() - startedAt });
        if (finished) {
          completed = true;
          options.report({ kind: 'complete', text: finished });
          return;
        }
      }
      // 只有用户开始或推进引导时才移动视口，后台复查沿用用户当前的位置。
      const canReveal = (proof: PageProof) => reason === 'user' && proof.source === 'point';
      const verifyObservedProof = (proof: PageProof) => targetPage.verify({ proofs: [proof], ...(canReveal(proof) ? { reveal: true } : {}) });
      async function recheckProofs() {
        for (const [index, proof] of retainedProofs) {
          const verified = await verifyObservedProof(proof);
          if (!current()) return;
          if (verified) proofs.set(index, proof);
          else {
            retainedProofs.delete(index);
            proofs.delete(index);
          }
        }
      }
      if (retainedProofs.size) {
        await recheckProofs();
        if (!current()) return;
        if (await settleCompletion(targetPage, current)) return;
        if (!current()) return;
      }
      // 第二次额度检查：本地复验仍未满足全部终点条件，接下来需要新推理时再按额度用尽暂停。
      if (budget.exhausted) {
        halt('paused', '本次引导已用完调用额度。可以继续尝试。');
        return;
      }
      const recallStarted = performance.now();
      const recall = await experienceRecall.collect({ page: targetPage, observation: snapshot, reason, current,
        usedModel: Boolean(budget.used), hasAnswer: Boolean(answer), hasRequirements: Boolean(requirements.length),
        shown: Boolean(shown), recentClick });
      if (!current() || recall.outcome?.kind === 'cancelled') return;
      if (options.entranceExperience || options.interactionExperience || options.headingExperience) {
        const count = recall.reads.length + (recall.hints?.length ?? 0);
        options.trace?.('experience', recall.outcome?.kind === 'waiting' ? 'wait' : recall.outcome || count ? 'hit' : 'miss',
          { durationMs: performance.now() - recallStarted, count });
      }
      if (recall.outcome?.kind === 'highlight') {
        shown = recall.outcome.step;
        options.report({ kind: 'guiding', text: shown.instruction });
        return;
      }
      if (recall.outcome?.kind === 'complete') {
        completed = true;
        options.report({ kind: 'complete', text: recall.outcome.text });
        return;
      }
      if (recall.outcome?.kind === 'waiting') {
        if (recall.outcome.started) options.report({ kind: 'reading', text: '正在等待页面显示下一步…' });
        return;
      }
      if (wasWaitingForPage && !shown) options.report({ kind: 'reading', text: '正在查看当前页面…' });
      snapshot = recall.snapshot;
      if (recall.refreshed) observations.replaceNodes(snapshot.nodes);
      addReads(recall.reads);
      // 记录经验预读占用的前 N 条 reads 边界：后续 reread 重放查询和沉淀新站内查找词（lookup）
      // 都从 `reads.slice(recalledCount)` 开始，避免把历史经验预读误当成模型本轮的新发现。
      let recalledCount = recall.reads.length;
      let sharedLookup = recall.sharedLookup;
      if (sharedLookup) options.markExperienceUsed?.(sharedLookup.id);
      const recalledLookups = recall.lookups;
      const offeredSharedRoutes = recall.routes;
      let localHints = recall.hints;

      let feedback: string | undefined;
      let reviewRequirements = false;
      let followedUpOnProofs = false;

      async function readArrivalContent(rejected: PageProof[]) {
        const queries = newQueries(rejected.flatMap(proof => proof.source === 'arrival' && !proof.editor
          ? proof.checks.flatMap(check => {
            const node = evidence.get(check.id);
            return check.field === 'label' && node?.viewport && (node.role === 'heading' || node.role === 'banner')
              ? [{ type: 'inspect' as const, id: check.id, property: 'content' as const }] : [];
          }) : []));
        if (!queries.length) return '';
        const results = await observations.read(queries);
        const pairs = results.filter(read => read.status === 'ok').map(read => {
          const [title, ...paragraphs] = read.nodes;
          return `标题 ${title.id}、正文 ${paragraphs.map(node => node.id).join('、')}`;
        });
        return pairs.length ? ` 扩展已补看${pairs.join('；')}。正文确实描述目标时，请用同一条 arrival 证明引用标题和一段正文的 label。` : '';
      }

      async function inferLearnedLookup(finalPoint: PageProof | undefined, modelLookup: LookupSuggestion | undefined) {
        // 只采纳本轮模型实际查过、且命中最后入口的短词。经验自己的预读不计为新发现。
        if (!options.entranceExperience?.saveLookup || finalPoint?.source !== 'point') return;
        for (const read of reads.slice(recalledCount)) {
          if (read.query.type !== 'search' || read.expandFirst || !read.nodes.some(node => node.id === finalPoint.targetId)) continue;
          const { query } = read.query;
          if (modelLookup) {
            // 模型主动建议的查法必须与本轮实际命中的搜索一致。
            if (modelLookup.query !== query || !mentionsSubject(goal, modelLookup.term)) continue;
            return modelLookup;
          }
          const term = inferLookupTerm(goal, query);
          if (term) return { term, query };
          // 模型可能直接查完整名称，如「Windows installer (64-bit)」。
          // 缩短后用同一范围重查，查得到刚才的目标才积累可复用的短词。
          const shorter = query.replace(/\s+\([^()]+\)$/, '');
          const broaderTerm = shorter !== query ? inferLookupTerm(goal, shorter) : undefined;
          if (!broaderTerm) continue;
          const [verified] = await targetPage.read([{ ...read.query, query: shorter }]);
          if (!current()) return;
          if (verified?.status === 'ok' && verified.nodes.some(node => node.id === finalPoint.targetId)) {
            return { term: broaderTerm, query: shorter };
          }
        }
      }

      function completionFailureHint(point: PageProof | undefined, pageRequirements: readonly Requirement[]) {
        if (point) {
          return '入口完成证据未通过。请复查目标是否可见可用。若有同名控件，请用 search 和 inspect 比较所属区域，再用 scopeId 指定实际包含目标的区域。';
        }
        if (pageRequirements.some(item => item.source === 'arrival' && requestsEditorArrival(item.quote))) {
          return '到达证据未通过。打开编辑器要核对同一内容区的标题与 editable:true 的控件。权限提示、只读预览和其他区域的输入框都不能证明到达。';
        }
        if (pageRequirements.some(item => item.source === 'arrival')) {
          return '到达证据未通过。请核对目标标题和同一区域内的控件或正文。文档定义需核对 term 及其对应说明均在视口内。';
        }
      }

      async function reread(hint = '目标或完成证据在当前页面未通过核对。请补看，或说明还缺少什么。',
        repeatReads = false, rejectedTarget?: number) {
        // 经验保留的是查找方法。布局变化后重新匹配区域并取新编号。
        const target = rejectedTarget === undefined ? undefined : evidence.get(rejectedTarget);
        const scope: ReadQuery | undefined = target && pointRoles.has(target.role)
          ? { type: 'inspect', id: target.id, property: 'scope' } : undefined;
        const scopeKey = scope && queryKey(scope);
        const queries = repeatReads ? reads.slice(recalledCount).map(read => read.query) : [];
        if (scope && !queries.some(query => queryKey(query) === scopeKey)) queries.unshift(scope);
        snapshot = await targetPage.snapshot(false, goal);
        if (!current()) return;
        navigationTrace.observe(snapshot.title, snapshot.nodes.length > 0);
        observations.reset(snapshot.nodes);
        offeredSharedRoutes.clear();
        recalledCount = 0;
        sharedLookup = undefined;
        localHints = undefined;
        proofs.clear();
        await recheckProofs();
        if (!current()) return;
        if (rejectedTarget !== undefined && recalledLookups.length && targetPage.recallEntrances) {
          const recalled = await targetPage.recallEntrances([], recalledLookups);
          if (!current()) return;
          addReads(recalled.reads);
          recalledCount = recalled.reads.length;
          sharedLookup = recalled.sharedLookup;
          if (sharedLookup) options.markExperienceUsed?.(sharedLookup.id);
        }
        // 高亮复核需要刚找到的候选。重新执行这些查询，让模型能引用仍然有效的编号。
        feedback = hint;
        const remaining = queries.slice(0, Math.max(0, guideReadLimit - reads.length));
        if (remaining.length) {
          const results = await observations.read(remaining, read => queryKey(read.query) !== scopeKey || read.status === 'ok');
          if (results.some(read => read.status === 'ok' && queryKey(read.query) === scopeKey)) {
            feedback = '上次指引未通过核对。扩展已补看同名控件和各自区域。先根据目标选择区域，从同一条候选取 targetId 和 scopeId。屏外候选也可选，扩展会滚到正确位置。'
              + ' 如果这里已经是用户要找的入口，选好区域和编号后用 point 收尾。';
          }
        }
      }

      while (current() && runningRound.canJudge() && !budget.exhausted) {
        const confirmationHint = arrivalConfirmation
          ? '侧栏会在核验到达目的页后请用户确认当前所选对象。若已有实际选择线索，目的页也显示对应对象，请提交到达证明，由侧栏确认。'
          : undefined;
        const verifiedRequirements = [...proofs.keys()].filter(index => retainedProofs.has(index));
        const { result, finishOnly } = await runningRound.judge({ goal, page: snapshot, previous: shown, recentAction,
          ...(recentClick === undefined ? {} : { recentClick }),
          feedback: feedback && confirmationHint ? feedback + '\n' + confirmationHint : feedback ?? confirmationHint,
          userAnswer: answer, requirements, reviewRequirements: reviewRequirements ? true : undefined,
          ...(verifiedRequirements.length ? { verifiedRequirements } : {}) }, {
          signal, userDriven: reason === 'user', finishWithKnownEvidence, evidence: observations, webResults,
          hints: localHints, arrivalHint, markArrivalHintUsed: id => options.arrivalExperience?.markUsed(id),
        });
        if (!current()) return;
        if (result.kind === 'webSources') {
          webResults = result.results;
          saveProgress();
          feedback = webResults.length
            ? '搜索来源已返回。核对目标要求的功能、语言和页面类型，再选择对应的官方入口。当前页与来源都无匹配时，说明未找到。'
            : '这次公开搜索没有取得结果。若当前页有入口则继续，否则说明未找到。';
          options.report({ kind: 'reading', text: webResults.length ? '正在核对搜索结果…' : '正在查看当前页面…' });
          continue;
        }
        if (result.requirements && acceptsRequirements(goal, result.requirements, requirements, reviewRequirements, verifiedRequirements)) {
          const before = requirements;
          requirements = result.requirements;
          arrivalConfirmation = remapArrivalConfirmation(arrivalConfirmation, before, requirements);
          // 进度跟随原条件。条件数量或含义变化后，原序号需要重新核对。
          const sameCondition = (index: number) => before.length === requirements.length && sameRequirement(before[index], requirements[index]);
          for (const index of pointed) if (!sameCondition(index)) pointed.delete(index);
          for (const index of confirmed) if (!sameCondition(index)) confirmed.delete(index);
          for (const index of proofs.keys()) {
            if (!sameCondition(index)) proofs.delete(index);
          }
          for (const index of retainedProofs.keys()) {
            if (!proofs.has(index)) retainedProofs.delete(index);
          }
          saveProgress();
        }
        reviewRequirements = false;
        if (result.kind === 'ask' || result.kind === 'blocked') {
          halt(result.kind === 'ask' ? 'asking' : 'paused', result.instruction);
          return;
        }
        if (result.kind === 'openPage') {
          // 后台页面变化只触发复查。用户开始或推进的回合才可能直接开页。
          if (reason !== 'user') return;
          const { destination } = result;
          const confirmation = 'confirmation' in destination ? destination.confirmation : undefined;
          if (targetPage.open) {
            options.report({ kind: 'reading', text: `正在打开${destination.title}…` });
            const opened = await targetPage.open(destination, signal).catch(() => false);
            if (!opened && !current()) return;
            if ('id' in destination && webResults.some(source => source.id === destination.id)) {
              // 已经尝试过的搜索项不再交给模型，换页和手动继续时都沿用剩余来源。
              webResults = webResults.filter(source => source.id !== destination.id);
              saveProgress();
            }
            if (opened) {
              // 丢掉等开页时排队的旧文档更新。目的页由浏览器重新接入。
              if (current()) softPending = false;
              if (confirmation) {
                arrivalConfirmation = { index: result.index, text: confirmation };
                confirmed.delete(result.index);
                saveProgress();
              }
              return;
            }
          }
          if (finishOnly) break;
          await reread('当前已打开该入口，或这次无法打开。根据眼前的页面继续指引，不要再次请求同一入口。');
          continue;
        }
        if (conflictingPointTargets(result, requirements, pointed)) {
          if (finishOnly) break;
          await reread('同一入口的完成证明指向多个控件。请核对唯一的最终控件，把所属对象放在同一条证明的 checks 中。');
          continue;
        }
        const pageIndices = pendingPageRequirements(requirements, pointed);
        const pageRequirements = pageIndices.map(index => requirements[index]);
        const submitted = new Set<number>();
        const rejectedArrivals: PageProof[] = [];
        for (const submittedProof of result.proofs ?? []) {
          const { index } = submittedProof;
          if (pointed.has(index)) continue;
          const proof = resolveSubmittedProof(requirements[index], submittedProof, id => evidence.has(id));
          if (!proof) continue;
          submitted.add(index);
          // 单项任务由收尾请求核对一次；组合任务先积累当前轮已复查的证据。
          if (pageRequirements.length === 1 || await verifyObservedProof(proof)) {
            if (!current()) return;
            proofs.set(index, proof);
            if (pageRequirements.length > 1 && canRetainProof(proof)) retainedProofs.set(index, proof);
            else retainedProofs.delete(index);
          } else if (proof.source === 'arrival') rejectedArrivals.push(proof);
          if (!current()) return;
        }
        // 部分证明追问（每轮最多触发一次，由 `followedUpOnProofs` 防死循环）：
        // 当模型给出 `keep`（或用户刚点击后已到达目的页且模型仍想高亮）时，若已有部分条件核验通过但还有缺项，
        // 就在同一轮内把已通过/待核对下标及补看的正文线索回馈给模型，给它补交剩余证明或合并冗余条件的机会。
        const checkBeforeHighlight = result.kind === 'highlight' && recentClick && !shown
          && pageRequirements.every(item => item.source !== 'point')
          && [...proofs.values()].some(proof => proof.source === 'arrival');
        const missingProofs = pageIndices.filter(index => !proofs.has(index));
        if (!finishOnly && !followedUpOnProofs && (result.kind === 'keep' || checkBeforeHighlight)
          && (proofs.size > 0 || rejectedArrivals.length) && missingProofs.length) {
          followedUpOnProofs = true;
          const hadVerifiedProof = proofs.size > 0;
          reviewRequirements = result.kind === 'keep' && submitted.size === requirements.length && canReviewRequirements(requirements);
          if (reviewRequirements) {
            // 条件未归并时，沿用当前页面上仍有效的证明。归并后按新下标重新取证。
            const earlierProofs = [...proofs];
            await reread();
            for (const [index, proof] of earlierProofs) {
              if (!current()) return;
              const stillValid = proof.checks.every(check => evidence.has(check.id)) && await verifyObservedProof(proof);
              if (!current()) return;
              if (stillValid) proofs.set(index, proof);
            }
          }
          const arrivalContentHint = await readArrivalContent(rejectedArrivals);
          if (!current()) return;
          if (!hadVerifiedProof && !arrivalContentHint) break;
          const passed = [...proofs.keys()].sort((first, second) => first - second);
          const missing = pageIndices.filter(index => !proofs.has(index));
          feedback = `当前已通过下标 ${passed.join('、') || '无'}，待核对下标 ${missing.join('、')}。`
            + (reviewRequirements ? '无需归并时，优先处理待核对项。'
              : '先用当前页面和实际点击核对待核对项。有证据就补交证明，缺线索先补看。确认仍需操作时再指路。') + arrivalContentHint;
          if (!shown) options.report({ kind: 'reading', text: '正在核对剩余条件…' });
          continue;
        }
        if (requirements.length && !missingProofs.length) {
          const finalPoint = proofs.get(0);
          const lookup = await inferLearnedLookup(finalPoint, result.lookup);
          if (!current()) return;
          const match = finalPoint?.source === 'point' && sharedLookup?.candidates.includes(finalPoint.targetId)
            ? sharedLookup.id : undefined;
          if (await settleCompletion(targetPage, current, [...proofs.values()].some(canReveal), lookup, match) || !current()) return;
          const point = [...proofs.values()].find(proof => proof.source === 'point');
          if (point?.source === 'point') unverifiedTarget = evidence.get(point.targetId)?.label;
          // 现场变化后重新取证，上一份输出里的编号不再是最新证据。
          if (finishOnly) break;
          const failedProofs = [...proofs.values()];
          await reread(completionFailureHint(point, pageRequirements), Boolean(point), point?.targetId);
          if (!current()) return;
          feedback = (feedback ?? '') + await readArrivalContent(failedProofs);
          continue;
        }
        if (result.kind === 'observe' && !finishOnly) {
          const fresh = newQueries(result.queries);
          if (!fresh.length) {
            finishWithKnownEvidence = true;
            const limitMessage = reads.length >= guideReadLimit ? '本轮补看已达到上限。' : '本轮已经执行过这些补看。';
            feedback = limitMessage + '请根据现有线索给出一步；需要用户选方向时用 ask，无法推进时用 blocked。';
            continue;
          }
          const queryResults = await observations.read(fresh);
          if (queryResults.every(item => item.status !== 'ok' || !item.nodes.length)) {
            feedback = '刚才的补看没有找到可用线索。区分需要用户补充的目标和页面缺少的入口，只在能明确指出新线索时再补看。';
          }
          continue;
        }
        if (result.kind === 'highlight') {
          const target = evidence.get(result.targetId);
          if (reason === 'soft' && shown?.target && shown.target.id !== target?.id) return;
          const routeId = result.routeId;
          const applied = target && await targetPage.apply({ kind: 'highlight', targetId: result.targetId, instruction: result.instruction,
            ...(result.scopeId === undefined ? {} : { scopeIds: [result.scopeId] }),
            ...(routeId === undefined ? {} : { routeId }),
            ...(reason === 'user' ? { reveal: true } : {}) });
          if (!current()) return;
          if (!applied) {
            if (target) unverifiedTarget = target.label;
            if (finishOnly) break;
            await reread('高亮目标或所属区域未通过核对。若有同名控件，使用最新的候选和 scopeId 核对目标所属区域。目标已经可见时继续核对当前入口。', true, target?.id);
            continue;
          }
          if (routeId !== undefined) experienceRecall.choose(routeId, offeredSharedRoutes);
          if ([...proofs.values()].some(proof => proof.source === 'point' && proof.targetId === result.targetId)) {
            markPointed(result.targetId);
          }
          shown = { instruction: result.instruction, target };
          rememberAction();
          options.report({ kind: 'guiding', text: result.instruction });
          if (!finishOnly && reason === 'user' && target.role === 'term' && !target.viewport
            && (!requirements.length || pageRequirements.some(item => item.source === 'arrival'))) {
            // 页面位置已经改变，直接复查签名和说明。模型尚未写出终点时也要给它机会确认。
            await reread('已把这条定义滚入视口。请检查签名和对应说明，如已到达则提交证明。', true);
            continue;
          }
          const requirement = requirements[0];
          const requestedEntrance = requirements.length === 1 && requirement.source === 'point'
            ? mentionsSubject(requirement.result, target.label)
            : !requirements.length && mentionsSubject(goal, target.label);
          if (!finishOnly && !result.needsNewEvidence && reason === 'user' && !pointed.has(0) && requestedEntrance) {
            // 入口复核（reviewingPoint）：模型只返回了普通 highlight，但被高亮控件已被目标/终点点名。
            // 此时先保留已画出的蓝框，再以 finishWithKnownEvidence 追问一次确认它应按 point 收尾还是仍需操作；
            // 若这次复核超时或出错，catch 分支会因 reviewingPoint 静默保留蓝框，不打断用户。
            reviewingPoint = true;
            finishWithKnownEvidence = true;
            feedback = `蓝框已指向「${target.label}」。根据用户原话核对终点。`
              + '只要求指出这个入口时返回 point，缺少完成条件时同时给出 requirements。若还需要用户操作，保留或具体说明那一步。';
            continue;
          }
          return;
        }
        if (result.kind === 'keep' && shown) return;
        if (result.kind === 'observe' || result.kind === 'keep' || result.kind === 'complete') break;
        if (reason === 'soft' && shown?.target && result.kind === 'message') return;
        targetPage.clear();
        if (result.kind === 'message') {
          const regionId = result.scrollRegion;
          targetPage.trackScroll(regionId !== undefined && evidence.has(regionId) ? regionId : undefined);
          rememberAction();
        }
        shown = { instruction: result.instruction };
        options.report({
          kind: result.kind === 'wait' ? 'waiting' : 'guiding',
          text: result.instruction,
        });
        return;
      }
      if (inFlight === controller && !shown) {
        if (deadline.aborted) options.report({ kind: 'paused', text: '等待模型超时，可以重试。' });
        else halt('paused', pauseMessage());
      }
    } catch (error) {
      if (inFlight === controller) {
        if (error instanceof GuideModelAccessError) {
          halt('paused', error.message, 'access');
          return;
        }
        // 这次收尾复查超时或返回无效时，保留已经核对通过的蓝框。
        if (reviewingPoint && shown?.target) {
          pausedAfterError = true;
          return;
        }
        if (error instanceof GuideResponseTimeout) {
          halt('paused', error.message, 'timeout');
          return;
        }
        if (finishWithKnownEvidence && error instanceof RejectedGuideDecision) {
          halt('paused', pauseMessage());
          return;
        }
        // 页面可能仍在更新。暂停后等用户继续或实际操作，避免后台悄悄开启下一次判断。
        pausedAfterError = true;
        const text = deadline.aborted ? '等待模型超时，可以重试。'
          : error instanceof Error ? error.message : '暂时无法继续引导。';
        options.report({ kind: 'paused', text, ...(error instanceof GuideSearchError ? { searchProblem: true } : {}) });
      }
    } finally {
      runningRound.recordElapsed(Date.now() - started);
      if (inFlight === controller) {
        inFlight = undefined;
        if (softPending) {
          softPending = false;
          void refresh('soft');
        }
      }
    }
  }

  return {
    pause() {
      pausedByUser = true;
      experienceRecall.pause();
      cancel('user-pause');
      page?.clear(true);
      shown = undefined;
    },
    resume() {
      pausedByUser = false;
      if (halted) { options.report(halted.status); return; }
      return refresh('user');
    },
    attach(next: GuidePage, document?: GuideDocument) {
      // 同一编号可在另一份文档指向不同控件。新页面从空白证据开始。
      if (page && (page !== next || document?.id !== navigationTrace.document()?.id)) {
        cancel('navigation');
        retainedProofs.clear();
      }
      page?.clear();
      if (attached) useBaseline = false;
      experienceRecall.attach(document);
      // 先取线索再读页面，只在首条请求前使用。地图经验可以先完成本地定位。
      if (!budget.used && hintAddress !== document?.address) {
        hintAddress = document?.address;
        arrivalHint = hintAddress ? options.arrivalExperience?.recall(hintAddress).catch(() => undefined) : undefined;
      }
      attached = true;
      page = next;
      shown = undefined;
      if (halted && !pausedByUser) options.report(halted.status);
      return refresh('user');
    },
    invalidate(followedGuide = false, click?: RecentClick, trigger: Interruption = 'page-action', navigation?: NavigationClick) {
      acceptNavigation(trigger);
      if (pausedByUser) return;
      if (halted?.status.kind === 'asking') return;
      if (trigger === 'page-action') {
        experienceRecall.acted(navigation, followedGuide);
      }
      if (trigger === 'page-route') {
        arrivalHint = undefined;
        experienceRecall.changedRoute();
        for (const [index, proof] of retainedProofs) {
          if (proof.source === 'arrival') retainedProofs.delete(index);
        }
      }
      // 新点击可以推进用户自己的路线。只有同一次点击确实命中高亮，才一起保留那条指引。
      const instruction = followedGuide && shown?.target ? shown.instruction : undefined;
      if (click) {
        recentClick = click;
        recentAction = instruction;
        saveProgress();
      } else if (instruction) rememberAction(instruction);
      cancel(trigger);
      page?.clear();
      shown = undefined;
    },
    detach(trigger: Interruption = 'connection-lost') {
      acceptNavigation(trigger);
      cancel(trigger);
      retainedProofs.clear();
      experienceRecall.detach(trigger);
      page?.clear();
      page = undefined;
      shown = undefined;
    },
    refresh,
    reply(value: string) {
      if (pausedByUser || halted?.status.kind !== 'asking') return;
      answer = value;
      recentAction = undefined;
      recentClick = undefined;
      requirements = [];
      confirmed.clear();
      pointed.clear();
      retainedProofs.clear();
      arrivalConfirmation = undefined;
      saveProgress();
      halted = undefined;
      return refresh('user');
    },
    async confirm(index: number) {
      if (!page || pending?.index !== index) return;
      const targetPage = page;
      const { source } = pending;
      const attempt = revision;
      const current = () => revision === attempt && page === targetPage;
      pending = undefined;
      confirming = true;
      if (source === 'user') {
        confirmed.add(index);
        saveProgress();
      }
      const settled = await settleCompletion(targetPage, current, true).catch(() => false);
      if (!current()) return;
      confirming = false;
      if (!settled) await refresh('user');
    },
  };
}
