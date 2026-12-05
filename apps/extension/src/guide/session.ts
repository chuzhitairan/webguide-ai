import { acceptsRequirements, canReviewRequirements } from '../../../api/src/guide-protocol.js';
import type { Decision, EvidenceCheck, GuideRequest, Observation, PageDestination, ReadQuery, ReadResult, RecentClick, Requirement } from '../../../api/src/guide-protocol.js';
import type { VerifiedDestination } from '../../../api/src/experience-catalog.js';
import { GuideSearchError, RejectedGuideDecision } from './model-client.js';
import type { WebSearchContext } from './model-client.js';
import { GuideInterrupted } from './diagnostics.js';
import type { HighlightDiagnostic, HighlightOutcome, Interruption } from './diagnostics.js';

export type PageDecision = { kind: 'highlight'; targetId: number; instruction: string; scopeIds?: number[]; reveal?: true };
export type PageProof = { source: 'page' | 'arrival'; checks: EvidenceCheck[] }
  | { source: 'point'; checks: EvidenceCheck[]; targetId: number };
export type GuideResultSource = 'page' | 'user';
export type GuideStatus = {
  kind: 'reading' | 'guiding' | 'asking' | 'waiting' | 'paused';
  text: string;
  searchProblem?: boolean;
} | { kind: 'confirm'; text: string; index: number; result: string; source: 'user' | 'point' }
  | { kind: 'complete'; text: string; sources: GuideResultSource[] };

export type GuideProgress = { requirements: Requirement[]; confirmed: number[]; pointed?: number[]; answer?: string;
  recentAction?: string; recentClick?: RecentClick; arrivalConfirmation?: { index: number; text: string };
  webSources?: VerifiedDestination[] };

export interface GuidePage {
  snapshot(newRound: boolean): Promise<Observation>;
  read(queries: ReadQuery[]): Promise<ReadResult[]>;
  apply(decision: PageDecision): Promise<boolean>;
  verify(proofs: PageProof[], finish?: string, reveal?: true): Promise<boolean>;
  trackScroll(id?: number): void;
  clear(invalidate?: boolean): void;
  open?(destination: PageDestination, signal: AbortSignal): Promise<boolean>;
}

interface SessionOptions {
  choose(input: GuideRequest, signal: AbortSignal, webSearch?: WebSearchContext):
    Promise<Decision | { kind: 'webSources'; results: VerifiedDestination[] }>;
  useNativeSearch?: boolean;
  report(status: GuideStatus): void;
  highlight?(event: HighlightDiagnostic, site: string, call: number): void;
  used?: number;
  saveUsed?(used: number): Promise<void>;
  progress?: GuideProgress;
  saveProgress?(progress: GuideProgress): void;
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
  let round = { judgments: 0, elapsed: 0, retried: false };
  let used = options.used ?? 0;
  let shown: NonNullable<GuideRequest['previous']> | undefined;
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

