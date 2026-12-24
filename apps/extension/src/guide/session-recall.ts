/**
 * 【它是干什么的】
 * 引导主循环调用大模型前的「经验优先召回管线」。它按优先级依次尝试 4 类本机与共享历史经验：只要前面某层
 * 经过当前网页现场核对后就能直接高亮下一步或收尾，就省掉一次大模型请求；否则把预读线索交回主循环辅助判断。
 *
 * 【上下游关系】
 * - 上游：由 `session.ts` 创建并驱动（在每轮 `refresh` 中调用 `collect`，并在换页/点击/暂停时同步状态）。
 * - 下游：依赖 `navigation-trace.ts`（跨页轨迹）、`interaction-experience.ts`（路线哈希指纹核对）、`experience-map.ts`
 *   （字号提示转换），以及 `GuidePage` 的 `recall*` 网页 DOM（页面元素结构树）现场验证方法和 `SessionOptions` 经验库。
 *
 * 【文件内部主要干哪几件事】
 * 1. 跨页多跳接续（`startNavigation` / `resumeNavigation`）：核对刚到达的新页是否符合预期跳转，页面标题还没渲染好时
 *    最多等待 4 秒再复查；匹配后高亮下一跳链接，或转入目的页的后续交互步骤。
 * 2. 同页与共享交互召回（`recallInteraction`）：按站点拉取本机与共享的多步操作/跨页路线；唯一命中直接高亮或收尾，
 *    多条候选时把带编号（`routeId`）的预读候选交给大模型挑选。
 * 3. 主标题字号经验召回：按 `text` / `map` / `fast` / `adaptive` 模式，直接高亮、预读选项或生成文字线索（`hints`）。
 * 4. 具名入口与查找词召回：先试本机重复定位快捷入口，再并发拉取入口与查词线索；若滚屏定位后未直接完成，则重采快照刷新编号。
 * 5. 路线状态与结果回传：提供 `attach`/`acted`/`changedRoute`/`pause`/`detach`/`choose`/`reportCompletion`，及时清理定时器并上报共享经验的匹配或失配结果。
 *
 * 【关键防坑与边界】
 * - 经验只当候选、现场 DOM 说了算：任何历史路线都必须通过当前网页实时核验才会执行；新页加载等待硬上限 4 秒，超时自动放弃路线并回退给大模型。
 * - 防过期高亮串台：每步异步（等待耗时操作返回）后都检查 `current()` 守卫，暂停、跳路由或中途偏离时立即清除等待定时器与挂起路线。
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
