import { acceptsRequirements, canReviewRequirements, guideReadLimit, pointRoles, requestsEditorArrival } from '../../../api/src/guide-protocol.js';
import type { Decision, EvidenceCheck, GuideRequest, LookupSuggestion, Observation, PageDestination, ReadQuery, ReadResult, RecentClick, Requirement } from '../../../api/src/guide-protocol.js';
import type { ExperienceHint, VerifiedDestination } from '../../../api/src/experience-catalog.js';
import { GuideSearchError, RejectedGuideDecision } from './model-client.js';
import type { WebSearchContext } from './model-client.js';
import { decisionCorrection, recoveryQueries } from './decision-recovery.js';
import { GuideInterrupted } from './diagnostics.js';
import type { HighlightDiagnostic, HighlightOutcome, Interruption } from './diagnostics.js';
import { headingSizeHints, inferLookupTerm, isDirectHeadingSizeGoal, mentionsSubject } from './experience-map.js';
import type { ScopedEntrance, ScopedLookup } from './experience-map.js';
import type { HeadingSizeExperience, HeadingSizeSample, RecalledHeadingSize, SizeDirection } from './learned-experience.js';
import type { EntranceRecall, ExperienceRecall } from './page-messages.js';

export type PageDecision = { kind: 'highlight'; targetId: number; instruction: string; scopeIds?: number[]; reveal?: true };
export type PageProof = { source: 'page' | 'arrival' | 'disclosure'; checks: EvidenceCheck[]; editor?: true }
  | { source: 'point'; checks: EvidenceCheck[]; targetId: number };
export type GuideStatus = {
  kind: 'reading' | 'guiding' | 'asking' | 'waiting' | 'paused' | 'complete';
  text: string;
  searchProblem?: boolean;
} | { kind: 'confirm'; text: string; index: number; result: string; source: 'user' | 'point' };

export type GuideProgress = { requirements: Requirement[]; confirmed: number[]; pointed?: number[]; answer?: string;
  recentAction?: string; recentClick?: RecentClick; arrivalConfirmation?: { index: number; text: string };
  webSources?: VerifiedDestination[] };

export interface GuidePage {
  snapshot(newRound: boolean, goal?: string): Promise<Observation>;
  read(queries: ReadQuery[]): Promise<ReadResult[]>;
  recall?(entries: RecalledHeadingSize[], show?: true): Promise<ExperienceRecall>;
  recallEntrances?(entries: ScopedEntrance[], lookups?: ScopedLookup[], allowRepeat?: true): Promise<EntranceRecall>;
  apply(decision: PageDecision): Promise<boolean>;
  verify(proofs: PageProof[], finish?: string, reveal?: true, learnHeadingSize?: SizeDirection, learnEntrance?: true,
    learnLookup?: LookupSuggestion):
    Promise<boolean | { experience: HeadingSizeExperience; source?: HeadingSizeSample }
      | { entrance?: ScopedEntrance; lookup?: ScopedLookup }>;
  trackScroll(id?: number): void;
  clear(invalidate?: boolean): void;
  open?(destination: PageDestination, signal: AbortSignal): Promise<boolean>;
}

export type SharedExperienceOutcome = 'received' | 'used' | 'matched';

