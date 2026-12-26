/**
 * 引导主循环调用模型前的经验优先召回管线，按优先级对四类本机与共享历史经验执行页面现场核验。
 *
 * 协作关系：`session.ts` → 本模块 → `navigation-trace.ts`、`interaction-experience.ts`、`experience-map.ts`、`GuidePage`
 * 核心职责：
 * 1. 跨页多跳接续（`startNavigation`/`resumeNavigation`）：核对新页到达指纹并最多等待 4 秒渲染标题，匹配后高亮下一跳或衔接终页交互步骤。
 * 2. 同页与共享交互召回（`recallInteraction`）：拉取本机及共享多步路线，唯一命中直接高亮或完成，多候选时提供带 `routeId` 的预读供模型筛选。
 * 3. 字号与入口查词召回（`collect`）：按 `text`/`map`/`fast`/`adaptive` 模式复核标题字号，再依次尝试本机快捷定位与并发入口/查词预读并在滚屏后刷新快照。
 * 4. 状态同步与结果回传：暴露 `attach`/`acted`/`changedRoute`/`pause`/`detach`/`choose`/`reportCompletion`，及时取消定时器并上报共享经验核验结果。
 * 约束边界：历史经验仅作候选，所有步骤均须经当前页面 DOM（页面文档结构）实时核验；每步异步后检查 `current()` 守卫，暂停、路由变更或 4 秒超时即清除挂起路线。
 */
import type { Observation, ReadResult, RecentClick } from '@webguide/shared/guide-protocol';
import type { ExperienceHint } from '@webguide/shared/experience-catalog';
import type { NavigationCompletion, SharedNavigation } from '@webguide/shared/shared-lookup';
import { headingSizeHints, isDirectHeadingSizeGoal } from './experience-map.js';
import type { ScopedLookup } from './experience-map.js';
import { interactionKeys, matchesNavigation, verifiedNavigation } from './interaction-experience.js';
import type { InteractionExperience, NavigationClick, NavigationRecallStep } from './interaction-experience.js';
import { createNavigationTrace } from './navigation-trace.js';
import type { GuideDocument } from './navigation-trace.js';
import type { EntranceRecall, InteractionFinish, InteractionRecall } from './page-messages.js';
import type { GuidePage, SessionOptions } from './session.js';
import type { Interruption } from './diagnostics.js';

type Route = { from: string; hops: NavigationRecallStep[]; steps: InteractionExperience['steps'];
  sharedId?: string; completion?: NavigationCompletion; deadline?: number };
type RecallOutcome =
  | { kind: 'highlight'; step: NonNullable<InteractionRecall['shown']> }
  | { kind: 'complete'; text: string }
  | { kind: 'waiting'; started: boolean }
  | { kind: 'cancelled' };

