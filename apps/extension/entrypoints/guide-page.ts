/**
 * 【它是干什么的】
 * 按需注入目标网页的核心执行器，属于 Content Script（内容脚本，运行在网页环境中、可直接读取和操作页面元素）。
 * 它相当于扩展伸进网页里的「眼睛和画笔」：负责采集页面控件快照、执行局部补看、校验按钮可见性与归属、画高亮蓝框、复现/学习操作路线、核对任务终点，以及维护紧凑状态球。
 *
 * 【上下游关系】
 * - 上游驱动：由后台 `src/guide/browser-link.ts` 按文档编号注入，并通过 `guidePort`（浏览器扩展长连接通道）收发 `PageCommand`（指令）与 `PageSignal`（页面事件）。
 * - 下游调用：调用 `src/page/` 下的快照观察（`snapshot.ts`）、变动监听（`observer.ts`）、滚动定位（`locator.ts`）、终点核验（`completion-proof.ts`）、字号测量（`font-size.ts`）、站点状态（`site-state.ts`）、交互追踪（`interaction-trace.ts`）、高亮渲染（`renderer.ts`）与状态球（`compact-guide.ts`），以及 `src/guide/` 下的经验匹配工具。
 *
 * 【文件内部主要干哪几件事】
 * 1. 长连接生命周期与保活（`defineUnlistedScript`、`connect`、`alive`）：保证同一网页文档只挂载一个监听入口；建立连接后每 20 秒发送心跳防止后台休眠，断开时清理所有定时器、监听器和界面元素。
 * 2. 页面观察与事件监听（`snapshot`、`watchPage`、`check`、`invalidate`）：按指令建立结构化页面快照并合并站点基线状态；持续监听用户点击、路由切换、滚动与页面可见性变化，及时上报给后台并记录操作前后的控件上下文。
 * 3. 按需补看与跳转核对（`read`、`track-scroll`、`check-open-context`、`finish-definition`）：响应模型的局部读取查询、监听指定区域滚动、在后台自动开页前复核链接未被篡改，以及核验锚点（网址 `#` 后定位标记）小节到达。
 * 4. 可见性检查、同名消歧与高亮绘制（`visibleTarget`、`provesScope`、`revealTarget`、`showStep`、`showFinishedPoint`）：通过视口边界、穿透 Shadow DOM（影子文档树）的裁剪容器检查及坐标命中测试确认元素真实可点；对同名按钮做五层归属消歧；必要时滚动露出目标后用 Driver.js（网页高亮引导库）画框。
 * 5. 经验召回与操作路线复现（`handleRecallNavigation`、`handleRecallInteraction`、`handleRecallEntrances`、`handleRecallHeading`）：在本机复核并复用跨页导航链接、多步交互路线、作用域入口（含 SHA-256（不可逆指纹摘要算法）重复核对）与字号调节经验，命中时可直接高亮或生成候选线索。
 * 6. 终点真值核验与经验沉淀（`verifyPageResult`、`finishInteraction`、`learnNavigationCompletion`）：核对页面最终状态是否真正达标，达标后展示短暂完成高亮并把可复用的入口、查找词、字号与操作步骤提炼回传给后台保存。
 * 7. 紧凑状态球协同（`compact`、`createCompactGuide`）：在浮窗或侧栏收起时渲染轻量状态球，转发用户的展开、暂停、继续、停止与关闭操作。
 *
 * 【关键防坑与边界】
 * - 代次隔离（`generation` / `observed` / `isStale`）：每次用户操作、切路由或清空时递增 `generation`，只有重新 `snapshot` 后才追平 `observed`；任何后台旧指令或异步滚动/计算返回时若代次过期或页面上下文已变，一律作废，杜绝在变化后的 DOM（网页文档节点树）上画错框。
 * - 命中测试过滤自身 UI（用户界面）与严守同源链接：`visibleTarget` 通过 `isGuideUi` 跳过扩展悬浮组件，避免自己挡住自己；跨页导航学习仅记录同源（协议、域名、端口完全一致）的普通整页跳转链接。
 */
import { browser } from 'wxt/browser';
import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { describeClick } from '../src/page/page-semantics.js';
import { createObservation } from '../src/page/snapshot.js';
import type { ObservedTarget as PageTarget, RecentChoice } from '../src/page/snapshot.js';
import { verifiesArrivalControl, verifyPageProof } from '../src/page/completion-proof.js';
import { createFontSizeMeasurements } from '../src/page/font-size.js';
import { clipsOverflow, fitsClientRange, insidePageScope as inside, pageParent, revealVertically } from '../src/page/locator.js';
import { watchPage } from '../src/page/observer.js';
import { captureSiteState, mapLayerControls, sitePanelElement } from '../src/page/site-state.js';
import { createInteractionTrace } from '../src/page/interaction-trace.js';
import { createRenderer } from '../src/page/renderer.js';
import { createCompactGuide } from '../src/page/compact-guide.js';
import { dockClose, expandGuide } from '../src/guide/control-messages.js';
import { guidePort, isGuideUi } from '../src/guide/page-messages.js';
import type { InteractionFinish, PageCommand, PageProof, PageRequest, PageResponse, PageSignal, PageVerificationRequest } from '../src/guide/page-messages.js';
import { pointScopeIds } from '../src/guide/completion.js';
import { pointRoles } from '@webguide/shared/guide-protocol';
import type { Evidence, ReadResult, RecentClick } from '@webguide/shared/guide-protocol';
import { isNavigationCompletionStep } from '@webguide/shared/shared-lookup';
import type { NavigationCompletion } from '@webguide/shared/shared-lookup';
import type { HeadingSizeExperience } from '../src/guide/learned-experience.js';
import { entranceIntent, mentionsSubject } from '../src/guide/experience-map.js';
import type { ScopedEntrance, ScopedLookup } from '../src/guide/experience-map.js';
import {
  interactionControl, interactionKeys, interactionPageKey, matchesInteractionControl, namedInteractionRegion, navigationScope, navigationScopeKey,
  rankInteractionRoutes, sameRoute, sha256Hex,
} from '../src/guide/interaction-experience.js';
import type { InteractionStep, NavigationClick, NavigationRecallStep, NavigationStep } from '../src/guide/interaction-experience.js';

type Port = ReturnType<typeof browser.runtime.connect>;
type MatchedInteraction = { target: PageTarget; remaining: InteractionStep[]; skipped: boolean; observedChoice?: PageTarget };

const interactionRenderWaitMs = 450;

