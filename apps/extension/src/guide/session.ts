import { acceptsRequirements, canReviewRequirements, guideReadLimit, pointRoles, requestsEditorArrival } from '../../../api/src/guide-protocol.js';
import type { Decision, GuideRequest, LookupSuggestion, Observation, PageDestination, ReadQuery, ReadResult, RecentClick, Requirement } from '../../../api/src/guide-protocol.js';
import type { ExperienceHint, VerifiedDestination } from '../../../api/src/experience-catalog.js';
import type { NavigationCompletion, SharedInteraction, SharedNavigation } from '../../../api/src/shared-lookup.js';
import { GuideModelAccessError, GuideResponseTimeout, GuideSearchError, RejectedGuideDecision } from './model-client.js';
import type { WebSearchContext } from './model-client.js';
import { decisionCorrection, recoveryQueries } from './decision-recovery.js';
import { GuideInterrupted } from './diagnostics.js';
import type { Interruption } from './diagnostics.js';
import { headingSizeHints, inferLookupTerm, isDirectHeadingSizeGoal, mentionsSubject } from './experience-map.js';
import type { ScopedEntrance, ScopedLookup } from './experience-map.js';
import type { HeadingSizeExperience, HeadingSizeSample, RecalledHeadingSize, SizeDirection } from './learned-experience.js';
import type { EntranceRecall, ExperienceRecall, InteractionFinish, InteractionRecall, NavigationRecall,
  PageDecision, PageProof, PageVerification, PageVerificationRequest } from './page-messages.js';
import { interactionKeys, matchesNavigation, verifiedNavigation } from './interaction-experience.js';
import type { InteractionExperience, NavigationClick, NavigationRecallStep } from './interaction-experience.js';
import { createNavigationTrace } from './navigation-trace.js';
import type { GuideDocument } from './navigation-trace.js';
import type { RecalledArrivalHint } from './arrival-experience.js';
import { canRetainProof, conflictingPointTargets, pendingPageRequirements, planCompletion, pointScopeIds, remapArrivalConfirmation,
  resolveSubmittedProof, sameRequirement } from './completion.js';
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
  trackScroll(id?: number): void;
  clear(invalidate?: boolean): void;
  open?(destination: PageDestination, signal: AbortSignal): Promise<boolean>;
}

export type SharedExperienceOutcome = 'matched' | 'mismatch';