  async function settle(view: GuidePage, current: () => boolean, reveal = false) {
    const userIndex = requirements.findIndex((item, index) =>
      (item.source === 'user' || arrivalConfirmation?.index === index) && !confirmed.has(index));
    const unshown = [...proofs.entries()].flatMap(([index, proof]) => proof.source === 'point' ? [{ index, proof }] : []);
    const [nextPoint] = unshown;
    const morePoints = new Set(unshown.map(item => item.proof.targetId)).size > 1;
    const verifyOnly = userIndex >= 0 || morePoints;
    const sources = requirements.map((item, index): GuideResultSource =>
      item.source === 'user' || arrivalConfirmation?.index === index ? 'user' : 'page');
    const text = '已完成。' + requirements.map((item, index) => item.result.replace(/[。！？.!?]+$/, '')
      + (sources[index] === 'user' ? '（由你确认）' : '')).join('，') + '。';
    if (!await view.verify([...proofs.values()], verifyOnly ? undefined : text, ...(reveal && nextPoint ? [true as const] : []))
      || !current()) return false;
    if (!verifyOnly) {
      completed = true;
      options.report({ kind: 'complete', text, sources: [...new Set(sources)] });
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
    let unverifiedTarget: string | undefined;
    const pauseMessage = () => unverifiedTarget
      ? `找到了候选入口「${unverifiedTarget}」，但未能核对它的位置。可以调整页面后继续。`
      : noEvidence;
    if (!shown) options.report({ kind: 'reading', text: '正在查看当前页面…' });

    async function decide(input: Omit<GuideRequest, 'finishOnly'>) {
      async function send(correction?: string) {
        signal.throwIfAborted();
        if (used >= guideRequestLimit) throw new Error('本次引导已用完调用额度。');
        // 只有新任务的第一条模型请求可以联网。网络重试沿用普通指引。
        const canSearch = options.useNativeSearch === true && used === 0 && reason === 'user';
        const call = ++used;
        // 重试也占一次额度。最后一次请求必须用手头的证据给出可交付的判断。
        const finishOnly = finishWithKnownEvidence || runningRound.judgments === maxJudgments || used === guideRequestLimit;
        await options.saveUsed?.(used);
        signal.throwIfAborted();
        const request = { ...input, finishOnly, ...(correction ? {
          feedback: [input.feedback, correction].filter(Boolean).join('\n'),
        } : {}) };
        const result = options.useNativeSearch || webResults.length
          ? await options.choose(request, signal, { available: canSearch, results: webResults })
          : await options.choose(request, signal);
        return { result, finishOnly, call };
      }
      try {
        return await send();
      } catch (error) {
        if (signal.aborted || error instanceof GuideSearchError || finishWithKnownEvidence || runningRound.retried || used >= guideRequestLimit) throw error;
        runningRound.retried = true;
        return await send(error instanceof RejectedGuideDecision
          ? '上次决定未通过核对。请重新给出协议规定的一步，使用 kind 字段和本轮有效编号。requirements 为空时要在同一回复给出完整的终点条件。'
          : undefined);
      }
    }

    try {
      let snapshot = await targetPage.snapshot(reason === 'user');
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

      async function readQueries(queries: ReadQuery[]) {
        const results = await targetPage.read(queries);
        if (!current()) return;
        reads.push(...results);
        for (const item of results) for (const node of item.nodes) evidence.set(node.id, node);
        return results;
      }

      async function reread(hint = '目标或完成证据在当前页面未通过核对。请补看，或说明还缺少什么。', repeatReads = false) {
        const queries = repeatReads ? reads.map(read => read.query) : [];
        snapshot = await targetPage.snapshot(false);
        reads.length = 0;
        queried.clear();
        evidence.clear();
        proofs.clear();
        for (const node of snapshot.nodes) evidence.set(node.id, node);
        // 高亮复核需要刚找到的候选。重新执行这些查询，让模型能引用仍然有效的编号。
        if (queries.length && current()) {
          for (const query of queries) queried.add(queryKey(query));
          await readQueries(queries);
        }
        feedback = hint;
      }

      while (current() && runningRound.judgments < maxJudgments && used < guideRequestLimit) {
        runningRound.judgments++;
        const confirmationHint = arrivalConfirmation
          ? '侧栏会在核验到达目的页后请用户确认当前所选对象。若已有实际选择线索，目的页也显示对应对象，请提交到达证明，由侧栏确认。'
          : undefined;
        const { result, finishOnly, call } = await decide({ goal, page: snapshot, reads: [...reads], previous: shown, recentAction,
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
        const pageRequirements = requirements.filter((item, index) =>
          item.source === 'page' || item.source === 'arrival' || (item.source === 'point' && !pointed.has(index)));
        const submitted = new Set<number>();
        for (const { index, checks, targetId } of result.proofs ?? []) {
          const source = requirements[index]?.source;
          if (pointed.has(index) || !checks.every(check => evidence.has(check.id))) continue;
          const proof = source === 'page' || source === 'arrival' ? { source, checks } as const
            : source === 'point' && targetId !== undefined && evidence.has(targetId) ? { source, checks, targetId } as const : undefined;
          if (!proof) continue;
          submitted.add(index);
          // 单项任务由收尾请求核对一次；组合任务先积累当前轮已复查的证据。
          if (pageRequirements.length === 1 || await verifyObservedProof(proof)) proofs.set(index, proof);
          if (!current()) { skipHighlight('stale-decision'); return; }
        }
        // 已有一部分通过时先核对缺项。用户点选后已经到达目的页，也给可能重复的指引一次复核机会。
        const checkBeforeHighlight = result.kind === 'highlight' && recentClick && !shown
          && pageRequirements.every(item => item.source === 'page' || item.source === 'arrival')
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
          if (await settle(targetPage, current, [...proofs.values()].some(canReveal)) || !current()) return;
          const point = [...proofs.values()].find(proof => proof.source === 'point');
          if (point?.source === 'point') unverifiedTarget = evidence.get(point.targetId)?.label;
          // 现场变化后重新取证，上一份输出里的编号不再是最新证据。
          if (finishOnly) break;
          await reread(point
            ? '入口完成证据未通过。请复查目标是否可见可用。若有同名控件，请用 search 和 inspect 比较所属区域，再用 scopeId 指定实际包含目标的区域。'
            : pageRequirements.some(item => item.source === 'arrival')
              ? '到达证据未通过。请核对目标界面的标题或区域名称，以及同一区域内另一个可用控件或可读正文。'
              : undefined, Boolean(point));
          continue;
        }
        if (result.kind === 'observe' && !finishOnly) {
          const fresh = result.queries.filter(query => {
            const key = queryKey(query);
            if (queried.has(key)) return false;
            queried.add(key);
            return true;
          });
          if (!fresh.length) {
            finishWithKnownEvidence = true;
            feedback = '本轮已经执行过这些补看。请根据现有线索给出一步；需要用户选方向时用 ask，无法推进时用 blocked。';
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
            await reread('高亮目标或所属区域未通过核对。若有同名控件，使用最新的候选和 scopeId 核对目标所属区域。目标已经可见时继续核对当前入口。', true);
            continue;
          }
          if ([...proofs.values()].some(proof => proof.source === 'point' && proof.targetId === result.targetId)) {
            markPointed(result.targetId);
          }
          shown = { instruction: result.instruction, target };
          rememberAction();
          options.report({ kind: 'guiding', text: result.instruction });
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
      const settled = await settle(targetPage, current, true).catch(() => false);
      if (!current()) return;
      confirming = false;
      if (!settled) await refresh('user');
    },
  };
}