export default defineUnlistedScript(() => {
  // 同一个文档可能被尝试连接多次，页面中只安装一个连接入口。
  const scope = globalThis as typeof globalThis & { webGuideInstalled?: boolean };
  if (scope.webGuideInstalled) return;
  scope.webGuideInstalled = true;
  let dispose: (() => void) | undefined;
  browser.runtime.onConnect.addListener(port => {
    if (port.name !== guidePort || port.sender?.id !== browser.runtime.id) return;
    dispose?.();
    dispose = connect(port);
  });
});

function connect(port: Port): () => void {
  const renderer = createRenderer();
  const fontSizes = createFontSizeMeasurements(window);
  const interactions = createInteractionTrace();
  const sitePanels = { forControl: mapLayerControls(document), byId: (id: number) => sitePanelElement(document, id) };
  let observation: ReturnType<typeof createObservation> | undefined;
  let readSiteState: (() => Evidence[]) | undefined;
  let learnInteractions = false;
  let beforeClick: { control: Element; evidence: Evidence } | undefined;
  // 代次（epoch）机制防止“陈旧回复污染当前页面”：
  // 每次用户操作、路由切换或清空作废时 `generation` 递增；只有 `snapshot` 建立新观察时才把 `observed` 追平。
  // 任何后台指令或异步滚动/哈希返回时若 `observed !== generation`（或 `isStale` 为真），一律作废不绘制。
  let generation = 0;
  let observed = -1;
  const sentEvidence = new Map<number, Evidence>();
  const comparedScopes = new Set<number>();
  const linkAddresses = new Map<number, string>();
  const offeredInteractions = new Map<number, { steps: InteractionStep[]; match: MatchedInteraction }>();
  let currentTarget: number | undefined;
  let actionTarget: number | undefined;
  let recentChoice: { route: string; choice: RecentChoice } | undefined;
  let clickedOption: { element: Element; control: Element; choice: Pick<HeadingSizeExperience, 'caption' | 'option'> } | undefined;
  let signature = '';
  let contextAtRead = '';
  let addressAtRead = '';
  let goalAtRead = '';
  let checkTimer: ReturnType<typeof setTimeout> | undefined;
  let finishTimer: ReturnType<typeof setTimeout> | undefined;
  let finishClick: AbortController | undefined;
  let stopped = false;
  let revealing = false;
  let scrolled = false;
  let scrollHint: { id: number; element: Element; key: string } | 'any' | undefined;
  const events = new AbortController();
  const notify = (event: PageSignal, click?: RecentClick, navigation?: NavigationClick) =>
    port.postMessage({ event, ...(click ? { click } : {}), ...(navigation ? { navigation } : {}) });
  const compact = createCompactGuide(document, {
    expand: () => { void browser.runtime.sendMessage({ type: expandGuide }).catch(() => {}); },
    close: () => { void browser.runtime.sendMessage({ type: dockClose }).catch(() => {}); },
    pause: () => notify('pause-guide'),
    resume: () => notify('resume-guide'),
    stop: () => notify('stop-guide'),
  });
  // 有引导连接时发一条轻量消息，让 MV3 后台在等待用户操作时继续持有任务。
  const alive = setInterval(() => { try { notify('alive'); } catch { clearInterval(alive); } }, 20_000);

  function linkAddress(target?: PageTarget) {
    const anchor = target?.control;
    if (target?.evidence.role !== 'link' || !target.evidence.available || !(anchor instanceof HTMLAnchorElement)
      || anchor.hasAttribute('download') || !anchor.getAttribute('href')) return;
    const url = URL.parse(anchor.href);
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;
    return url.href;
  }

  function rememberEvidence(nodes: Evidence[]) {
    for (const node of nodes) {
      sentEvidence.set(node.id, node);
      if (node.role !== 'link') continue;
      const address = linkAddress(observation?.resolve(node.id));
      if (address && !linkAddresses.has(node.id)) linkAddresses.set(node.id, address);
    }
  }

  function rememberReads(results: ReadResult[]) {
    for (const result of results) {
      rememberEvidence(result.nodes);
      if (result.query.type !== 'inspect' || result.query.property !== 'scope' || result.status !== 'ok') continue;
      const label = result.nodes[0]?.label.toLowerCase();
      for (const node of result.nodes) {
        if (pointRoles.has(node.role) && node.label.toLowerCase() === label) comparedScopes.add(node.id);
      }
    }
    return results;
  }

  function isStale(revision: number, source?: ReturnType<typeof createObservation>, address?: string) {
    return stopped || document.hidden || document.visibilityState === 'hidden'
      || generation !== revision
      || (source !== undefined && observation !== source)
      || (address !== undefined && location.href !== address);
  }

  function clear() {
    clearTimeout(finishTimer);
    finishClick?.abort();
    finishClick = undefined;
    currentTarget = undefined;
    scrollHint = undefined;
    scrolled = false;
    renderer.clear();
  }

  function invalidate(event: 'action' | 'guided-action' | 'route' | 'boundary' | 'hidden', click?: RecentClick, navigation?: NavigationClick) {
    // 一次操作可能连续触发 click、input、change。撤掉高亮时先记下这一轮要复查的控件。
    if (event === 'boundary' || event === 'hidden') {
      actionTarget = undefined;
      clickedOption = undefined;
      fontSizes.clear();
      interactions.reset();
      beforeClick = undefined;
    } else if (currentTarget !== undefined) {
      actionTarget = currentTarget;
    }
    generation++;
    clear();
    notify(event, click, navigation);
  }

  function summarize(nodes: Evidence[]) {
    const target = currentTarget === undefined ? undefined : observation?.resolve(currentTarget)?.evidence;
    // 已有目标时，优先复核同区域和全局状态，略过附近无关的装饰或按钮。
    return JSON.stringify(nodes.filter(node => !target || node.id === target.id
      || (target.region !== undefined && node.region === target.region)
      || node.selected || node.fontSize || ['alert', 'dialog', 'status'].includes(node.role)));
  }

  function sameContext(key: string) {
    if (key === contextAtRead) return true;
    // 右栏里的同名按钮可能还在，但左栏的选中对象已变。旧回复也要作废。
    observed = -1;
    clear();
    notify('lost');
    return false;
  }

  function check() {
    if (!observation || observed !== generation || stopped || revealing) return;
    const page = observation.page();
    if (!sameContext(page.contextKey)) return;
    if (currentTarget !== undefined && !visibleTarget(currentTarget)) {
      clear();
      notify('lost');
      return;
    }
    if (scrolled && scrollHint && (scrollHint === 'any' || scrollKey(scrollHint.id) !== scrollHint.key)) {
      scrollHint = undefined;
      scrolled = false;
      notify('scroll');
      return;
    }
    const next = summarize(page.nodes);
    if (next !== signature) {
      signature = next;
      notify('changed');
    }
    scrolled = false;
  }

  function queueCheck() {
    if (checkTimer !== undefined) return;
    checkTimer = setTimeout(() => {
      checkTimer = undefined;
      check();
    }, 140);
  }

  function followedTarget(path?: EventTarget[]) {
    const target = currentTarget === undefined ? undefined : observation?.resolve(currentTarget);
    // 框住列表时，点击列表里的选项也算跟随这一步。
    if (target && (path?.includes(target.element) || path?.includes(target.control))) return target;
    // 滚动可能撤销旧蓝框和编号。若用户实际点了路线正在等的原控件，重新核对它的身份。
    const waiting = interactions.waitingOn(path);
    if (!waiting) return;
    const live = observation?.readCurrentControl(waiting.target.element);
    if (live && live.control === waiting.target.control && live.panel === waiting.target.panel && matchesInteractionStep(waiting.step, live)) {
      return live;
    }
  }

  function interactionScope(node?: Evidence, named = false) {
    const read = (id?: number) => id === undefined ? undefined : observation?.resolve(id)?.evidence;
    const name = (item?: Evidence) => item && { role: item.role, label: item.label };
    let area = read(node?.region);
    // 无名称的滚动容器可能随视口或内容出现和消失。继续向外找具名区域。
    while (named && area && !namedInteractionRegion(area)) area = read(area.region);
    const region = name(area);
    const object = name(read(node?.object));
    return { ...(region ? { region } : {}), ...(object ? { object } : {}) };
  }

  function rememberChoice(target?: PageTarget) {
    if (!target) return;
    const { control, element, evidence } = target;
    if (control instanceof HTMLInputElement && evidence.label
      && (evidence.role === 'radio' || evidence.role === 'checkbox') && control.type === evidence.role) {
      recentChoice = { route: location.pathname + location.search, choice: {
        control, element, parent: element.parentElement, form: control.form, name: control.name, label: evidence.label, role: evidence.role,
      } };
    }
  }

  function rememberBeforeClick(event: Event) {
    if (!learnInteractions || !event.isTrusted || stopped || observed !== generation) return;
    const path = event.composedPath();
    beforeClick = observation?.clicked(path) ?? followedTarget(path);
  }

  const stopWatch = watchPage(document, queueCheck, (event, path, plainClick) => {
    if (event === 'page-left') {
      invalidate('boundary');
      return;
    }
    if (event === 'page-route') {
      // 地址变化会让旧回复失效，刚点击的控件仍在同一份文档里等待复查。
      invalidate('route');
      return;
    }
    if (event === 'page-hidden') {
      invalidate('hidden');
      return;
    }
    if (event === 'page-visible') {
      notify('visible');
      return;
    }
    const followed = followedTarget(path);
    let click: RecentClick | undefined;
    let navigation: NavigationClick | undefined;
    if (event === 'user-click' && path) {
      fontSizes.beforeClick(Boolean(followed));
      if (learnInteractions) {
        const target = observation?.clicked(path) ?? followed;
        const before = target && (beforeClick?.control === target.control ? beforeClick?.evidence : sentEvidence.get(target.evidence.id));
        interactions.clicked(path, target, before, Boolean(followed && followed.control === target?.control),
          interactionScope(before, true), addressAtRead);
        beforeClick = undefined;
        const link = followed ?? target;
        if (plainClick && link && observedNavigation(link)) {
          const destination = sameTabDestination(link);
          const identity = interactionControl(link.evidence, navigationScope(interactionScope(link.evidence)));
          if (destination && identity) navigation = { ...identity, source: addressAtRead, destination };
        }
      }
      rememberChoice(followed);
      // 网站可能在响应点击时折叠菜单，所以先记住当时可见的分组和选项。
      const choice = followed && observation?.optionGroup(followed.element);
      clickedOption = choice && followed && { element: followed.element, control: followed.control, choice };
      click = describeClick(path, document, followed?.evidence);
    } else {
      if (learnInteractions) interactions.otherAction(path);
      if (clickedOption && !path?.includes(clickedOption.element) && !path?.includes(clickedOption.control)) clickedOption = undefined;
    }
    invalidate(followed ? 'guided-action' : 'action', click, navigation);
  }, path => Boolean(followedTarget(path)));
  document.addEventListener('pointerdown', event => {
    if (event.isPrimary && event.button === 0) rememberBeforeClick(event);
  }, { capture: true, signal: events.signal });
  document.addEventListener('keydown', event => {
    if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) rememberBeforeClick(event);
  }, { capture: true, signal: events.signal });
  document.addEventListener('scroll', event => {
    if (scrollHint === 'any' || event.target === scrollHint?.element) scrolled = true;
    queueCheck();
  }, { capture: true, signal: events.signal });

  /**
   * 三阶段可见性与真实点击命中检查（避免把屏外、被裁切或被弹窗遮挡的元素画成可点击高亮）：
   * 1. 视口边界：元素矩形必须完全落在当前窗口 `innerWidth × innerHeight` 内；
   * 2. 祖先裁剪容器：沿穿透 Shadow DOM 的祖先链逐层检查 `overflow` 裁剪，防止元素藏在滚动容器外；
   * 3. `elementsFromPoint` 命中测试：跳过 WebGuide 自身悬浮 UI 后确认中心点（或多行链接文字块）确实落在本控件上。
   */
  function visibleTarget(id: number): PageTarget | undefined {
    const target = observation?.resolve(id);
    if (!target?.evidence.available || !target.evidence.viewport) return;
    const { element, control } = target;
    const rect = element.getBoundingClientRect();
    // 先核对完整视口和实际命中点，再让 Driver 绘制。
    if (rect.left < 0 || rect.top < 0 || rect.right > innerWidth || rect.bottom > innerHeight) return;
    // 文档滚动已用 innerWidth 和 innerHeight 核对，只额外检查页面内部的裁剪容器。
    for (let parent = pageParent(element); parent && parent !== document.scrollingElement; parent = pageParent(parent)) {
      const style = getComputedStyle(parent);
      const box = parent.getBoundingClientRect();
      const clipLeft = box.left + parent.clientLeft;
      const clipTop = box.top + parent.clientTop;
      if (clipsOverflow(style, 'x')
        && !fitsClientRange(rect.left, rect.right, clipLeft, clipLeft + parent.clientWidth)) return;
      if (clipsOverflow(style, 'y')
        && !fitsClientRange(rect.top, rect.bottom, clipTop, clipTop + parent.clientHeight)) return;
    }
    // WebGuide 的悬浮控件会给高亮让位，命中检查只关心网页本身的遮挡。
    const root = element.getRootNode();
    function hitsTarget(area: DOMRect) {
      const hit = document.elementsFromPoint((area.left + area.right) / 2, (area.top + area.bottom) / 2)
        .find(node => !isGuideUi(node));
      // 透明输入框可能覆盖关联标签，两者都能接到这次操作。
      return hit && (hit === control || element.contains(hit) || (root instanceof ShadowRoot && root.host === hit));
    }
    if (hitsTarget(rect)) return target;
    // 多行链接的外框中心可能落在行间空白。用实际文字所在的矩形再检查一次。
    const parts = [...element.getClientRects()];
    if (parts.length > 1 && parts.slice(0, 6).some(part => part.width > 0 && part.height > 0 && hitsTarget(part))) return target;
  }

  function matchesInteractionStep(step: InteractionStep, target: PageTarget) {
    // 已经共享的旧路线可能把匿名容器存成了「region」。
    const identity = { ...step, region: namedInteractionRegion(step.region) };
    return step.panel === target.evidence.panel && matchesInteractionControl(identity, target.evidence, interactionScope(target.evidence, true));
  }

  function interactionTargets(step: Pick<InteractionStep, 'control'>) {
    const found = observation?.matchingControls(step.control.label, new Set([step.control.role]));
    if (!found || found.truncated) return;
    const targets = found.matches.map(({ id }) => observation?.resolve(id)).filter(target => target !== undefined);
    return { targets, missing: found.matches.length === 0 };
  }

  function resolveInteraction(step: InteractionStep | NavigationStep) {
    const found = interactionTargets(step);
    if (!found) return { checked: false };
    const matches = found.targets.filter(target => 'field' in step ? matchesInteractionStep(step, target)
      : matchesInteractionControl(step, target.evidence, navigationScope(interactionScope(target.evidence))));
    return { checked: true, missing: found.missing, target: matches.length === 1 ? matches[0] : undefined };
  }

  async function resolveNavigation(step: NavigationRecallStep) {
    if (!('scopeKey' in step)) return resolveInteraction(step);
    const found = interactionTargets(step);
    if (!found) return {};
    const keys = await Promise.all(found.targets.map(target => navigationScopeKey(navigationScope(interactionScope(target.evidence)))));
    const matches = found.targets.filter((target, index) => target.evidence.available && keys[index] === step.scopeKey);
    return { missing: found.missing, target: matches.length === 1 ? matches[0] : undefined };
  }

  function nextInteraction(steps: InteractionStep[], requireVisible = true): { route?: MatchedInteraction; outcome?: 'complete' | 'mismatch' | 'missing' } {
    let observedChoice: PageTarget | undefined;
    for (const [index, step] of steps.entries()) {
      const { checked, missing, target: candidate } = resolveInteraction(step);
      if (!checked) return {};
      if (missing) return { outcome: 'missing' };
      // 只有读到了实际控件的结果状态才可以跳过。读不到状态或对象变了时交给常规引导。
      if (candidate?.evidence[step.field] === step.after) {
        if (step.field === 'checked' && candidate.control instanceof HTMLInputElement) observedChoice = candidate;
        continue;
      }
      if (candidate?.evidence[step.field] !== step.before) return { outcome: 'mismatch' };
      const target = requireVisible ? visibleTarget(candidate.evidence.id) : candidate;
      return target ? { route: { target, remaining: steps.slice(index), skipped: index > 0, observedChoice } } : {};
    }
    return steps.length ? { outcome: 'complete' } : {};
  }

  function showInteraction(route: MatchedInteraction, instruction = `请点击「${route.target.evidence.label}」。`) {
    const { target, remaining, skipped } = route;
    if (!showStep(target, instruction)) { interactions.stopReplay(); return; }
    rememberEvidence([target.evidence]);
    // 下一步若收起面板，仍可读取刚核对过的原生选项。收起导致的重置也会被读到。
    rememberChoice(route.observedChoice);
    interactions.start(remaining, skipped);
    interactions.shown(target);
    return { target: target.evidence, instruction };
  }

  function scrollKey(id: number) {
    return JSON.stringify(observation?.read({ type: 'region', id }).nodes
      .map(({ id, label, selected, checked }) => [id, label, selected, checked]));
  }

  function observedNavigation(target?: PageTarget) {
    const anchor = target?.control;
    const address = linkAddress(target);
    if (!target || !(anchor instanceof HTMLAnchorElement) || anchor.onclick || !address
      || address !== linkAddresses.get(target.evidence.id)) return;
    return { address, target: anchor.target };
  }

  function sameTabDestination(target: PageTarget) {
    const anchor = target.control;
    const address = linkAddress(target);
    if (!(anchor instanceof HTMLAnchorElement) || anchor.onclick || !address || location.href !== addressAtRead) return;
    const context = anchor.target || document.querySelector<HTMLBaseElement>('base[target]')?.target || '_self';
    const next = new URL(address);
    // 只学习同源整页链接。页面锚点、新窗口、下载和跨站去向沿用普通引导。
    if (context.toLowerCase() !== '_self' || next.origin !== location.origin
      || next.pathname === location.pathname && next.search === location.search) return;
    return address;
  }

  /**
   * 同名控件消歧守卫：页面存在多个同名可操作入口时，防止模型选错对象或盲选眼前可见的同名按钮。
   * 依次按 5 层规则核验：
   * 1. 若都是普通链接且真实跳转地址与打开方式完全一致，则豁免消歧；
   * 2. 若控件绑定了唯一受控面板（`panel`）且 `scopeIds` 或面板唯一性可区分，则放行；
   * 3. 若引导语明确点名了某选中对象，禁止借用其他面板里的同名按钮；
   * 4. 若屏外仍有同名候选且本轮尚未做 `inspect(scope)` 对比（或另一候选未带区域进入模型视野），拒绝直接绘制；
   * 5. 最终要求 `scopeIds` 中至少有一个容器严格包含目标且排除所有其他同名候选。
   */
  function provesScope(target: PageTarget, scopeIds: number[] = [], requireViewport = true, statement?: string) {
    const { element, evidence: { label } } = target;
    // 搜索也包含被面板裁掉的控件。第一个可见匹配可能是另一个对象的入口。
    const matches = observation?.namedControls(label, pointRoles)
      // 行及其同名的内部按钮可能只是同一处入口的两层语义。
      .filter(other => other.element !== element && !inside(element, other.element) && !inside(other.element, element)) ?? [];
    if (!matches.length) return true;
    const navigation = observedNavigation(target);
    // 两个普通链接的原始目的地和打开方式完全相同时，可以高亮模型选中的那个位置。
    const alternatives = navigation ? matches.filter(match => {
      const other = observedNavigation(observation?.resolve(match.id));
      return other?.address !== navigation.address || other.target !== navigation.target;
    }) : matches;
    if (!alternatives.length && !scopeIds.length) return true;
    if (target.panel) {
      const otherPanels = alternatives.map(other => observation?.resolve(other.id)?.panel);
      const hasPanelScope = scopeIds.some(id => (observation?.resolve(id)?.control ?? sitePanels.byId(id)) === target.panel);
      if (!otherPanels.includes(target.panel) && (hasPanelScope || !scopeIds.length && otherPanels.every(panel => !panel))) return true;
    }
    // 引导声称是所选对象的入口时，不能借用另一个面板里的按钮。
    const subject = alternatives.length && statement ? observation?.namedSubject(goalAtRead) : undefined;
    if (subject && statement && mentionsSubject(statement, subject.label) && !observation?.subjectEntrance(target.evidence, subject)
      && alternatives.some(other => {
        const found = observation?.resolve(other.id);
        return found && observation?.subjectEntrance(found.evidence, subject);
      })) return false;
    // 搜索可能读到了屏外按钮，但仍把编号和区域分开给模型。替它补齐这次比较，再选可见的同名入口。
    if (target.evidence.viewport && !comparedScopes.has(target.evidence.id) && alternatives.some(other => {
      const candidate = observation?.resolve(other.id)?.evidence;
      return candidate && !candidate.viewport;
    })) return false;
    // 光看到另一个同名按钮仍无法比较。至少一处不同入口要带着自己的区域或对象一起进入观察。
    if (alternatives.length && !alternatives.some(other => {
      if (!sentEvidence.has(other.id)) return false;
      const evidence = observation?.resolve(other.id)?.evidence;
      if (!evidence) return false;
      const scopes = [evidence.region, evidence.object].filter(id => id !== undefined);
      return !scopes.length || scopes.some(id => sentEvidence.has(id));
    })) return false;

    // 同名时，证明要核对一个确实包含目标、且排除其他候选的区域或对象。
    return scopeIds.some(id => {
      const scope = observation?.resolve(id);
      return !!scope?.evidence.label && (!requireViewport || scope.evidence.viewport) && inside(element, scope.element)
        && alternatives.every(other => !inside(other.element, scope.element));
    });
  }

  async function targetForDisplay(id: number, scopeIds: number[] | undefined, reveal: boolean | undefined, statement?: string) {
    const visible = visibleTarget(id);
    if (visible) {
      if (!pointRoles.has(visible.evidence.role) || provesScope(visible, scopeIds, true, statement)) return visible;
      return;
    }
    if (!reveal || revealing) return;
    const before = observation?.resolve(id);
    if (!before?.evidence.available) return;
    const isTerm = before.evidence.role === 'term';
    if (!isTerm && (!pointRoles.has(before.evidence.role) || !provesScope(before, scopeIds, false, statement))) return;
    const target = await revealTarget(before);
    if (!target) return;
    if (!isTerm && !provesScope(target, scopeIds, true, statement)) return;
    return target;
  }

  async function revealTarget(before: PageTarget) {
    const source = observation;
    if (!source || revealing || !revealVertically(before.element)) return;
    clear();
    revealing = true;
    const startedIn = generation;
    // 给滚动监听器一次更新列表的机会，再用原编号核对元素、所属区域和真实点击位置。
    await new Promise(resolve => setTimeout(resolve, 80));
    revealing = false;
    if (isStale(startedIn, source) || observed !== generation || !sameContext(source.page().contextKey)) return;
    return visibleTarget(before.evidence.id);
  }

  const proofPage = {
    resolve: (id: number) => observation?.resolve(id),
    visibleTarget,
    provesScope,
    isCurrentLink: (target: PageTarget) => location.href === addressAtRead && linkAddress(target) === addressAtRead,
    readSiteState: () => readSiteState?.() ?? [],
    panelForId: sitePanels.byId,
  };

  function verifies(proof: PageProof, reveal = false, statement?: string) {
    return verifyPageProof(proofPage, proof, reveal, statement);
  }

  function interactionProof(id: number) {
    const target = observation?.resolve(id);
    const panel = sitePanels.byId(id);
    return target ?? (panel ? { control: panel } : undefined);
  }

  function learnNavigationCompletion(steps: InteractionStep[], proofs: PageProof[]): NavigationCompletion | undefined {
    if (steps.length !== 1 || !isNavigationCompletionStep(steps[0])) return;
    const [step] = steps;
    const control = resolveInteraction(step).target?.evidence;
    const state = proofs.find(proof => proof.source === 'page');
    if (!control || !state?.checks.some(check => check.id === control.id && check.field === step.field && check.equals === step.after)
      || !state.checks.every(check => check.id === control.id && (check.field === step.field || check.field === 'label'))) return;
    if (proofs.length === 1) return 'state';
    // 只有原到达证明可由这一页的标题和目标控件完整重建时，才允许把它一并复验。
    const arrival = proofs.find(proof => proof.source === 'arrival');
    const heading = observation?.primaryHeading(true);
    if (proofs.length === 2 && arrival?.source === 'arrival' && !arrival.editor && heading && heading.label === observation?.page().title
      && arrival.checks.length === 2 && [heading.id, control.id].every(id =>
        arrival.checks.some(check => check.id === id && check.field === 'label'))) return 'arrival-and-state';
  }

  async function finishInteraction({ address, titleKey, step, completion }: InteractionFinish) {
    const source = observation;
    const revision = observed;
    if (!source || !interactions.replayCompleted() || address !== location.href || !isNavigationCompletionStep(step)) return;
    const title = source.page().title;
    if (await interactionPageKey(title) !== titleKey || isStale(revision, source, address)
      || source.page().title !== title) return;
    const control = resolveInteraction(step).target?.evidence;
    if (!control || !verifies({ source: 'page', checks: [{ id: control.id, field: step.field, equals: step.after }] })) return;
    if (completion === 'arrival-and-state') {
      const heading = source.primaryHeading(true);
      if (!heading || heading.label !== title || !verifiesArrivalControl(proofPage, heading, control)) return;
    }
    clear();
    finishGuide();
    const [off, on] = step.field === 'selected' ? ['已取消选中', '已选中']
      : control.role === 'switch' ? ['已关闭', '已开启'] : ['已取消勾选', '已勾选'];
    const state = step.after ? on : off;
    return `已完成。「${control.label}」${state}。`;
  }

  function showStep(target: PageTarget, instruction: string) {
    scrollHint = undefined;
    scrolled = false;
    currentTarget = target.evidence.id;
    renderer.show(target.element, { title: '下一步', instruction });
    if (!target.element.classList.contains('driver-active-element')) {
      // 通知会话重新取证，让侧栏状态与实际上画出的高亮一致。
      clear();
      return false;
    }
    signature = summarize(observation!.page().nodes);
    return true;
  }

  function showFinishedPoint(target: PageTarget, text: string) {
    currentTarget = target.evidence.id;
    renderer.show(target.element, { title: '已找到', instruction: text });
    if (!target.element.classList.contains('driver-active-element')) {
      clear();
      return false;
    }
    // 用户点中最终高亮时直接收起提示，网页照常处理点击。
    finishClick = new AbortController();
    document.addEventListener('click', event => {
      const path = event.composedPath();
      if (event.isTrusted && (path.includes(target.element) || path.includes(target.control))) clear();
    }, { capture: true, signal: finishClick.signal });
    finishTimer = setTimeout(clear, 4_000);
    return true;
  }

  function finishGuide() {
    stopped = true;
    stopWatch();
    events.abort();
  }

  async function verifyPageResult({ proofs, finish, reveal }: PageVerificationRequest, source: ReturnType<typeof createObservation>) {
    const statement = proofs.length === 1 ? finish?.text : undefined;
    if (!proofs.every(proof => verifies(proof, reveal, statement))) return false;
    if (!finish) return true;

    const revision = observed;
    const address = addressAtRead;
    const goal = goalAtRead;
    const point = proofs.find(proof => proof.source === 'point');
    let entrance: ScopedEntrance | undefined;
    let lookup: ScopedLookup | undefined;
    let target: PageTarget | undefined;
    if (point) {
      target = await targetForDisplay(point.targetId, pointScopeIds(point), reveal, statement);
      if (!target || (reveal && !proofs.every(proof => verifies(proof)))) return false;
      const subject = finish.learnEntrance && source.namedSubject(goal);
      if (subject) {
        const entry = source.subjectEntrance(target.evidence, subject)?.entry;
        const intent = entry && entranceIntent(goal, entry.control.label, subject.label);
        if (entry && intent?.length) {
          entrance = { ...entry, intents: [intent] };
          const identity = crypto.subtle && source.entranceIdentity(target.evidence, goal);
          if (identity) {
            const hash = await sha256Hex(identity).catch(() => undefined);
            if (hash) entrance.repeats = [hash];
          }
        }
      }
      if (finish.learnLookup && mentionsSubject(goal, finish.learnLookup.term)) {
        lookup = source.scopedLookup(target.evidence, finish.learnLookup);
      }
    }

    const direction = finish.learnHeadingSize;
    const heading = clickedOption && direction && source.primaryHeading();
    const beforePx = heading && heading.fontSize?.beforeActionPx;
    // 另一个标题变了，或只看见选项，都不足以积累字号经验。
    const experience = clickedOption && heading && direction && beforePx !== undefined && proofs.some(proof => proof.source === 'page'
      && proof.checks.some(check => check.id === heading.id && check.field === 'fontSize' && check.equals === direction))
      ? { site: location.hostname, ...clickedOption.choice, direction, beforePx } : undefined;
    const learned = finish.learnInteraction && interactions.learned(proofs.flatMap(proof => proof.checks), interactionProof);
    const keys = learned && await interactionKeys(learned.address, goal);
    // 滚动或生成经验摘要期间页面可能已经变化。收尾和最后的高亮都用当前证据。
    if (isStale(revision, source, address)
      || !proofs.every(proof => verifies(proof, false, reveal ? undefined : statement))) return false;
    if (point) {
      const live = visibleTarget(point.targetId);
      if (!live || live.control !== target?.control || !showFinishedPoint(live, finish.text)) return false;
    } else clear();
    const completion = learned && finish.learnInteraction === 'completion' && learnNavigationCompletion(learned.steps, proofs);
    const interaction = learned && keys && { site: location.hostname, ...keys, steps: learned.steps,
      ...(completion ? { completion } : {}) };
    const replayCompleted = interactions.replayCompleted();
    finishGuide();
    if (entrance || lookup || experience || interaction || replayCompleted) return { entrance, lookup, experience,
      ...(experience && heading ? { source: { path: location.pathname, heading: heading.label } } : {}),
      ...(replayCompleted ? { replayCompleted: true } : {}),
      ...(interaction ? { interaction } : {}) };
    return true;
  }

  async function handleRecallNavigation(step: NavigationRecallStep, source: ReturnType<typeof createObservation>) {
    const current = observed;
    const { missing, target: before } = await resolveNavigation(step);
    if (missing) return 'missing';
    const destination = before && sameTabDestination(before);
    if (!before || !destination) return false;
    const destinationKey = await interactionPageKey(destination);
    if (isStale(current, source)) return false;
    if (destinationKey !== (step.linkKey ?? step.destinationKey)) return 'mismatch';
    // 链接身份与去向已核对。屏外时先滚动，再核对滚动后的同一个链接。
    if (!visibleTarget(before.evidence.id) && !await revealTarget(before)) return false;
    const resolved = (await resolveNavigation(step)).target;
    if (isStale(current, source)) return false;
    const target = resolved && visibleTarget(resolved.evidence.id);
    if (!target || target.control !== before.control || sameTabDestination(target) !== destination) return false;
    const instruction = `请点击「${target.evidence.label}」。`;
    if (!showStep(target, instruction)) return false;
    rememberEvidence([target.evidence]);
    return { target: target.evidence, instruction };
  }

  async function handleRecallInteraction(command: Extract<PageCommand, { kind: 'recall-interaction' }>,
    source: ReturnType<typeof createObservation>) {
    if (!command.entries) {
      const steps = interactions.remaining();
      let { route, outcome } = nextInteraction(steps, false);
      if (outcome === 'missing') {
        // 已核对的上一步可能刚打开异步渲染的区域。短等一次，再判断是否失配。
        const revision = generation;
        await new Promise(resolve => setTimeout(resolve, interactionRenderWaitMs));
        if (isStale(revision, source) || observed !== generation || !sameContext(source.page().contextKey)) return {};
        ({ route, outcome } = nextInteraction(steps, false));
      }
      if (!route) {
        const replayCompleted = interactions.replayCompleted() || outcome === 'complete';
        const finished = command.finish && await finishInteraction(command.finish);
        const replayMismatch = interactions.replayMismatch() || outcome === 'mismatch' || outcome === 'missing';
        interactions.stopReplay();
        if (finished) return { finished };
        return replayCompleted ? { replayCompleted: true } : replayMismatch ? { replayMismatch: true } : {};
      }
      if (!visibleTarget(route.target.evidence.id)) {
        // 这一步的身份和状态已唯一匹配。先滚到它的位置，再核对整条剩余路线。
        const revealed = await revealTarget(route.target);
        const live = revealed && nextInteraction(steps).route;
        if (!live || live.target.control !== route.target.control || !sameRoute(live.remaining, route.remaining)) {
          interactions.stopReplay();
          return {};
        }
        route = live;
      }
      return { shown: showInteraction(route) };
    }

    const revision = observed;
    const address = addressAtRead;
    const keys = await interactionKeys(address, goalAtRead);
    if (!keys || isStale(revision, source, address)) return {};
    const sameSite = command.entries.filter(entry => entry.site === location.hostname && !entry.navigation);
    const exactEntries = sameSite.filter(entry => entry.key === keys.key || entry.aliases?.includes(keys.key));
    function exactInteraction() {
      const checks = exactEntries.map(entry => nextInteraction(entry.steps, false));
      const matches = checks.flatMap(check => check.route ?? []);
      const [first, ...other] = matches;
      // 不同起点可能在眼前汇成完全相同的后续步骤。原句任务仍沿用本机核对。
      const route = first && other.every(match => sameRoute(first.remaining, match.remaining))
        ? { ...first, skipped: matches.some(match => match.skipped) } : undefined;
      return { checks, route };
    }
    const { checks, route } = exactInteraction();
    if (route) {
      if (visibleTarget(route.target.evidence.id)) return { shown: showInteraction(route) };
      const revealed = await revealTarget(route.target);
      if (!revealed) return {};
      const live = exactInteraction().route;
      if (live && live.target.control === revealed.control && sameRoute(live.remaining, route.remaining)
        && visibleTarget(live.target.evidence.id)) return { shown: showInteraction(live) };
      return {};
    }
    const reads: ReadResult[] = [];
    const sharedRoutes: { routeId: number; sharedId: string }[] = [];
    const entries = [...sameSite.filter(entry => entry.pageKey === keys.pageKey),
      ...(command.shared ?? []).filter(entry => entry.site === location.hostname && entry.expiresAt > Date.now())];
    for (const entry of rankInteractionRoutes(entries, goalAtRead)) {
      if (reads.some(read => sameRoute(read.interaction!.steps, entry.steps))) continue;
      const match = nextInteraction(entry.steps).route;
      if (!match) continue;
      const read = source.read({ type: 'inspect', id: match.target.evidence.id });
      if (read.status !== 'ok') continue;
      const id = reads.length + 1;
      offeredInteractions.set(id, { steps: entry.steps, match });
      reads.push({ ...read, interaction: { id, next: entry.steps.length - match.remaining.length, steps: entry.steps } });
      if ('id' in entry) sharedRoutes.push({ routeId: id, sharedId: entry.id });
      if (reads.length === 3) break;
    }
    return { reads: rememberReads(reads), sharedRoutes,
      ...(checks.length === 1 && checks[0].outcome === 'missing' ? { awaitingControl: true } : {}),
      ...(checks.length === 1 && checks[0].outcome === 'mismatch' ? { replayMismatch: true } : {}) };
  }

  async function handleRecallEntrances(command: Extract<PageCommand, { kind: 'recall-entrances' }>,
    source: ReturnType<typeof createObservation>) {
    const revision = observed;
    const goal = goalAtRead;
    const entrances = source.recallEntrances(command.entries, goal);
    const lookup = source.recallLookups((command.lookups ?? []).filter(entry => entry.site === location.hostname));
    const reads = rememberReads([
      ...entrances.map(match => match.read),
      ...(lookup ? [lookup.read] : []),
    ]);
    const fallback = { reads, sharedLookup: lookup?.entry.sharedId
      ? { id: lookup.entry.sharedId, candidates: lookup.read.nodes.map(node => node.id) } : undefined };
    if (!command.allowRepeat || !crypto.subtle) return fallback;
    const repeats = await Promise.all(entrances.flatMap(match => {
      if (!match.entry.repeats?.length || match.read.truncated) return [];
      const identity = source.entranceIdentity(match.target, goal);
      return identity ? [sha256Hex(identity).then(digest =>
        match.entry.repeats?.includes(digest) ? { match, identity } : undefined).catch(() => undefined)] : [];
    }));
    const verified = repeats.filter(match => match !== undefined);
    if (verified.length !== 1 || isStale(revision, source)) return fallback;
    const { match, identity } = verified[0];
    const target = await targetForDisplay(match.target.id, [match.panel.id], true, goal);
    // 滚动可能复用虚拟列表节点，绘制前重新确认地址、控件和对象仍然相同。
    if (!target || isStale(revision, source)
      || source.entranceIdentity(target.evidence, goal) !== identity) return { reads: [], refresh: true };
    const completed = `已完成。已标出「${target.evidence.label}」。`;
    if (!showFinishedPoint(target, completed)) return { reads: [], refresh: true };
    finishGuide();
    return { reads, completed };
  }

  function handleRecallHeading(command: Extract<PageCommand, { kind: 'recall' }>,
    source: ReturnType<typeof createObservation>) {
    const heading = source.primaryHeading();
    const target = heading && source.resolve(heading.id);
    // 例如「标准」只会在当前字号较小时把标题放大。已有字号不同，就交回普通引导。
    const currentPx = target && fontSizes.pixels(target.element);
    const entries = command.entries.filter(entry => entry.site === location.hostname
      && (currentPx === undefined || entry.beforePx === currentPx));
    if (!entries.length) return { reads: [], possible: [] };
    const { choice, contradicted } = source.recallOption(entries);
    const possible = entries.filter(entry => !contradicted.has(entry));
    if (!heading || currentPx === undefined || !choice) return { reads: [], possible };
    const measurement = source.read({ type: 'inspect', id: heading.id, property: 'fontSize' });
    if (measurement.status !== 'ok') return { reads: [], possible };
    rememberEvidence(choice.nodes);
    rememberEvidence(measurement.nodes);
    const reads = [choice, measurement];
    const [caption, option] = choice.nodes;
    if (command.show && entries.some(entry => entry.reviewed && entry.caption === caption.label && entry.option === option.label)) {
      // 核对分组、测量和绘制在同一次页面消息里完成，避免用跨回合的编号画旧指引。
      const live = visibleTarget(option.id);
      if (live) {
        const instruction = `在「${caption.label}」中选择「${option.label}」。`;
        if (showStep(live, instruction)) return { reads, possible, shown: { target: live.evidence, instruction } };
      }
    }
    return { reads, possible };
  }

  /**
   * 后台 RPC 指令统一入口，按代次与生命周期分 3 组处理：
   * 1. 无条件执行的 UI/清理指令（`compact`、`clear`）：即使页面隐藏或任务已收尾也能及时响应；
   * 2. 快照重建指令（`snapshot`）：刷新观察对象、同步 `observed = generation` 并重置本轮证据缓存；
   * 3. 依赖当前有效代次的执行指令（只读补看、开页校验、经验召回、终点核验与高亮绘制）：
   *    入口统一核验 `observed === generation` 与上下文键，避免陈旧回复操作变化后的 DOM。
   */
  async function handle(command: PageCommand) {
    // 第一组：不依赖观察代次的浮窗状态与清理指令。
    if (command.kind === 'compact') { compact.show(command.state); return true; }
    if (command.kind === 'clear') {
      if (command.invalidate) {
        generation++;
        clickedOption = undefined;
        recentChoice = undefined;
        interactions.reset();
        beforeClick = undefined;
      }
      clear();
      return true;
    }
    if (stopped || document.visibilityState === 'hidden') return null;

    // 第二组：建立或刷新页面观察快照，开启新代次。
    if (command.kind === 'snapshot') {
      learnInteractions ||= command.learnInteractions === true;
      const source = observation;
      if (learnInteractions && source) interactions.settle(before => {
        const target = source.resolve(before.evidence.id) ?? source.readCurrentControl(before.element);
        return target && { ...target, scope: interactionScope(target.evidence, true) };
      });
      readSiteState ??= captureSiteState(document, command.allowBaseline !== false);
      if (command.newRound || !observation) {
        // 等页面稳定后重新解析原目标。脱离文档或被复用的控件会自然失效。
        const focus = actionTarget === undefined ? undefined : observation?.resolve(actionTarget)?.element;
        actionTarget = undefined;
        if (recentChoice?.route !== location.pathname + location.search) recentChoice = undefined;
        const retained = command.retained && observation?.retain(command.retained);
        observation = createObservation(document, focus, fontSizes, recentChoice?.choice, retained, sitePanels);
      }
      observed = generation;
      goalAtRead = command.goal ?? '';
      const { contextKey, ...page } = observation.page();
      sentEvidence.clear();
      comparedScopes.clear();
      linkAddresses.clear();
      offeredInteractions.clear();
      rememberEvidence(page.nodes);
      signature = summarize(page.nodes);
      contextAtRead = contextKey;
      addressAtRead = location.href;
      return { ...page, nodes: [...(readSiteState?.() ?? []), ...page.nodes] };
    }

    // 第三组：依赖当前未过期快照的只读、经验召回、核验与渲染指令。
    // 用户操作之后、侧栏收到事件之前到达的回复也必须作废。
    if (!observation || observed !== generation || !sameContext(observation.page().contextKey)) return null;
    if (command.kind === 'finish-definition') {
      const address = URL.parse(addressAtRead);
      if (!address || location.href !== address.href) return false;
      let anchor: string;
      try { anchor = decodeURIComponent(address.hash.slice(1)); } catch { return false; }
      if (anchor !== command.anchor) return false;
      const checks = observation.definitionAtAnchor(anchor).map(node => ({ id: node.id, field: 'label' as const, equals: node.label }));
      if (checks.length !== 2 || !verifies({ source: 'arrival', checks })) return false;
      clear();
      finishGuide();
      return `已完成。已打开 ${anchor} 小节。`;
    }
    if (command.kind === 'check-open-context') {
      // 地址留在浏览器。链接在模型判断期间若被替换，就不沿用旧编号跳转。
      if (location.href !== addressAtRead) return false;
      if (command.targetId === undefined) return { source: addressAtRead };
      const url = linkAddress(observation.resolve(command.targetId));
      return url && url === linkAddresses.get(command.targetId) ? { source: addressAtRead, url } : false;
    }
    if (command.kind === 'read') {
      return rememberReads(command.queries.map(query => observation!.read(query)));
    }
    if (command.kind === 'recall-navigation') return handleRecallNavigation(command.step, observation);
    if (command.kind === 'recall-interaction') return handleRecallInteraction(command, observation);
    if (command.kind === 'recall-entrances') return handleRecallEntrances(command, observation);
    if (command.kind === 'recall') return handleRecallHeading(command, observation);
    if (command.kind === 'track-scroll') {
      const region = command.id === undefined ? undefined : observation.resolve(command.id);
      // 模型可能只给了文字提示。等一次实际滚动，即使首读仍是相同的控件，也重新补看。
      scrollHint = region && (region.evidence.canScrollUp || region.evidence.canScrollDown)
        ? { id: region.evidence.id, element: region.element, key: scrollKey(region.evidence.id) }
        : 'any';
      return true;
    }

    if (command.kind === 'verify') return verifyPageResult(command, observation);

    const decision = command.decision;
    if (decision.routeId !== undefined) {
      const offered = offeredInteractions.get(decision.routeId);
      const route = offered && nextInteraction(offered.steps).route;
      if (!offered || !route || route.target.control !== offered.match.target.control || route.target.evidence.id !== decision.targetId
        || !sameRoute(route.remaining, offered.match.remaining) || location.href !== addressAtRead
        || decision.scopeIds?.length && !provesScope(route.target, decision.scopeIds)) {
        return false;
      }
      return Boolean(showInteraction(route, decision.instruction));
    }
    const target = await targetForDisplay(decision.targetId, decision.scopeIds, decision.reveal, decision.instruction);
    return Boolean(target && showStep(target, decision.instruction));
  }

  port.onMessage.addListener(async ({ id, command }: PageRequest) => {
    const value = await handle(command).catch(() => null);
    try {
      const response: PageResponse = { id, value };
      port.postMessage(response);
    } catch {
      // 等待滚动期间可能切换标签页或结束了引导。
    }
  });
  function close() {
    finishGuide();
    clearTimeout(checkTimer);
    clearInterval(alive);
    compact.show();
    clear();
  }
  port.onDisconnect.addListener(close);
  return () => {
    close();
    port.disconnect();
  };
}
