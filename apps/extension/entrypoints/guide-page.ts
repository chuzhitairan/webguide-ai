import { browser } from 'wxt/browser';
import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { createObservation, describeClick, describesTerm } from '../src/page/snapshot.js';
import type { RecentChoice } from '../src/page/snapshot.js';
import { createFontSizeMeasurements } from '../src/page/font-size.js';
import { clipsOverflow, fitsClientRange, insidePageScope as inside, pageParent, revealVertically } from '../src/page/locator.js';
import { watchPage } from '../src/page/observer.js';
import { createRenderer } from '../src/page/renderer.js';
import { createCompactGuide } from '../src/page/compact-guide.js';
import { dockClose, expandGuide } from '../src/guide/control-messages.js';
import { guidePort, highlightTarget, isGuideUi } from '../src/guide/page-messages.js';
import type { PageCommand, PageRequest, PageResponse, PageSignal } from '../src/guide/page-messages.js';
import { matchesEvidenceCheck, pointRoles } from '../../api/src/guide-protocol.js';
import { isSharedLookupPage } from '../../api/src/shared-lookup.js';
import type { Evidence, ReadResult, RecentClick } from '../../api/src/guide-protocol.js';
import type { PageProof } from '../src/guide/session.js';
import type { HeadingSizeExperience } from '../src/guide/learned-experience.js';
import { entranceIntent, mentionsSubject } from '../src/guide/experience-map.js';
import type { ScopedEntrance, ScopedLookup } from '../src/guide/experience-map.js';
import type { HighlightOutcome } from '../src/guide/diagnostics.js';

type Port = ReturnType<typeof browser.runtime.connect>;
type PageTarget = NonNullable<ReturnType<ReturnType<typeof createObservation>['resolve']>>;
type TargetCheck = { target: PageTarget; failure?: undefined } | { target?: undefined; failure: HighlightOutcome };