// 经验可以核对现场并找到下一步。由会话采纳结果和展示状态。
export function createSessionRecall(goal: string, options: SessionOptions, requestRefresh: () => void) {
  const { interactionExperience, entranceExperience, headingExperience, useNativeSearch } = options;
  const directHeadingGoal = isDirectHeadingSizeGoal(goal);
  const navigation = createNavigationTrace(Boolean(interactionExperience && !options.resumed && !options.progress), options.verifiedArrival);
  let tryingInteraction = Boolean(interactionExperience && !options.resumed && !options.progress && !useNativeSearch);
  let recalledInteraction = false;
  let sharedInteraction: { id: string; completed: boolean; finish?: InteractionFinish } | undefined;
  let route: Route | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let usedFastHighlight = false;

  function cancelWait() {
    clearTimeout(retry);
    retry = undefined;
  }

  function clearRoute() {
    cancelWait();
    route = undefined;
  }

  async function collect(input: { page: GuidePage; observation: Observation; reason: 'user' | 'soft' | 'lost';
    current: () => boolean; usedModel: boolean; hasAnswer: boolean; hasRequirements: boolean;
    shown: boolean; recentClick?: RecentClick }) {
    const { page, reason, current, usedModel, hasAnswer, hasRequirements } = input;
    let snapshot = input.observation;
    const reads: ReadResult[] = [];
    const routes = new Map<number, string>();
    let lookups: ScopedLookup[] = [];
    let sharedLookup: EntranceRecall['sharedLookup'];
    let hints: ExperienceHint[] | undefined;
    let refreshed = false;
    const result = (outcome?: RecallOutcome) => ({ outcome, snapshot, reads, routes, lookups, sharedLookup, hints, refreshed });
    const highlight = (step: NonNullable<InteractionRecall['shown']>): RecallOutcome => ({ kind: 'highlight', step });
    const cancelled = { kind: 'cancelled' } as const;
    const document = navigation.document();

    async function startNavigation(hops: NavigationRecallStep[], steps: InteractionExperience['steps'], shared?: SharedNavigation) {
      if (!document || !page.recallNavigation || !current()) return;
      const link = await page.recallNavigation(hops[0]).catch(() => false as const);
      if (!link || typeof link !== 'object' || !current()) return;
      route = { from: document.id, hops, steps, sharedId: shared?.id, completion: shared?.completion };
      if (shared) options.markExperienceUsed?.(shared.id);
      tryingInteraction = false;
      return highlight(link);
    }

    async function resumeNavigation() {
      const arrival = navigation.lastArrival();
      const active = route;
      if (!arrival || !active || arrival.source.id !== active.from || !document || document.id === active.from) return;
      const deadline = active.deadline ??= Date.now() + 4_000;
      const [expected, ...remaining] = active.hops;
      const arrivedBy = await verifiedNavigation(arrival.click, snapshot.title, arrival.address);
      const arrivedCorrectly = await matchesNavigation(expected, arrivedBy);
      if (!current()) return cancelled;
      // 正文未到位时，标签页的标题可能还只是站名。此时给页面一次短暂的加载机会。
      const headingConfirmed = snapshot.nodes.some(node => node.role === 'heading' && node.label === snapshot.title);
      let awaiting = !headingConfirmed;
      let mismatch = Boolean(arrivedBy && headingConfirmed && !arrivedCorrectly);
      if (arrivedCorrectly) {
        awaiting = false;
        if (remaining.length) {
          const link = await page.recallNavigation?.(remaining[0]).catch(() => false as const);
          if (!current()) return cancelled;
          if (link && typeof link === 'object') {
            clearRoute();
            route = { ...active, from: document.id, hops: remaining, deadline: undefined };
            return highlight(link);
          }
          awaiting = link === 'missing';
          mismatch = awaiting || link === 'mismatch';
        } else if (page.recallInteraction) {
          const keys = await interactionKeys(document.address, goal);
          if (!current()) return cancelled;
          if (keys) {
            const recalled = await page.recallInteraction([{ ...keys, site: snapshot.site, steps: active.steps }])
              .catch(() => ({} as InteractionRecall));
            if (!current()) return cancelled;
            if (recalled.shown) {
              clearRoute();
              tryingInteraction = true;
              recalledInteraction = true;
              if (active.sharedId) sharedInteraction = { id: active.sharedId, completed: false,
                ...(active.completion ? { finish: { address: document.address, titleKey: expected.titleKey,
                  step: active.steps[0], completion: active.completion } } : {}) };
              return highlight(recalled.shown);
            }
            awaiting = recalled.awaitingControl === true;
            mismatch = awaiting || recalled.replayMismatch === true;
          }
        }
      }
      if (awaiting && Date.now() < deadline) {
        const started = retry === undefined;
        if (started) retry = setTimeout(() => {
          retry = undefined;
          requestRefresh();
        }, Math.max(0, deadline - Date.now()));
        return { kind: 'waiting', started } as const;
      }
      if (active.sharedId && mismatch) options.reportExperienceOutcome?.(active.sharedId, 'mismatch');
      clearRoute();
    }

    async function recallInteraction() {
      if (reason !== 'user' || !tryingInteraction || !page.recallInteraction || !interactionExperience) return;
      const entries = recalledInteraction ? undefined : await interactionExperience.recall(snapshot.site).catch(() => []);
      if (!current()) return cancelled;
      let cachedKeys: Awaited<ReturnType<typeof interactionKeys>> | undefined;
      let keysLoaded = false;
      async function getKeys() {
        if (!keysLoaded && document) {
          keysLoaded = true;
          cachedKeys = await interactionKeys(document.address, goal);
        }
        return cachedKeys;
      }
      let hasLocalNavigation = false;
      if (entries?.some(entry => entry.navigation?.length) && document && page.recallNavigation) {
        const keys = await getKeys();
        if (!current()) return cancelled;
        const matching = entries.filter(entry => keys && (entry.key === keys.key || entry.aliases?.includes(keys.key)));
        hasLocalNavigation = matching.some(entry => entry.navigation?.length);
        const [localRoute] = matching;
        if (matching.length === 1 && localRoute?.navigation?.length) {
          const started = await startNavigation(localRoute.navigation, localRoute.steps);
          if (started) return started;
        }
        if (!current()) return cancelled;
      }
      let recalled: InteractionRecall = {};
      if (entries === undefined && sharedInteraction?.finish && !usedModel) {
        recalled = await page.recallInteraction(undefined, undefined, sharedInteraction.finish).catch(() => ({}));
      } else if (entries?.length !== 0) {
        recalled = await page.recallInteraction(entries).catch(() => ({}));
      }
      if (!current()) return cancelled;
      if (recalled.finished && sharedInteraction) {
        options.reportExperienceOutcome?.(sharedInteraction.id, 'matched');
        return { kind: 'complete', text: recalled.finished } as const;
      }
      recalledInteraction = true;
      if (entries && !recalled.shown && !hasLocalNavigation && document && page.recallNavigation
        && interactionExperience.recallSharedNavigation) {
        const shared = await interactionExperience.recallSharedNavigation(snapshot.site).catch(() => []);
        if (!current()) return cancelled;
        const keys = shared.length ? await getKeys() : undefined;
        if (!current()) return cancelled;
        const matching = shared.filter(candidate => candidate.key === keys?.key);
        if (matching.length === 1) {
          const [matchedRoute] = matching;
          const started = await startNavigation(matchedRoute.navigation, matchedRoute.steps, matchedRoute);
          if (!current()) return cancelled;
          if (started) return started;
        }
      }
      if (entries && !recalled.shown && interactionExperience.recallShared) {
        // 本机候选可能只与目标共用第一步，也保留能在现场核对的共享分支。
        const shared = await interactionExperience.recallShared(snapshot.site).catch(() => []);
        if (!current()) return cancelled;
        if (shared.length) recalled = await page.recallInteraction(entries, shared).catch(() => recalled);
        if (!current()) return cancelled;
      }
      if (recalled.shown) return highlight(recalled.shown);
      for (const { routeId, sharedId } of recalled.sharedRoutes ?? []) routes.set(routeId, sharedId);
      if (sharedInteraction) {
        if (recalled.replayCompleted) sharedInteraction.completed = true;
        else {
          if (recalled.replayMismatch) options.reportExperienceOutcome?.(sharedInteraction.id, 'mismatch');
          sharedInteraction = undefined;
        }
      }
      if (recalled.reads) reads.push(...recalled.reads);
      tryingInteraction = false;
    }

    const navigationResult = await resumeNavigation();
    if (navigationResult) return result(navigationResult);
    if (!current()) return result(cancelled);
    const interactionResult = await recallInteraction();
    if (interactionResult) return result(interactionResult);
    if (!current()) return result(cancelled);

    if (reason === 'user' && headingExperience && !hasAnswer) {
      const entries = await headingExperience.recall(snapshot.site, headingExperience.direction).catch(() => []);
      if (!current()) return result(cancelled);
      if (headingExperience.mode === 'text') hints = headingSizeHints(entries);
      else if (entries.length && page.recall) {
        const adaptive = headingExperience.mode === 'adaptive';
        const changedSize = snapshot.nodes.some(({ fontSize }) => fontSize?.beforeActionPx !== undefined
          && fontSize.beforeActionPx !== fontSize.currentPx);
        const show = (adaptive || (headingExperience.mode === 'fast' && !usedModel && !input.recentClick))
          && directHeadingGoal && !usedFastHighlight && !input.shown && !changedSize && !useNativeSearch;
        const recalled = await page.recall(entries, show || undefined);
        if (!current()) return result(cancelled);
        if (recalled.shown) {
          usedFastHighlight = true;
          return result(highlight(recalled.shown));
        }
        reads.push(...recalled.reads);
        if (adaptive && !recalled.reads.length && !changedSize) hints = headingSizeHints(recalled.possible);
      }
    }
    if (reason !== 'soft' && !headingExperience && !hasAnswer && entranceExperience && page.recallEntrances) {
      async function finishOrRefresh(recalled: EntranceRecall): Promise<RecallOutcome | undefined> {
        if (!current()) return cancelled;
        if (recalled.completed) return { kind: 'complete', text: recalled.completed };
        if (recalled.refresh) {
          // 快速定位可能滚动过页面，换用新视口中的编号。
          snapshot = await page.snapshot(true, goal);
          if (!current()) return cancelled;
          refreshed = true;
          reads.length = 0;
          routes.clear();
        }
      }
      const allowRepeat = !usedModel && !options.progress && !hasRequirements && !useNativeSearch;
      if (allowRepeat && entranceExperience.recallLocal) {
        const local = await entranceExperience.recallLocal(snapshot.site).catch(() => []);
        if (!current()) return result(cancelled);
        const repeatedEntries = local.filter(entry => entry.repeats?.length);
        if (repeatedEntries.length) {
          const outcome = await finishOrRefresh(await page.recallEntrances(repeatedEntries, [], true));
          if (outcome) return result(outcome);
        }
      }
      const [entries, searchClues] = await Promise.all([
        entranceExperience.recall(snapshot.site).catch(() => []),
        entranceExperience.recallLookups?.(snapshot.site, goal).catch(() => []) ?? [],
      ]);
      if (!current()) return result(cancelled);
      lookups = searchClues;
      if (entries.length || lookups.length) {
        const recalled = await page.recallEntrances(entries, lookups, (allowRepeat && !entranceExperience.recallLocal) || undefined);
        const outcome = await finishOrRefresh(recalled);
        if (outcome) return result(outcome);
        reads.push(...recalled.reads);
        sharedLookup = recalled.sharedLookup;
      }
    }
    return result();
  }

  return {
    navigation, collect,
    get active() { return tryingInteraction; },
    get waiting() { return retry !== undefined; },
    attach(document?: GuideDocument) { if (!navigation.attach(document)) clearRoute(); },
    acted(click?: NavigationClick, followedGuide = false) {
      navigation.acted(click, followedGuide);
      if (route?.deadline !== undefined) clearRoute();
      if (sharedInteraction?.completed) sharedInteraction = undefined;
    },
    changedRoute() { navigation.clearPending(); clearRoute(); },
    pause() { sharedInteraction = undefined; navigation.clearPending(); clearRoute(); },
    detach(trigger: Interruption) {
      tryingInteraction = false;
      sharedInteraction = undefined;
      cancelWait();
      if (trigger !== 'navigation' && trigger !== 'connection-lost') {
        navigation.discard();
        clearRoute();
      }
    },
    choose(routeId: number, candidates: ReadonlyMap<number, string>) {
      tryingInteraction = true;
      const sharedId = candidates.get(routeId);
      if (sharedId) {
        sharedInteraction = { id: sharedId, completed: false };
        options.markExperienceUsed?.(sharedId);
      }
    },
    reportCompletion(replayCompleted: boolean) {
      if (sharedInteraction && (sharedInteraction.completed || replayCompleted)) {
        options.reportExperienceOutcome?.(sharedInteraction.id, 'matched');
      }
    },
  };
}