export interface SessionOptions {
  choose(input: GuideRequest, signal: AbortSignal, webSearch?: WebSearchContext, experience?: readonly ExperienceHint[]):
    Promise<Decision | { kind: 'webSources'; results: VerifiedDestination[] }>;
  useNativeSearch?: boolean;
  report(status: GuideStatus): void;
  highlight?(event: HighlightDiagnostic, site: string, call: number): void;
  used?: number;
  saveUsed?(used: number): Promise<void>;
  progress?: GuideProgress;
  saveProgress?(progress: GuideProgress): void;
  entranceExperience?: {
    recall(site: string): Promise<ScopedEntrance[]>;
    save(entry: ScopedEntrance): Promise<void>;
    recallLookups?(site: string, goal: string): Promise<ScopedLookup[]>;
    saveLookup?(entry: ScopedLookup): Promise<void>;
    recordShared?(id: string, outcome: SharedExperienceOutcome): void;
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
  let halted: { kind: 'asking' | 'paused'; text: string } | undefined;
  let completed = false;
  let webResults = options.progress?.webSources ?? [];
  let answer = options.progress?.answer;
  let requirements = options.progress?.requirements ?? [];
  const confirmed = new Set(options.progress?.confirmed);
  const pointed = new Set(options.progress?.pointed);
  // 网页证明引用当前观察的编号。换到新页面后重新取证。
  const proofs = new Map<number, PageProof>();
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

  function halt(kind: 'asking' | 'paused', text: string) {
    page?.clear(true);
    shown = undefined;
    halted = { kind, text };
    options.report(halted);
  }

  function acceptNavigation(trigger: Interruption) {
    // 结束本轮后，普通点击和页面更新不重启模型。真正到达下一页时可以继续核对。
    if (trigger === 'navigation' && halted?.kind === 'paused') halted = undefined;
  }

  function hasConflictingTargets(result: Decision): boolean {
    const targets = new Map<number, number>();
    for (const { index, targetId } of result.proofs ?? []) {
      if (requirements[index]?.source !== 'point' || pointed.has(index) || targetId === undefined) continue;
      const first = targets.get(index);
      if (first !== undefined && first !== targetId) return true;
      targets.set(index, targetId);
    }
    const onlyTarget = targets.get(0);
    return requirements.length === 1 && onlyTarget !== undefined
      && result.kind === 'highlight' && result.targetId !== onlyTarget;
  }

  // 先让网页复核，再决定展示完成提示、逐个标出入口，还是请用户确认。
  async function presentVerifiedResult(view: GuidePage, current: () => boolean, reveal = false,
    lookup?: LookupSuggestion, sharedMatch?: string) {
    const userIndex = requirements.findIndex((item, index) =>
      (item.source === 'user' || arrivalConfirmation?.index === index) && !confirmed.has(index));
    const unshown = [...proofs.entries()].flatMap(([index, proof]) => proof.source === 'point' ? [{ index, proof }] : []);
    const [nextPoint] = unshown;
    const morePoints = new Set(unshown.map(item => item.proof.targetId)).size > 1;
    const needsConfirmation = userIndex >= 0 || morePoints;
    const text = '已完成。' + requirements.map((item, index) => item.result.replace(/[。！？.!?]+$/, '')
      + (item.source === 'user' || arrivalConfirmation?.index === index ? '（由你确认）' : '')).join('，') + '。';
    const headingExperience = !needsConfirmation && !answer && requirements.length === 1 && requirements[0].source === 'page'
      ? options.headingExperience : undefined;
    const learnEntrance = !needsConfirmation && !answer && requirements.length === 1 && !!nextPoint && options.entranceExperience;
    const checks = [...proofs.values()];
    let verification: Awaited<ReturnType<GuidePage['verify']>>;
    if (headingExperience) {
      verification = await view.verify(checks, text, undefined, headingExperience.direction);
    } else if (learnEntrance) {
      verification = await view.verify(checks, text, reveal ? true : undefined, undefined, true, lookup);
    } else {
      verification = await view.verify(checks, needsConfirmation ? undefined : text, ...(reveal && nextPoint ? [true as const] : []));
    }
    if (!verification || !current()) return false;
    if (!needsConfirmation) {
      completed = true;
      if (typeof verification === 'object') {
        if ('experience' in verification) {
          void headingExperience?.save(verification.experience, directHeadingGoal ? verification.source : undefined).catch(() => {});
        } else {
          if (verification.entrance) void options.entranceExperience?.save(verification.entrance).catch(() => {});
          if (verification.lookup) void options.entranceExperience?.saveLookup?.(verification.lookup).catch(() => {});
        }
      }
      if (sharedMatch) options.entranceExperience?.recordShared?.(sharedMatch, 'matched');
      options.report({ kind: 'complete', text });
      return true;
    }
    if (nextPoint) {
      const { index, proof } = nextPoint;
      const scopeIds = proof.checks.filter(check => check.field === 'label' && check.id !== proof.targetId).map(check => check.id);
      if (!await view.apply({ kind: 'highlight', targetId: proof.targetId, instruction: requirements[index].result,
        ...(scopeIds.length ? { scopeIds } : {}), ...(reveal ? { reveal: true } : {}) }) || !current()) {
        return false;
      }
      markPointed(proof.targetId);
      if (morePoints) {
        pending = { index, source: 'point' };
        options.report({ kind: 'confirm', ...pending, result: requirements[index].result, text: '已标出一个入口。' });
        return true;
      }
    } else view.clear();
    shown = undefined;
    pending = { index: userIndex, source: 'user' };
    const verified = requirements.filter((item, index) => item.source !== 'user' && index !== arrivalConfirmation?.index)
      .map(item => item.result.replace(/[。！？.!?]+$/, ''));
    const progress = verified.length ? `已核对网页结果，${verified.join('，')}。` : '';
    const result = arrivalConfirmation?.index === userIndex ? arrivalConfirmation.text : requirements[userIndex].result;
    options.report({ kind: 'confirm', ...pending, result, text: progress + '请确认下面这项结果。' });
    return true;
  }

  async function refresh(reason: 'user' | 'soft' | 'lost') {
    if (!page || completed || pausedByUser || halted || ((pending || confirming) && reason === 'soft')) return;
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
    if (used >= guideRequestLimit) {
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
    if (!shown) options.report({ kind: 'reading', text: '正在查看当前页面…' });

    try {
      let snapshot = await targetPage.snapshot(reason === 'user', goal);
      const reads: ReadResult[] = [];
      const queried = new Set<string>();
      const evidence = new Map(snapshot.nodes.map(node => [node.id, node]));
      // 只有用户开始或推进引导时才移动视口，后台复查沿用用户当前的位置。
      const canReveal = (proof: PageProof) => reason === 'user' && proof.source === 'point';
      const verifyObservedProof = (proof: PageProof) => canReveal(proof)
        ? targetPage.verify([proof], undefined, true) : targetPage.verify([proof]);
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

      let recalledCount = 0;
      let sharedLookup: EntranceRecall['sharedLookup'];
      let recalledLookups: ScopedLookup[] = [];
      const usedSharedLookups = new Set<string>();

      function acceptLookup(match: EntranceRecall['sharedLookup']) {
        sharedLookup = match;
        if (!match || usedSharedLookups.has(match.id)) return;
        usedSharedLookups.add(match.id);
        options.entranceExperience?.recordShared?.(match.id, 'used');
      }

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
          recalledCount = recalled.reads.length;
          // 现场不足以绑定控件时，保留还可能适用的提示。被现场证伪的经验已由页面脚本剔除。
          if (adaptive && !recalledCount && !changedSize) localHints = headingSizeHints(recalled.possible);
        }
      }
      if (reason !== 'soft' && !experience && !answer && options.entranceExperience && targetPage.recallEntrances) {
        const [entries, lookups] = await Promise.all([
          options.entranceExperience.recall(snapshot.site).catch(() => []),
          options.entranceExperience.recallLookups?.(snapshot.site, goal).catch(() => []) ?? [],
        ]);
        if (!current()) return;
        recalledLookups = lookups;
        if (entries.length || lookups.length) {
          const allowRepeat = !used && !options.progress && !requirements.length && !options.useNativeSearch;
          const { reads: matches, completed: repeated, refresh: needsSnapshot, sharedLookup: recalledLookup } =
            await targetPage.recallEntrances(entries, lookups, allowRepeat || undefined);
          if (!current()) return;
          if (repeated) {
            completed = true;
            options.highlight?.({ targetId: repeated.targetId, phase: 'finish', outcome: 'shown' }, snapshot.site, used);
            options.report({ kind: 'complete', text: repeated.text });
            return;
          }
          if (needsSnapshot) {
            // 快速定位可能已经滚动页面。回退时用新视口和编号请求模型。
            snapshot = await targetPage.snapshot(true, goal);
            if (!current()) return;
            evidence.clear();
            for (const node of snapshot.nodes) evidence.set(node.id, node);
          }
          addReads(matches);
          recalledCount = matches.length;
          acceptLookup(recalledLookup);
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
        reads.length = 0;
        recalledCount = 0;
        sharedLookup = undefined;
        localHints = undefined;
        queried.clear();
        evidence.clear();
        proofs.clear();
        for (const node of snapshot.nodes) evidence.set(node.id, node);
        if (rejectedTarget !== undefined && recalledLookups.length && current() && targetPage.recallEntrances) {
          const recalled = await targetPage.recallEntrances([], recalledLookups);
          if (!current()) return;
          addReads(recalled.reads);
          recalledCount = recalled.reads.length;
          acceptLookup(recalled.sharedLookup);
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
          // 只有新任务的第一条模型请求可以联网。重试沿用普通指引。
          const canSearch = options.useNativeSearch === true && used === 0 && reason === 'user';
          const finishOnly = finishWithKnownEvidence || lastRequest();
          const call = ++used;
          await options.saveUsed?.(used);
          signal.throwIfAborted();
          const request = { ...input, reads: [...reads], finishOnly, ...(correction ? {
            feedback: [input.feedback?.slice(0, 499 - correction.length), correction].filter(Boolean).join('\n'),
          } : {}) };
          const webSearch = options.useNativeSearch || webResults.length ? { available: canSearch, results: webResults } : undefined;
          const result = localHints?.length ? await options.choose(request, signal, webSearch, localHints)
            : webSearch ? await options.choose(request, signal, webSearch) : await options.choose(request, signal);
          return { result, finishOnly, call };
        }
        try {
          return await send();
        } catch (error) {
          if (!current() || error instanceof GuideSearchError || finishWithKnownEvidence
            || runningRound.retried || used >= guideRequestLimit) throw error;
          runningRound.retried = true;
          if (!(error instanceof RejectedGuideDecision)) return await send();

          let correction = decisionCorrection(error.rejection);
          // 补看是浏览器本地的只读操作。最后一次模型请求仍然只用已有证据。
          if (!lastRequest()) {
            const queries = newQueries(recoveryQueries(error.rejection, input, evidence));
            if (queries.length) {
              const results = await readQueries(queries);
              signal.throwIfAborted();
              correction += results?.some(result => result.status === 'ok' && result.nodes.length)
                ? ' 扩展已补看当前页面，请核对新出现的候选及其所属区域。'
                : ' 本地补看未找到候选。请用已有线索给出一步，或说明当前缺什么。';
            }
          }
          return await send(correction);
        }
      }

      while (current() && runningRound.judgments < maxJudgments && used < guideRequestLimit) {
        runningRound.judgments++;
        const confirmationHint = arrivalConfirmation
          ? '侧栏会在核验到达目的页后请用户确认当前所选对象。若已有实际选择线索，目的页也显示对应对象，请提交到达证明，由侧栏确认。'
          : undefined;
        const { result, finishOnly, call } = await decide({ goal, page: snapshot, previous: shown, recentAction,
          ...(recentClick === undefined ? {} : { recentClick }),
          feedback: feedback && confirmationHint ? feedback + '\n' + confirmationHint : feedback ?? confirmationHint,
          userAnswer: answer, requirements, reviewRequirements: reviewRequirements ? true : undefined });
        function skipHighlight(outcome: HighlightOutcome) {
          if (result.kind === 'highlight') options.highlight?.({ targetId: result.targetId, phase: 'next', outcome }, snapshot.site, call);
        }
        if (!current()) { skipHighlight('stale-decision'); return; }
        if (result.kind === 'webSources') {
          webResults = result.results;
          saveProgress();
          feedback = webResults.length
            ? '搜索来源已返回。选择与目标具体功能匹配的官方入口或说明页。仅域名或主题相似不足以开页。当前页与来源都无匹配时，说明未找到。'
            : '这次公开搜索没有取得结果。若当前页有入口则继续，否则说明未找到。';
          options.report({ kind: 'reading', text: webResults.length ? '正在核对搜索结果…' : '正在查看当前页面…' });
          continue;
        }
        if (result.requirements && acceptsRequirements(goal, result.requirements, requirements, reviewRequirements)) {
          requirements = result.requirements;
          // 已指过入口不能当作到达证明。条件变化后重新核对现场。
          for (const index of pointed) {
            if (requirements[index]?.source !== 'point') pointed.delete(index);
          }
          proofs.clear();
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
            if (await targetPage.open(destination, signal).catch(() => false)) {
              // 丢掉等开页时排队的旧文档更新。目的页由浏览器重新接入。
              if (current()) softPending = false;
              if (confirmation) {
                arrivalConfirmation = { index: result.index, text: confirmation };
                confirmed.delete(result.index);
                saveProgress();
              }
              return;
            }
            if (!current()) return;
          }
          if (finishOnly) break;
          await reread('当前已打开该入口，或这次无法打开。根据眼前的页面继续指引，不要再次请求同一入口。');
          continue;
        }
        if (hasConflictingTargets(result)) {
          skipHighlight('conflicting-proof');
          if (finishOnly) break;
          await reread('同一入口的完成证明指向多个控件。请核对唯一的最终控件，把所属对象放在同一条证明的 checks 中。');
          continue;
        }
        const pageRequirements = requirements.filter((item, index) => item.source !== 'user' && !pointed.has(index));
        const submitted = new Set<number>();
        for (const { index, checks, targetId } of result.proofs ?? []) {
          const requirement = requirements[index];
          const source = requirement?.source;
          if (pointed.has(index) || !checks.every(check => evidence.has(check.id))) continue;
          const proof = source === 'page' || source === 'arrival' || source === 'disclosure' ? { source, checks,
            ...(source === 'arrival' && requestsEditorArrival(requirement.quote) ? { editor: true as const } : {}) }
            : source === 'point' && targetId !== undefined && evidence.has(targetId) ? { source, checks, targetId } as const : undefined;
          if (!proof) continue;
          submitted.add(index);
          // 单项任务由收尾请求核对一次；组合任务先积累当前轮已复查的证据。
          if (pageRequirements.length === 1 || await verifyObservedProof(proof)) proofs.set(index, proof);
          if (!current()) { skipHighlight('stale-decision'); return; }
        }
        // 已有一部分通过时先核对缺项。用户点选后已经到达目的页，也给可能重复的指引一次复核机会。
        const checkBeforeHighlight = result.kind === 'highlight' && recentClick && !shown
          && pageRequirements.every(item => item.source !== 'point')
          && [...proofs.values()].some(proof => proof.source === 'arrival');
        if (!finishOnly && !followedUpOnProofs && (result.kind === 'keep' || checkBeforeHighlight)
          && proofs.size > 0 && proofs.size < pageRequirements.length) {
          skipHighlight('checking-proof-first');
          followedUpOnProofs = true;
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
          const passed = [...proofs.keys()].sort((first, second) => first - second);
          const missing = requirements.flatMap((item, index) => pageRequirements.includes(item) && !proofs.has(index) ? [index] : []);
          feedback = `当前已通过下标 ${passed.join('、') || '无'}，待核对下标 ${missing.join('、')}。`
            + (reviewRequirements ? '无需归并时，优先处理待核对项。'
              : '先用当前页面和实际点击核对待核对项。有证据就补交证明，缺线索先补看。确认仍需操作时再指路。');
          if (!shown) options.report({ kind: 'reading', text: '正在核对剩余条件…' });
          continue;
        }
        if (requirements.length && proofs.size === pageRequirements.length) {
          skipHighlight('checking-proof-first');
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
          if (await presentVerifiedResult(targetPage, current, [...proofs.values()].some(canReveal), lookup, match) || !current()) return;
          const point = [...proofs.values()].find(proof => proof.source === 'point');
          if (point?.source === 'point') unverifiedTarget = evidence.get(point.targetId)?.label;
          // 现场变化后重新取证，上一份输出里的编号不再是最新证据。
          if (finishOnly) break;
          await reread(point
            ? '入口完成证据未通过。请复查目标是否可见可用。若有同名控件，请用 search 和 inspect 比较所属区域，再用 scopeId 指定实际包含目标的区域。'
            : pageRequirements.some(item => item.source === 'arrival' && requestsEditorArrival(item.quote))
              ? '到达证据未通过。打开编辑器要核对同一内容区的标题与 editable:true 的控件。权限提示、只读预览和其他区域的输入框都不能证明到达。'
              : pageRequirements.some(item => item.source === 'arrival')
              ? '到达证据未通过。请核对目标标题和同一区域内的控件或正文。文档定义需核对 term 及其对应说明均在视口内。'
              : undefined, Boolean(point), point?.targetId);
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
          if (reason === 'soft' && shown?.target && shown.target.id !== target?.id) {
            skipHighlight('kept-current-highlight');
            return;
          }
          if (!target) skipHighlight('missing-evidence');
          const applied = target && await targetPage.apply({ kind: 'highlight', targetId: result.targetId, instruction: result.instruction,
            ...(result.scopeId === undefined ? {} : { scopeIds: [result.scopeId] }),
            ...(reason === 'user' ? { reveal: true } : {}) });
          if (!current()) return;
          if (!applied) {
            if (target) unverifiedTarget = target.label;
            if (finishOnly) break;
            await reread('高亮目标或所属区域未通过核对。若有同名控件，使用最新的候选和 scopeId 核对目标所属区域。目标已经可见时继续核对当前入口。', true, target?.id);
            continue;
          }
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
        // 这次收尾复查超时或返回无效时，保留已经核对通过的蓝框。
        if (reviewingPoint && shown?.target) return;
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
      cancel('user-pause');
      page?.clear(true);
      shown = undefined;
    },
    resume() {
      pausedByUser = false;
      if (halted) { options.report(halted); return; }
      return refresh('user');
    },
    attach(next: GuidePage) {
      page?.clear();
      page = next;
      shown = undefined;
      if (halted && !pausedByUser) options.report(halted);
      return refresh('user');
    },
    invalidate(followedGuide = false, click?: RecentClick, trigger: Interruption = 'page-action') {
      acceptNavigation(trigger);
      if (pausedByUser) return;
      if (halted?.kind === 'asking') return;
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
      page?.clear();
      page = undefined;
      shown = undefined;
    },
    refresh,
    reply(value: string) {
      if (pausedByUser || halted?.kind !== 'asking') return;
      answer = value;
      recentAction = undefined;
      recentClick = undefined;
      requirements = [];
      confirmed.clear();
      pointed.clear();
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
      const settled = await presentVerifiedResult(targetPage, current, true).catch(() => false);
      if (!current()) return;
      confirming = false;
      if (!settled) await refresh('user');
    },
  };
}