const resultRoles = new Set(['status', 'dialog', 'alertdialog']);
const arrivalRegions = new Set(['main', 'article', 'region', 'dialog', 'alertdialog', 'tabpanel', 'form']);
const headerRegions = new Set(['banner', 'group']);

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
  let observation: ReturnType<typeof createObservation> | undefined;
  let generation = 0;
  let observed = -1;
  let sentIds = new Set<number>();
  const comparedScopes = new Set<number>();
  const linkAddresses = new Map<number, string>();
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
  const notify = (event: PageSignal, click?: RecentClick) => port.postMessage({ event, ...(click ? { click } : {}) });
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
      sentIds.add(node.id);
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

  function clear() {
    clearTimeout(finishTimer);
    finishClick?.abort();
    finishClick = undefined;
    currentTarget = undefined;
    scrollHint = undefined;
    scrolled = false;
    renderer.clear();
  }

  function invalidate(event: 'action' | 'guided-action' | 'boundary' | 'hidden', click?: RecentClick) {
    // 一次操作可能连续触发 click、input、change。撤掉高亮时先记下这一轮要复查的控件。
    if (event === 'boundary' || event === 'hidden') {
      actionTarget = undefined;
      clickedOption = undefined;
      fontSizes.clear();
    } else if (currentTarget !== undefined) {
      actionTarget = currentTarget;
    }
    generation++;
    clear();
    notify(event, click);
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
  }

  const stopWatch = watchPage(document, queueCheck, (event, path) => {
    if (event === 'page-left') {
      invalidate('boundary');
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
    if (event === 'user-click' && path) {
      fontSizes.beforeClick(Boolean(followed));
      const { control, element, evidence } = followed ?? {};
      if (control instanceof HTMLInputElement && element && evidence?.label
        && (evidence.role === 'radio' || evidence.role === 'checkbox') && control.type === evidence.role) {
        recentChoice = { route: location.pathname + location.search, choice: {
          control, element, parent: element.parentElement, form: control.form, name: control.name, label: evidence.label, role: evidence.role,
        } };
      }
      // 网站可能在响应点击时折叠菜单，所以先记住当时可见的分组和选项。
      const choice = followed && observation?.optionGroup(followed.element);
      clickedOption = choice && followed && { element: followed.element, control: followed.control, choice };
      click = describeClick(path, document, followed?.evidence);
    } else if (clickedOption && !path?.includes(clickedOption.element) && !path?.includes(clickedOption.control)) {
      clickedOption = undefined;
    }
    invalidate(followed ? 'guided-action' : 'action', click);
  }, path => Boolean(followedTarget(path)));
  document.addEventListener('scroll', event => {
    if (scrollHint === 'any' || event.target === scrollHint?.element) scrolled = true;
    queueCheck();
  }, { capture: true, signal: events.signal });

  function checkTarget(id: number): TargetCheck {
    const target = observation?.resolve(id);
    if (!target) return { failure: 'target-missing' };
    if (!target.evidence.available) return { failure: 'target-unavailable' };
    if (!target.evidence.viewport) return { failure: 'not-in-viewport' };
    const { element, control } = target;
    const rect = element.getBoundingClientRect();
    // 先核对完整视口和实际命中点，再让 Driver 绘制。
    if (rect.left < 0 || rect.top < 0 || rect.right > innerWidth || rect.bottom > innerHeight) return { failure: 'not-in-viewport' };
    // 文档滚动已用 innerWidth 和 innerHeight 核对，只额外检查页面内部的裁剪容器。
    for (let parent = pageParent(element); parent && parent !== document.scrollingElement; parent = pageParent(parent)) {
      const style = getComputedStyle(parent);
      const box = parent.getBoundingClientRect();
      const clipLeft = box.left + parent.clientLeft;
      const clipTop = box.top + parent.clientTop;
      if (clipsOverflow(style, 'x')
        && !fitsClientRange(rect.left, rect.right, clipLeft, clipLeft + parent.clientWidth)) return { failure: 'clipped' };
      if (clipsOverflow(style, 'y')
        && !fitsClientRange(rect.top, rect.bottom, clipTop, clipTop + parent.clientHeight)) return { failure: 'clipped' };
    }
    // WebGuide 的悬浮控件会给高亮让位，命中检查只关心网页本身的遮挡。
    const root = element.getRootNode();
    function hitsTarget(area: DOMRect) {
      const hit = document.elementsFromPoint((area.left + area.right) / 2, (area.top + area.bottom) / 2)
        .find(node => !isGuideUi(node));
      // 透明输入框可能覆盖关联标签，两者都能接到这次操作。
      return hit && (hit === control || element.contains(hit) || (root instanceof ShadowRoot && root.host === hit));
    }
    if (hitsTarget(rect)) return { target };
    // 多行链接的外框中心可能落在行间空白。用实际文字所在的矩形再检查一次。
    const parts = [...element.getClientRects()];
    if (parts.length > 1 && parts.slice(0, 6).some(part => part.width > 0 && part.height > 0 && hitsTarget(part))) return { target };
    return { failure: 'hit-test-mismatch' };
  }

  function visibleTarget(id: number) { return checkTarget(id).target; }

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
      if (!sentIds.has(other.id)) return false;
      const evidence = observation?.resolve(other.id)?.evidence;
      if (!evidence) return false;
      const scopes = [evidence.region, evidence.object].filter(id => id !== undefined);
      return !scopes.length || scopes.some(id => sentIds.has(id));
    })) return false;

    // 同名时，证明要核对一个确实包含目标、且排除其他候选的区域或对象。
    return scopeIds.some(id => {
      const scope = observation?.resolve(id);
      return !!scope?.evidence.label && (!requireViewport || scope.evidence.viewport) && inside(element, scope.element)
        && alternatives.every(other => !inside(other.element, scope.element));
    });
  }

  async function targetForDisplay(id: number, scopeIds: number[] | undefined, reveal: boolean | undefined,
    record: (outcome: HighlightOutcome) => void, statement?: string) {
    const visible = checkTarget(id);
    if (visible.target) {
      const { target } = visible;
      if (!pointRoles.has(target.evidence.role) || provesScope(target, scopeIds, true, statement)) return target;
      record('scope-unverified');
      return;
    }
    if (!reveal || revealing) { record(visible.failure); return; }
    const source = observation;
    const before = source?.resolve(id);
    if (!source || !before?.evidence.available) { record(visible.failure); return; }
    const isTerm = before.evidence.role === 'term';
    if (!isTerm && !pointRoles.has(before.evidence.role)) { record(visible.failure); return; }
    if (!isTerm && !provesScope(before, scopeIds, false, statement)) { record('scope-unverified'); return; }
    if (!revealVertically(before.element)) { record(visible.failure); return; }

    clear();
    revealing = true;
    const startedIn = generation;
    // 给滚动监听器一次更新列表的机会，再用原编号核对元素、所属区域和真实点击位置。
    await new Promise(resolve => setTimeout(resolve, 80));
    revealing = false;
    if (stopped || document.visibilityState === 'hidden' || observation !== source || generation !== startedIn
      || observed !== generation || !sameContext(source.page().contextKey)) { record('stale-page'); return; }
    const checked = checkTarget(id);
    if (!checked.target) { record(checked.failure); return; }
    if (!isTerm && !provesScope(checked.target, scopeIds, true, statement)) { record('scope-unverified'); return; }
    return checked.target;
  }

  function arrivalScope(identity: Evidence) {
    if (identity.role !== 'heading') return arrivalRegions.has(identity.role) ? observation?.resolve(identity.id) : undefined;
    const object = identity.object === undefined ? undefined : observation?.resolve(identity.object);
    for (let id = identity.region; id !== undefined;) {
      const region = observation?.resolve(id);
      if (!region) return;
      if (arrivalRegions.has(region.evidence.role)) {
        // 列表项里的标题不能借用它外面的主体控件作为已到达的证据。
        return object && !inside(region.element, object.element) ? undefined : region;
      }
      // 正文标题常包在页头。只穿过布局分组，到最近的实际内容区为止。
      if (!headerRegions.has(region.evidence.role)) return;
      id = region.evidence.region;
    }
  }

  function currentPageTab(target: PageTarget, identity: Evidence) {
    if (identity.role !== 'heading' || identity.object !== undefined || target.evidence.role !== 'link'
      || target.control.getAttribute('aria-current') !== 'page' || location.href !== addressAtRead
      || linkAddress(target) !== addressAtRead) return false;
    const heading = observation?.resolve(identity.id);
    const navigation = target.element.closest('nav, [role="navigation"]');
    const header = heading?.element.closest('header, [role="banner"]');
    // 页面标题和自指标签必须在同一个页头。外层站点导航可能也标着当前页。
    return !!header && navigation?.closest('header, [role="banner"]') === header;
  }

  function provesScopedContent(identities: Evidence[], contents: Evidence[],
    acceptsContent: (content: PageTarget, identity: Evidence) => boolean) {
    return identities.some(identity => {
      if (identity.label === identity.role) return false;
      const region = arrivalScope(identity);
      if (!region) return false;
      return contents.some(content => {
        if (content.id === identity.id || (content.label === identity.label && !content.editable) || !content.available) return false;
        const target = observation?.resolve(content.id);
        return !!target && inside(target.element, region.element) && acceptsContent(target, identity);
      });
    });
  }

  function pointScopes(proof: Extract<PageProof, { source: 'point' }>) {
    return proof.checks.filter(check => check.field === 'label' && check.id !== proof.targetId).map(check => check.id);
  }

  function verifies(proof: PageProof, reveal = false, statement?: string) {
    const mayBeOffscreen = reveal && proof.source === 'point';
    const matches = proof.checks.map(check => ({ check, evidence: observation?.resolve(check.id)?.evidence }));
    if (!matches.length || !matches.every(({ check, evidence }) =>
      evidence && (mayBeOffscreen || evidence.viewport
        || (proof.source === 'page' && evidence.stateOnly && (check.field === 'checked' || check.field === 'label')))
      && matchesEvidenceCheck(evidence, check)
      && (check.field !== 'fontSize' || proof.source === 'page'))) {
      return false;
    }
    if (proof.source === 'point') {
      const target = mayBeOffscreen ? observation?.resolve(proof.targetId) : visibleTarget(proof.targetId);
      return Boolean(target?.evidence.available && pointRoles.has(target.evidence.role)
        && matches.some(({ check }) => check.id === proof.targetId && check.field === 'label')
        && provesScope(target, pointScopes(proof), !mayBeOffscreen, statement));
    }
    if (proof.source === 'disclosure') {
      return matches.some(({ check, evidence }) => check.field === 'expanded' && evidence?.label && pointRoles.has(evidence.role));
    }
    const labels = matches.flatMap(({ check, evidence }) => check.field === 'label' && evidence?.label ? [evidence] : []);
    if (proof.source === 'arrival') {
      if (proof.editor) {
        const editors = matches.flatMap(({ check, evidence }) => check.field === 'editable' && check.equals === true
          && evidence?.editable ? [evidence] : []);
        return provesScopedContent(labels, editors, target => target.evidence.editable === true);
      }
      // 文档里的名称和说明是同一组。相邻方法的正文或其他段落中的同名引用不能证明到达。
      const terms = labels.filter(node => node.role === 'term');
      if (terms.length) return terms.some(term => {
        const identity = observation?.resolve(term.id);
        return identity?.evidence.available && labels.some(node => {
          const content = node.role === 'text' && node.available ? observation?.resolve(node.id) : undefined;
          return content && describesTerm(identity.element, content.element);
        });
      });
      // 当前标签可以用已选中状态引用。网页仍须核对 aria-current、同一页头和真实地址。
      const selectedLinks = matches.flatMap(({ check, evidence }) => check.field === 'selected' && check.equals === true
        && evidence?.role === 'link' && evidence.label ? [evidence] : []);
      return provesScopedContent(labels, [...labels, ...selectedLinks], (target, identity) => {
        const { role } = target.evidence;
        return role === 'text' || (role === 'link' ? currentPageTab(target, identity) : pointRoles.has(role));
      });
    }
    // 收起的选择控件可在名称里显示当前值。展开时应核对选项状态。
    const controlShowsResult = matches.some(({ check, evidence }) => {
      if (check.field === 'fontSize') return labels.some(label => label.id === check.id);
      if (check.field === 'checked' || check.field === 'selected') return true;
      if (check.field !== 'label' || !evidence?.label) return false;
      const choiceSummary = evidence.expanded === false && (evidence.role === 'button' || evidence.role === 'combobox');
      return choiceSummary || resultRoles.has(evidence.role) || (evidence.role === 'textbox' && evidence.available);
    });
    // 有些页面用正文声明当前对象。模型引用整句，浏览器复查它仍属于所指界面。
    return controlShowsResult || provesScopedContent(labels, labels,
      target => target.evidence.role === 'text' && target.element.localName === 'p');
  }

  function showStep(target: PageTarget, instruction: string) {
    scrollHint = undefined;
    scrolled = false;
    currentTarget = target.evidence.id;
    renderer.show(target.element, { title: '下一步', instruction });
    signature = summarize(observation!.page().nodes);
    return target.element.classList.contains('driver-active-element');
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

  async function entranceDigest(identity: string) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
    return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  }

  async function handle(command: PageCommand, record: (outcome: HighlightOutcome) => void) {
    if (command.kind === 'compact') { compact.show(command.state); return true; }
    if (command.kind === 'clear') {
      if (command.invalidate) { generation++; clickedOption = undefined; recentChoice = undefined; }
      clear();
      return true;
    }
    if (stopped || document.visibilityState === 'hidden') {
      record(stopped ? 'stale-page' : 'page-hidden');
      return null;
    }
    if (command.kind === 'snapshot') {
      if (command.newRound || !observation) {
        // 等页面稳定后重新解析原目标。脱离文档或被复用的控件会自然失效。
        const focus = actionTarget === undefined ? undefined : observation?.resolve(actionTarget)?.element;
        actionTarget = undefined;
        if (recentChoice?.route !== location.pathname + location.search) recentChoice = undefined;
        observation = createObservation(document, focus, fontSizes, recentChoice?.choice);
      }
      observed = generation;
      goalAtRead = command.goal ?? '';
      const { contextKey, ...page } = observation.page();
      sentIds = new Set();
      comparedScopes.clear();
      linkAddresses.clear();
      rememberEvidence(page.nodes);
      signature = summarize(page.nodes);
      contextAtRead = contextKey;
      addressAtRead = location.href;
      return page;
    }
    // 用户操作之后、侧栏收到事件之前到达的回复也必须作废。
    if (!observation || observed !== generation || !sameContext(observation.page().contextKey)) {
      record('stale-page');
      return null;
    }
    if (command.kind === 'check-open-context') {
      // 地址留在浏览器。链接在模型判断期间若被替换，就不沿用旧编号跳转。
      if (location.href !== addressAtRead) return false;
      if (command.targetId === undefined) return { source: addressAtRead };
      const url = linkAddress(observation?.resolve(command.targetId));
      return url && url === linkAddresses.get(command.targetId) ? { source: addressAtRead, url } : false;
    }
    if (command.kind === 'read') {
      return rememberReads(command.queries.map(query => observation!.read(query)));
    }
    if (command.kind === 'recall-entrances') {
      const source = observation;
      const goal = goalAtRead;
      const entrances = source.recallEntrances(command.entries, goal);
      const lookup = source.recallLookups((command.lookups ?? []).filter(entry => entry.site === location.hostname
        && (!entry.sharedId || isSharedLookupPage(location.href))));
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
        return identity ? [entranceDigest(identity).then(digest =>
          match.entry.repeats?.includes(digest) ? { match, identity } : undefined).catch(() => undefined)] : [];
      }));
      const verified = repeats.filter(match => match !== undefined);
      if (verified.length !== 1 || source !== observation || observed !== generation || stopped || document.hidden) return fallback;
      const { match, identity } = verified[0];
      const target = await targetForDisplay(match.target.id, [match.panel.id], true, record, goal);
      // 滚动可能复用虚拟列表节点，绘制前重新确认地址、控件和对象仍然相同。
      if (!target || source !== observation || observed !== generation || stopped || document.hidden
        || source.entranceIdentity(target.evidence, goal) !== identity) return { reads: [], refresh: true };
      const completed = `已完成。已标出「${target.evidence.label}」。`;
      if (!showFinishedPoint(target, completed)) return { reads: [], refresh: true };
      finishGuide();
      return { reads, completed: { text: completed, targetId: target.evidence.id } };
    }
    if (command.kind === 'recall') {
      const heading = observation.primaryHeading();
      const target = heading && observation.resolve(heading.id);
      // 例如「标准」只会在当前字号较小时把标题放大。已有字号不同，就交回普通引导。
      const currentPx = target && fontSizes.pixels(target.element);
      const entries = command.entries.filter(entry => entry.site === location.hostname
        && (currentPx === undefined || entry.beforePx === currentPx));
      if (!entries.length) return { reads: [], possible: [] };
      const { choice, contradicted } = observation.recallOption(entries);
      const possible = entries.filter(entry => !contradicted.has(entry));
      if (!heading || currentPx === undefined || !choice) return { reads: [], possible };
      const measurement = observation.read({ type: 'inspect', id: heading.id, property: 'fontSize' });
      if (measurement.status !== 'ok') return { reads: [], possible };
      rememberEvidence(choice.nodes);
      rememberEvidence(measurement.nodes);
      const reads = [choice, measurement];
      const [caption, option] = choice.nodes;
      if (command.show && entries.some(entry => entry.reviewed && entry.caption === caption.label && entry.option === option.label)) {
        // 核对分组、测量和绘制在同一次页面消息里完成，避免用跨回合的编号画旧指引。
        const live = checkTarget(option.id).target;
        if (live) {
          const instruction = `在「${caption.label}」中选择「${option.label}」。`;
          if (showStep(live, instruction)) return { reads, possible, shown: { target: live.evidence, instruction } };
          clear();
        }
      }
      return { reads, possible };
    }
    if (command.kind === 'track-scroll') {
      const region = command.id === undefined ? undefined : observation.resolve(command.id);
      // 模型可能只给了文字提示。等一次实际滚动，即使首读仍是相同的控件，也重新补看。
      scrollHint = region && (region.evidence.canScrollUp || region.evidence.canScrollDown)
        ? { id: region.evidence.id, element: region.element, key: scrollKey(region.evidence.id) }
        : 'any';
      return true;
    }

    if (command.kind === 'verify') {
      const statement = command.proofs.length === 1 ? command.finish : undefined;
      if (!command.proofs.every(proof => verifies(proof, command.reveal, statement))) { record('completion-check-failed'); return false; }
      if (!command.finish) return true;
      const point = command.proofs.find(proof => proof.source === 'point');
      let entrance: ScopedEntrance | undefined;
      let lookup: ScopedLookup | undefined;
      if (point) {
        const target = await targetForDisplay(point.targetId, pointScopes(point), command.reveal, record, statement);
        if (!target) return false;
        if (command.reveal && !command.proofs.every(proof => verifies(proof))) { record('completion-check-failed'); return false; }
        const shown = showFinishedPoint(target, command.finish);
        record(shown ? 'shown' : 'not-rendered');
        if (!shown) return false;
        const subject = command.learnEntrance && observation.namedSubject(goalAtRead);
        if (subject) {
          const entry = observation.subjectEntrance(target.evidence, subject)?.entry;
          const intent = entry && entranceIntent(goalAtRead, entry.control.label, subject.label);
          if (entry && intent?.length) {
            entrance = { ...entry, intents: [intent] };
            const identity = crypto.subtle && observation.entranceIdentity(target.evidence, goalAtRead);
            if (identity) {
              const hash = await entranceDigest(identity).catch(() => undefined);
              if (hash) entrance.repeats = [hash];
            }
          }
        }
        if (command.learnLookup && mentionsSubject(goalAtRead, command.learnLookup.term)) {
          lookup = observation.scopedLookup(target.evidence, command.learnLookup);
        }
      } else clear();
      const direction = command.learnHeadingSize;
      const heading = clickedOption && direction && observation.primaryHeading();
      const beforePx = heading && heading.fontSize?.beforeActionPx;
      // 只从已经核验过的终点提炼。另一个标题变了，或只看见选项，都不足以产生经验。
      const experience = clickedOption && heading && direction && beforePx !== undefined && command.proofs.some(proof => proof.source === 'page'
        && proof.checks.some(check => check.id === heading.id && check.field === 'fontSize' && check.equals === direction))
        ? { site: location.hostname, ...clickedOption.choice, direction, beforePx } : undefined;
      finishGuide();
      if (entrance || lookup) return { entrance, lookup, shareLookup: Boolean(lookup && isSharedLookupPage(location.href)) };
      return experience && heading ? { experience, source: { path: location.pathname, heading: heading.label } } : true;
    }

    const decision = command.decision;
    const target = await targetForDisplay(decision.targetId, decision.scopeIds, decision.reveal, record, decision.instruction);
    if (!target) return false;
    record(showStep(target, decision.instruction) ? 'shown' : 'not-rendered');
    return true;
  }

  port.onMessage.addListener(async ({ id, command }: PageRequest) => {
    let highlight: HighlightOutcome | undefined;
    const value = await handle(command, outcome => { highlight = outcome; }).catch(() => null);
    try {
      const response: PageResponse = { id, value, ...(highlightTarget(command) ? { highlight: highlight ?? 'page-error' } : {}) };
      port.postMessage(response);
    } catch {
      // 等待滚动期间可能切换标签页或结束了引导。
    }
  });
  function close() {
    stopped = true;
    stopWatch();
    events.abort();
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