export interface SessionOptions {
  choose(input: GuideRequest, signal: AbortSignal, webSearch?: WebSearchContext, experience?: readonly ExperienceHint[]):
    Promise<Decision | { kind: 'webSources'; results: VerifiedDestination[] }>;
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

const maxJudgments = 3;
export const guideRequestLimit = 12;
// 一轮内可能多次补看和询问模型。用户看完指引再操作的时间另计。
const roundTimeMs = 45_000;
const navigationWaitMs = 4_000;
const noEvidence = '本轮已结束。当前页面还没有足够的线索确定下一步。可以补充想找的具体入口，或切到相关页面后再试。';

function queryKey(query: ReadQuery) {
  switch (query.type) {
    case 'search': return JSON.stringify([query.type, query.region, query.query.trim().replace(/\s+/g, ' ').toLowerCase()]);
    case 'region': return JSON.stringify([query.type, query.id, Boolean(query.includeOffscreen)]);
    case 'inspect': return JSON.stringify([query.type, query.id, query.property]);
  }
}

export function createGuideSession(goal: string, options: SessionOptions) {
  let page: GuidePage | undefined;
  let inFlight: AbortController | undefined;
  // 本轮的判断和计时在用户继续操作时重置。used 是整项任务累计的模型请求数。
  let round = { judgments: 0, elapsed: 0, retried: false };
  let used = options.used ?? 0;
  let shown: NonNullable<GuideRequest['previous']> | undefined;
  let usedFastHighlight = false;
  const directHeadingGoal = isDirectHeadingSizeGoal(goal);
  let recentAction = options.progress?.recentAction;
  let recentClick = options.progress?.recentClick;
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
  // 网页证明引用当前观察的编号。换到新页面后重新取证。
  const proofs = new Map<number, PageProof>();
  // 只保留同一文档中的到达和状态证明。操作后按原节点复验，证据变化就撤销。
  const retainedProofs = new Map<number, PageProof>();
  const interactionExperience = options.interactionExperience;
  let tryingInteraction = Boolean(interactionExperience && !options.resumed && !options.progress && !options.useNativeSearch);
  let recalledInteraction = false;
  let sharedInteraction: { id: string; completed: boolean; finish?: InteractionFinish } | undefined;
  const navigationTrace = createNavigationTrace(Boolean(interactionExperience && !options.resumed && !options.progress), options.verifiedArrival);
  let hintAddress: string | undefined;
  let arrivalHint: Promise<RecalledArrivalHint | undefined> | undefined;
  let navigationReplay: { from: string; hops: NavigationRecallStep[]; steps: InteractionExperience['steps'];
    sharedId?: string; completion?: NavigationCompletion; deadline?: number } | undefined;
  let navigationRetry: ReturnType<typeof setTimeout> | undefined;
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

  function clearNavigationReplay() {
    clearTimeout(navigationRetry);
    navigationRetry = undefined;
    navigationReplay = undefined;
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
    const verification = await view.verify({ proofs: [...proofs.values()],
      ...(reveal && plan.entrance ? { reveal: true } : {}),
      ...(plan.kind === 'complete' ? { finish: { text: plan.text,
        ...(headingExperience ? { learnHeadingSize: headingExperience.direction } : {}),
        ...(learnEntrance ? { learnEntrance: true, ...(lookup ? { learnLookup: lookup } : {}) } : {}),
        ...(learnInteraction ? { learnInteraction: arrived && proofs.size === requirements.length && !arrivalConfirmation ? 'completion' : true } : {}),
      } } : {}),
    });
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
      if (sharedInteraction && (sharedInteraction.completed || typeof verification === 'object' && verification.replayCompleted)) {
        options.reportExperienceOutcome?.(sharedInteraction.id, 'matched');
      }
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
    if (reason === 'soft' && tryingInteraction && shown?.target) return;
    if (reason === 'soft' && inFlight) {
      softPending = true;
      return;
    }
    if (reason === 'user') {
      cancel('new-round');
      round = { judgments: 0, elapsed: 0, retried: false };
      pausedAfterError = false;
    }
    if (reason === 'lost') {
      cancel('target-lost');
      shown = undefined;
    }
    if (inFlight || pausedAfterError) return;
    if (used >= guideRequestLimit && !retainedProofs.size) {
      halt('paused', '本次引导已用完调用额度。可以继续尝试。');
      return;
    }
    if (round.judgments >= maxJudgments || round.elapsed >= roundTimeMs) {
      if (!shown) halt('paused', noEvidence);
      return;
    }
    const targetPage = page;
    const runningRound = round;
    const started = Date.now();
    const controller = new AbortController();
    inFlight = controller;
    const deadline = AbortSignal.timeout(roundTimeMs - round.elapsed);
    const signal = AbortSignal.any([controller.signal, deadline]);
    const current = () => inFlight === controller && !signal.aborted;
    let finishWithKnownEvidence = false;
    let reviewingPoint = false;
    let localHints: ExperienceHint[] | undefined;
    let unverifiedTarget: string | undefined;
    const pauseMessage = () => unverifiedTarget
      ? `找到了候选入口「${unverifiedTarget}」，但未能核对它的位置。可以调整页面后继续。`
      : noEvidence;
    const wasWaitingForPage = navigationRetry !== undefined;
    if (!shown && !wasWaitingForPage) options.report({ kind: 'reading', text: '正在查看当前页面…' });

    try {
      const retained = [...new Set([...retainedProofs.values()].flatMap(proof => proof.checks.map(check => check.id)))];
      let snapshot = retained.length || !useBaseline || interactionExperience
        ? await targetPage.snapshot(reason === 'user', goal, retained, useBaseline ? undefined : false,
          interactionExperience && !answer ? true : undefined)
        : await targetPage.snapshot(reason === 'user', goal);
      if (current()) navigationTrace.observe(snapshot.title, snapshot.nodes.length > 0);
      const reads: ReadResult[] = [];
      const queried = new Set<string>();
      const evidence = new Map(snapshot.nodes.map(node => [node.id, node]));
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
      if (used >= guideRequestLimit) {
        halt('paused', '本次引导已用完调用额度。可以继续尝试。');
        return;
      }
      let recalledCount = 0;
      const offeredSharedRoutes = new Map<number, string>();
      function showRecalledInteraction(step: NonNullable<InteractionRecall['shown']>) {
        shown = step;
        options.report({ kind: 'guiding', text: step.instruction });
      }
      const documentAtRead = navigationTrace.document();
      async function startNavigation(hops: NavigationRecallStep[], steps: InteractionExperience['steps'], shared?: SharedNavigation) {
        if (!documentAtRead || !targetPage.recallNavigation || !current()) return false;
        const link = await targetPage.recallNavigation(hops[0]).catch(() => false as const);
        if (!link || typeof link !== 'object' || !current()) return false;
        navigationReplay = { from: documentAtRead.id, hops, steps, sharedId: shared?.id, completion: shared?.completion };
        tryingInteraction = false;
        showRecalledInteraction(link);
        return true;
      }
      const linkArrival = navigationTrace.lastArrival();
      if (linkArrival && navigationReplay && linkArrival.source.id === navigationReplay.from
        && documentAtRead && documentAtRead.id !== navigationReplay.from) {
        const route = navigationReplay;
        const deadline = route.deadline ??= Date.now() + navigationWaitMs;
        const [expected, ...remaining] = route.hops;
        const arrivedBy = await verifiedNavigation(linkArrival.click, snapshot.title, linkArrival.address);
        const arrivedCorrectly = await matchesNavigation(expected, arrivedBy);
        if (!current()) return;
        // 正文标题还没出现时，标签页标题可能带站名。此时保留候选，等本页继续更新。
        const headingConfirmed = snapshot.nodes.some(node => node.role === 'heading' && node.label === snapshot.title);
        let awaiting = !headingConfirmed;
        let mismatch = Boolean(arrivedBy && headingConfirmed && !arrivedCorrectly);
        if (arrivedCorrectly) {
          awaiting = false;
          if (remaining.length) {
            const link = await targetPage.recallNavigation?.(remaining[0]).catch(() => false as const);
            if (!current()) return;
            if (link && typeof link === 'object') {
              clearNavigationReplay();
              navigationReplay = { ...route, from: documentAtRead.id, hops: remaining, deadline: undefined };
              showRecalledInteraction(link);
              return;
            }
            awaiting = link === 'missing';
            mismatch = awaiting || link === 'mismatch';
          } else if (targetPage.recallInteraction) {
            const keys = await interactionKeys(documentAtRead.address, goal);
            if (!current()) return;
            if (keys) {
              const recalled = await targetPage.recallInteraction([{ ...keys, site: snapshot.site, steps: route.steps }])
                .catch(() => ({} as InteractionRecall));
              if (!current()) return;
              if (recalled.shown) {
                clearNavigationReplay();
                tryingInteraction = true;
                recalledInteraction = true;
                if (route.sharedId) sharedInteraction = { id: route.sharedId, completed: false,
                  ...(route.completion ? { finish: { address: documentAtRead.address, titleKey: expected.titleKey,
                    step: route.steps[0], completion: route.completion } } : {}) };
                showRecalledInteraction(recalled.shown);
                return;
              }
              awaiting = recalled.awaitingControl === true;
              mismatch = awaiting || recalled.replayMismatch === true;
            }
          }
        }
        if (awaiting && Date.now() < deadline) {
          // 有页面变化就立刻再读。截止时间只负责让没有变化的页面也能回到普通引导。
          if (navigationRetry === undefined) {
            options.report({ kind: 'reading', text: '正在等待页面显示下一步…' });
            navigationRetry = setTimeout(() => {
              navigationRetry = undefined;
              void refresh('soft');
            }, Math.max(0, deadline - Date.now()));
          }
          return;
        }
        if (route.sharedId && mismatch) options.reportExperienceOutcome?.(route.sharedId, 'mismatch');
        clearNavigationReplay();
        if (wasWaitingForPage && !shown) options.report({ kind: 'reading', text: '正在查看当前页面…' });
      }
      if (reason === 'user' && tryingInteraction && targetPage.recallInteraction && interactionExperience) {
        const entries = recalledInteraction ? undefined : await interactionExperience.recall(snapshot.site).catch(() => []);
        if (!current()) return;
        let hasLocalNavigation = false;
        if (entries?.some(entry => entry.navigation?.length) && documentAtRead && targetPage.recallNavigation) {
          const keys = await interactionKeys(documentAtRead.address, goal);
          if (!current()) return;
          const matching = entries.filter(entry => keys && (entry.key === keys.key || entry.aliases?.includes(keys.key)));
          hasLocalNavigation = matching.some(entry => entry.navigation?.length);
          const [route] = matching;
          if (matching.length === 1 && route?.navigation?.length && await startNavigation(route.navigation, route.steps)) return;
          if (!current()) return;
        }
        let recalled: InteractionRecall = entries?.length === 0 ? {} : await (sharedInteraction?.finish && entries === undefined && !used
          ? targetPage.recallInteraction(undefined, undefined, sharedInteraction.finish) : targetPage.recallInteraction(entries)).catch(() => ({}));
        if (!current()) return;
        if (recalled.finished && sharedInteraction) {
          completed = true;
          options.reportExperienceOutcome?.(sharedInteraction.id, 'matched');
          options.report({ kind: 'complete', text: recalled.finished });
          return;
        }
        recalledInteraction = true;
        if (entries && !recalled.shown && !hasLocalNavigation && documentAtRead && targetPage.recallNavigation
          && interactionExperience.recallSharedNavigation) {
          const shared = await interactionExperience.recallSharedNavigation(snapshot.site).catch(() => []);
          if (!current()) return;
          const keys = shared.length ? await interactionKeys(documentAtRead.address, goal) : undefined;
          const matching = shared.filter(route => route.key === keys?.key);
          if (!current()) return;
          if (matching.length === 1) {
            const [route] = matching;
            if (await startNavigation(route.navigation, route.steps, route)) return;
            if (!current()) return;
          }
        }
        if (entries && !recalled.shown && interactionExperience.recallShared) {
          // 本机候选可能只与目标共用第一步。让模型同时看到现场可用的共享分支。
          const shared = await interactionExperience.recallShared(snapshot.site).catch(() => []);
          if (!current()) return;
          if (shared.length) recalled = await targetPage.recallInteraction(entries, shared).catch(() => recalled);
          if (!current()) return;
        }
        if (recalled.shown) {
          showRecalledInteraction(recalled.shown);
          return;
        }
        for (const { routeId, sharedId } of recalled.sharedRoutes ?? []) {
          offeredSharedRoutes.set(routeId, sharedId);
        }
        if (sharedInteraction) {
          if (recalled.replayCompleted) sharedInteraction.completed = true;
          else {
            if (recalled.replayMismatch) options.reportExperienceOutcome?.(sharedInteraction.id, 'mismatch');
            sharedInteraction = undefined;
          }
        }
        if (recalled.reads?.length) {
          addReads(recalled.reads);
          recalledCount = recalled.reads.length;
        }
        tryingInteraction = false;
      }
      let feedback: string | undefined;
      let reviewRequirements = false;
      let followedUpOnProofs = false;

      function addReads(results: ReadResult[]) {
        reads.push(...results);
        for (const item of results) {
          queried.add(queryKey(item.query));
          for (const node of item.nodes) evidence.set(node.id, node);
        }
      }

      function newQueries(queries: ReadQuery[]) {
        const seen = new Set(queried);
        return queries.filter(query => {
          const key = queryKey(query);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        }).slice(0, Math.min(3, Math.max(0, guideReadLimit - reads.length)));
      }

      async function readQueries(queries: ReadQuery[]) {
        const results = await targetPage.read(queries);
        if (!current()) return;
        addReads(results);
        return results;
      }

      async function readArrivalContent(rejected: PageProof[]) {
        const queries = newQueries(rejected.flatMap(proof => proof.source === 'arrival' && !proof.editor
          ? proof.checks.flatMap(check => {
            const node = evidence.get(check.id);
            return check.field === 'label' && node?.viewport && (node.role === 'heading' || node.role === 'banner')
              ? [{ type: 'inspect' as const, id: check.id, property: 'content' as const }] : [];
          }) : []));
        if (!queries.length) return '';
        const results = await readQueries(queries);
        const pairs = results?.filter(read => read.status === 'ok').map(read => {
          const [title, ...paragraphs] = read.nodes;
          return `标题 ${title.id}、正文 ${paragraphs.map(node => node.id).join('、')}`;
        });
        return pairs?.length ? ` 扩展已补看${pairs.join('；')}。正文确实描述目标时，请用同一条 arrival 证明引用标题和一段正文的 label。` : '';
      }

      let sharedLookup: EntranceRecall['sharedLookup'];
      let recalledLookups: ScopedLookup[] = [];

      const experience = options.headingExperience;
      if (reason === 'user' && experience && !answer) {
        const entries = await experience.recall(snapshot.site, experience.direction).catch(() => []);
        if (!current()) return;
        if (experience.mode === 'text') localHints = headingSizeHints(entries);
        else if (entries.length && targetPage.recall) {
          // 用户打开菜单后也可以命中。已经画过一次快指引，或者刚观察到实际字号变化时，交回常规核对。
          const adaptive = experience.mode === 'adaptive';
          const changedSize = snapshot.nodes.some(({ fontSize }) => fontSize?.beforeActionPx !== undefined
            && fontSize.beforeActionPx !== fontSize.currentPx);
          const show = (adaptive || (experience.mode === 'fast' && !used && !recentClick))
            && directHeadingGoal && !usedFastHighlight && !shown && !changedSize && !options.useNativeSearch;
          const recalled = await targetPage.recall(entries, show || undefined);
          if (!current()) return;
          if (recalled.shown) {
            usedFastHighlight = true;
            shown = recalled.shown;
            options.report({ kind: 'guiding', text: shown.instruction });
            return;
          }
          addReads(recalled.reads);
          recalledCount += recalled.reads.length;
          // 现场不足以绑定控件时，保留还可能适用的提示。被现场证伪的经验已由页面脚本剔除。
          if (adaptive && !recalled.reads.length && !changedSize) localHints = headingSizeHints(recalled.possible);
        }
      }
      if (reason !== 'soft' && !experience && !answer && options.entranceExperience && targetPage.recallEntrances) {
        async function finishOrRefreshRecall(recalled: EntranceRecall) {
          if (!current()) return true;
          if (recalled.completed) {
            completed = true;
            options.report({ kind: 'complete', text: recalled.completed });
            return true;
          }
          if (!recalled.refresh) return false;
          // 快速定位可能已经滚动页面。回退时用新视口和编号请求模型。
          snapshot = await targetPage.snapshot(true, goal);
          if (!current()) return true;
          evidence.clear();
          for (const node of snapshot.nodes) evidence.set(node.id, node);
          return false;
        }

        const allowRepeat = !used && !options.progress && !requirements.length && !options.useNativeSearch;
        if (allowRepeat && options.entranceExperience.recallLocal) {
          const local = await options.entranceExperience.recallLocal(snapshot.site).catch(() => []);
          if (!current()) return;
          const repeatedEntries = local.filter(entry => entry.repeats?.length);
          if (repeatedEntries.length) {
            const recalled = await targetPage.recallEntrances(repeatedEntries, [], true);
            if (await finishOrRefreshRecall(recalled)) return;
          }
        }
        const [entries, lookups] = await Promise.all([
          options.entranceExperience.recall(snapshot.site).catch(() => []),
          options.entranceExperience.recallLookups?.(snapshot.site, goal).catch(() => []) ?? [],
        ]);
        if (!current()) return;
        recalledLookups = lookups;
        if (entries.length || lookups.length) {
          const recalled =
            await targetPage.recallEntrances(entries, lookups, allowRepeat && !options.entranceExperience.recallLocal || undefined);
          if (await finishOrRefreshRecall(recalled)) return;
          addReads(recalled.reads);
          recalledCount += recalled.reads.length;
          sharedLookup = recalled.sharedLookup;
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
        if (current()) navigationTrace.observe(snapshot.title, snapshot.nodes.length > 0);
        reads.length = 0;
        offeredSharedRoutes.clear();
        recalledCount = 0;
        sharedLookup = undefined;
        localHints = undefined;
        queried.clear();
        evidence.clear();
        proofs.clear();
        for (const node of snapshot.nodes) evidence.set(node.id, node);
        await recheckProofs();
        if (!current()) return;
        if (rejectedTarget !== undefined && recalledLookups.length && current() && targetPage.recallEntrances) {
          const recalled = await targetPage.recallEntrances([], recalledLookups);
          if (!current()) return;
          addReads(recalled.reads);
          recalledCount = recalled.reads.length;
          sharedLookup = recalled.sharedLookup;
        }
        // 高亮复核需要刚找到的候选。重新执行这些查询，让模型能引用仍然有效的编号。
        feedback = hint;
        const remaining = queries.slice(0, Math.max(0, guideReadLimit - reads.length));
        if (remaining.length && current()) {
          for (const query of remaining) queried.add(queryKey(query));
          const results = await targetPage.read(remaining);
          if (!current()) return;
          addReads(results.filter(read => queryKey(read.query) !== scopeKey || read.status === 'ok'));
          if (results.some(read => read.status === 'ok' && queryKey(read.query) === scopeKey)) {
            feedback = '上次指引未通过核对。扩展已补看同名控件和各自区域。先根据目标选择区域，从同一条候选取 targetId 和 scopeId。屏外候选也可选，扩展会滚到正确位置。'
              + ' 如果这里已经是用户要找的入口，选好区域和编号后用 point 收尾。';
          }
        }
      }

      async function decide(input: Omit<GuideRequest, 'finishOnly' | 'reads'>) {
        const lastRequest = () => runningRound.judgments === maxJudgments || used + 1 >= guideRequestLimit;
        async function send(correction?: string) {
          signal.throwIfAborted();
          if (used >= guideRequestLimit) throw new Error('本次引导已用完调用额度。');
          const hint = !used && reason === 'user' ? await arrivalHint : undefined;
          signal.throwIfAborted();
          // 只有新任务的第一条模型请求可以联网。重试沿用普通指引。
          const canSearch = options.useNativeSearch === true && used === 0 && reason === 'user';
          const finishOnly = finishWithKnownEvidence || lastRequest();
          used++;
          await options.saveUsed?.(used);
          signal.throwIfAborted();
          const request = { ...input, reads: [...reads], finishOnly, ...(correction ? {
            feedback: [input.feedback?.slice(0, 499 - correction.length), correction].filter(Boolean).join('\n'),
          } : {}) };
          const webSearch = options.useNativeSearch || webResults.length ? { available: canSearch, results: webResults } : undefined;
          if (hint) options.arrivalExperience?.markUsed(hint.id);
          const hints = hint ? [...(localHints ?? []), hint.text] : localHints;
          const result = hints?.length ? await options.choose(request, signal, webSearch, hints)
            : webSearch ? await options.choose(request, signal, webSearch) : await options.choose(request, signal);
          return { result, finishOnly };
        }
        try {
          return await send();
        } catch (error) {
          if (!current()) throw error;
          const fallback = error instanceof RejectedGuideDecision && error.fallback
            ? { result: error.fallback, finishOnly: false } : undefined;
          if (error instanceof GuideSearchError || error instanceof GuideModelAccessError
            || error instanceof GuideResponseTimeout || finishWithKnownEvidence
            || runningRound.retried || used >= guideRequestLimit) {
            if (fallback) return fallback;
            throw error;
          }
          runningRound.retried = true;
          if (!(error instanceof RejectedGuideDecision)) return await send();

          let correction = decisionCorrection(error.rejection);
          // 补看是浏览器本地的只读操作。最后一次模型请求仍然只用已有证据。
          if (!fallback && !lastRequest()) {
            const queries = newQueries(recoveryQueries(error.rejection, input, evidence));
            if (queries.length) {
              const results = await readQueries(queries);
              signal.throwIfAborted();
              correction += results?.some(result => result.status === 'ok' && result.nodes.length)
                ? ' 扩展已补看当前页面，请核对新出现的候选及其所属区域。'
                : ' 本地补看未找到候选。请用已有线索给出一步，或说明当前缺什么。';
            }
          }
          try {
            return await send(correction);
          } catch (retryError) {
            if (fallback && current()) return fallback;
            throw retryError;
          }
        }
      }

      while (current() && runningRound.judgments < maxJudgments && used < guideRequestLimit) {
        runningRound.judgments++;
        const confirmationHint = arrivalConfirmation
          ? '侧栏会在核验到达目的页后请用户确认当前所选对象。若已有实际选择线索，目的页也显示对应对象，请提交到达证明，由侧栏确认。'
          : undefined;
        const verifiedRequirements = [...proofs.keys()].filter(index => retainedProofs.has(index));
        const { result, finishOnly } = await decide({ goal, page: snapshot, previous: shown, recentAction,
          ...(recentClick === undefined ? {} : { recentClick }),
          feedback: feedback && confirmationHint ? feedback + '\n' + confirmationHint : feedback ?? confirmationHint,
          userAnswer: answer, requirements, reviewRequirements: reviewRequirements ? true : undefined,
          ...(verifiedRequirements.length ? { verifiedRequirements } : {}) });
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
        // 已有一部分通过时先核对缺项。用户点选后已经到达目的页，也给可能重复的指引一次复核机会。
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
          const arrivalHint = await readArrivalContent(rejectedArrivals);
          if (!current()) return;
          if (!hadVerifiedProof && !arrivalHint) break;
          const passed = [...proofs.keys()].sort((first, second) => first - second);
          const missing = pageIndices.filter(index => !proofs.has(index));
          feedback = `当前已通过下标 ${passed.join('、') || '无'}，待核对下标 ${missing.join('、')}。`
            + (reviewRequirements ? '无需归并时，优先处理待核对项。'
              : '先用当前页面和实际点击核对待核对项。有证据就补交证明，缺线索先补看。确认仍需操作时再指路。') + arrivalHint;
          if (!shown) options.report({ kind: 'reading', text: '正在核对剩余条件…' });
          continue;
        }
        if (requirements.length && !missingProofs.length) {
          const finalPoint = proofs.get(0);
          // 只采纳本轮模型实际查过、且命中最后入口的短词。经验自己的预读不计为新发现。
          let lookup: LookupSuggestion | undefined;
          if (options.entranceExperience?.saveLookup && finalPoint?.source === 'point') {
            for (const read of reads.slice(recalledCount)) {
              if (read.query.type !== 'search' || read.expandFirst || !read.nodes.some(node => node.id === finalPoint.targetId)) continue;
              const { query } = read.query;
              if (result.lookup) {
                // 模型主动建议的查法必须与本轮实际命中的搜索一致。
                if (result.lookup.query !== query || !mentionsSubject(goal, result.lookup.term)) continue;
                lookup = result.lookup;
                break;
              }
              const term = inferLookupTerm(goal, query);
              if (term) { lookup = { term, query }; break; }
              // 模型可能直接查完整名称，如「Windows installer (64-bit)」。
              // 缩短后用同一范围重查，查得到刚才的目标才积累可复用的短词。
              const shorter = query.replace(/\s+\([^()]+\)$/, '');
              const broaderTerm = shorter !== query ? inferLookupTerm(goal, shorter) : undefined;
              if (!broaderTerm) continue;
              const [verified] = await targetPage.read([{ ...read.query, query: shorter }]);
              if (!current()) return;
              if (verified?.status === 'ok' && verified.nodes.some(node => node.id === finalPoint.targetId)) {
                lookup = { term: broaderTerm, query: shorter };
                break;
              }
            }
          }
          const match = finalPoint?.source === 'point' && sharedLookup?.candidates.includes(finalPoint.targetId)
            ? sharedLookup.id : undefined;
          if (await settleCompletion(targetPage, current, [...proofs.values()].some(canReveal), lookup, match) || !current()) return;
          const point = [...proofs.values()].find(proof => proof.source === 'point');
          if (point?.source === 'point') unverifiedTarget = evidence.get(point.targetId)?.label;
          // 现场变化后重新取证，上一份输出里的编号不再是最新证据。
          if (finishOnly) break;
          const failedProofs = [...proofs.values()];
          await reread(point
            ? '入口完成证据未通过。请复查目标是否可见可用。若有同名控件，请用 search 和 inspect 比较所属区域，再用 scopeId 指定实际包含目标的区域。'
            : pageRequirements.some(item => item.source === 'arrival' && requestsEditorArrival(item.quote))
              ? '到达证据未通过。打开编辑器要核对同一内容区的标题与 editable:true 的控件。权限提示、只读预览和其他区域的输入框都不能证明到达。'
              : pageRequirements.some(item => item.source === 'arrival')
              ? '到达证据未通过。请核对目标标题和同一区域内的控件或正文。文档定义需核对 term 及其对应说明均在视口内。'
              : undefined, Boolean(point), point?.targetId);
          if (!current()) return;
          feedback = (feedback ?? '') + await readArrivalContent(failedProofs);
          continue;
        }
        if (result.kind === 'observe' && !finishOnly) {
          const fresh = newQueries(result.queries);
          if (!fresh.length) {
            finishWithKnownEvidence = true;
            const reason = reads.length >= guideReadLimit ? '本轮补看已达到上限。' : '本轮已经执行过这些补看。';
            feedback = reason + '请根据现有线索给出一步；需要用户选方向时用 ask，无法推进时用 blocked。';
            continue;
          }
          const queryResults = await readQueries(fresh);
          if (!queryResults) return;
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
          if (routeId !== undefined) tryingInteraction = true;
          const sharedId = routeId === undefined ? undefined : offeredSharedRoutes.get(routeId);
          if (sharedId) sharedInteraction = { id: sharedId, completed: false };
          if ([...proofs.values()].some(proof => proof.source === 'point' && proof.targetId === result.targetId)) {
            markPointed(result.targetId);
          }
          shown = { instruction: result.instruction, target };
          rememberAction();
          options.report({ kind: 'guiding', text: result.instruction });
          if (!finishOnly && reason === 'user' && target?.role === 'term' && !target.viewport
            && (!requirements.length || pageRequirements.some(item => item.source === 'arrival'))) {
            // 页面位置已经改变，直接复查签名和说明。模型尚未写出终点时也要给它机会确认。
            await reread('已把这条定义滚入视口。请检查签名和对应说明，如已到达则提交证明。', true);
            continue;
          }
          const requirement = requirements[0];
          const requestedEntrance = target && (requirements.length === 1 && requirement.source === 'point'
            ? mentionsSubject(requirement.result, target.label)
            : !requirements.length && mentionsSubject(goal, target.label));
          if (!finishOnly && !result.needsNewEvidence && reason === 'user' && !pointed.has(0) && requestedEntrance) {
            // 用户或完成条件已经点名这个控件。保留蓝框，复核它是终点还是途中一步。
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
      runningRound.elapsed += Date.now() - started;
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
      sharedInteraction = undefined;
      navigationTrace.clearPending();
      clearNavigationReplay();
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
      page?.clear();
      if (attached) useBaseline = false;
      if (!navigationTrace.attach(document)) clearNavigationReplay();
      // 先取线索再读页面，只在首条请求前使用。地图经验可以先完成本地定位。
      if (!used && hintAddress !== document?.address) {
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
        navigationTrace.acted(navigation, followedGuide);
        // 等待期间用户自行操作后，按新的现场指引。来源页点击经验里的链接仍可接续。
        if (navigationReplay?.deadline !== undefined) clearNavigationReplay();
      }
      if (trigger === 'page-route') {
        arrivalHint = undefined;
        navigationTrace.clearPending();
        clearNavigationReplay();
        for (const [index, proof] of retainedProofs) {
          if (proof.source === 'arrival') retainedProofs.delete(index);
        }
      }
      if (trigger === 'page-action' && sharedInteraction?.completed) sharedInteraction = undefined;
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
      tryingInteraction = false;
      sharedInteraction = undefined;
      clearTimeout(navigationRetry);
      navigationRetry = undefined;
      if (trigger !== 'navigation' && trigger !== 'connection-lost') {
        navigationTrace.discard();
        clearNavigationReplay();
      }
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
