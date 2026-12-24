/**
 * 【它是干什么的】
 * 运行在 MV3（Chrome 第三代扩展规范）后台的「标签页 ↔ 网页执行脚本」连接桥。
 * 网页引导过程中用户可能点击链接跳转、刷新或打开新标签页，本文件负责把这些碎片化的浏览器事件统一粘合起来，稳定地转交给同一个 `GuideSession`（引导推理会话）。
 *
 * 【上下游关系】
 * - 上游调用：由 `src/guide/controller.ts` 在启动任务时调用 `bindGuide` 建立绑定；`isWebAddress`（普通网页地址判断）也被 `entrypoints/background.ts` 与 `src/guide/window-dock.ts` 复用。
 * - 下游对接：通过浏览器 `scripting`/`tabs`/`webNavigation` API（应用程序接口）按需注入并长连接 `entrypoints/guide-page.ts`，并把页面读写能力与生命周期事件提供给 `src/guide/session.ts`。
 *
 * 【文件内部主要干哪几件事】
 * 1. 地址校验与长连接封装（`isWebAddress`、`readActiveBinding`、`connectPage`）：校验当前标签是否为普通 `http/https`（标准网页协议）网页；在浏览器 `Port`（长连接通道）上用递增编号封装请求/响应通信，区分指令回包与页面主动上报的 `PageSignal`（页面事件）。
 * 2. 按文档精确注入与重连（`attach`、`queueReconnect`、`disconnectPage`）：向活跃标签注入 `guide-page.js` 并拿到浏览器颁发的 `documentId`（单次文档加载唯一编号），按该编号注入样式表并建立专属端口连接，断线后自动尝试重连。
 * 3. 安全开页闸门（`open`）：在允许自动打开网页时，分三步核验权限、来源地址一致性和防重复跳转，确认无误才更新标签页网址。
 * 4. 信号分流与防抖刷新（`onSignal`、`queueRefresh`）：承接网页点击、路由变化、失焦、目标丢失与状态球控制信号，对高频变动做防抖合并，并避开正在整页跳转的过渡窗口。
 * 5. 跨跳转与关联新标签追踪（`onActivated`、`onCreatedNavigationTarget`、`onBeforeNavigate`、`onCommitted`、`dispose`）：识别用户切标签或关标签，自动跟进网页新开的同窗口关联标签页，记录链接跳转与服务端重定向信息，并在结束时卸载全部监听器。
 *
 * 【关键防坑与边界】
 * - `documentId` 与 `generation`（连接代次）双锁：连接和注入样式的每个异步步骤都核对代次和文档编号，防止页面刚好发生跳转时把旧样式或旧指令发给新网页。
 * - 区分主页面与 `iframe`（网页内嵌子窗口）加载：只在 `frameId === 0`（顶层主文档）导航时废弃旧观察，避免页面里的广告或子框架加载误打断正常引导；端口断开时立刻唤醒所有等待中的请求防止死等。
 */
import { browser } from 'wxt/browser';
import type { RecentClick } from '@webguide/shared/guide-protocol';
import { guidePort } from './page-messages.js';
import type { PageCommand, PageResponse, PageSignal } from './page-messages.js';
import type { GuidePage, GuideStatus } from './session.js';
import type { NavigationClick } from './interaction-experience.js';
import type { CompactState } from './control-messages.js';
import type { Interruption } from './diagnostics.js';

type PagePort = ReturnType<typeof browser.tabs.connect>;
type GuideSession = ReturnType<typeof import('./session.js').createGuideSession>;
type GuideControls = { stop(): void; pause(): void; resume(): void; refresh(tabId: number): void;
  away(returnTabId?: number): void };

type Binding = { tabId: number };

export function isWebAddress(url?: string): url is string {
  return /^https?:\/\//.test(url ?? '');
}

export async function readActiveBinding(windowId: number): Promise<(Binding & { site: string }) | undefined> {
  const [tab] = await browser.tabs.query({ windowId, active: true });
  if (tab?.id === undefined || !isWebAddress(tab.url)) return;
  return { tabId: tab.id, site: URL.parse(tab.url)?.hostname ?? '' };
}

/**
 * 在长连接 Port 上封装带单调递增序号的请求/响应 RPC 通道。
 * 区分页面主动推送的 `PageSignal` 事件与指令回包；端口断开时统一以 `null` 唤醒并拒绝所有在途请求，
 * 避免后台会话永久挂起。
 */
function connectPage(port: PagePort,
  onSignal: (event: PageSignal, click?: RecentClick, navigation?: NavigationClick) => void, disconnected: () => void) {
  let lastId = 0;
  const pending = new Map<number, (value: unknown) => void>();
  port.onMessage.addListener((response: PageResponse) => {
    if ('event' in response) {
      onSignal(response.event, response.click, response.navigation);
      return;
    }
    const finish = pending.get(response.id);
    pending.delete(response.id);
    finish?.(response.value);
  });
  port.onDisconnect.addListener(() => {
    for (const finish of pending.values()) finish(null);
    pending.clear();
    disconnected();
  });
  function send<Result>(command: PageCommand): Promise<Result> {
    return new Promise((resolve, reject) => {
      const id = ++lastId;
      pending.set(id, value => {
        if (value === null) reject(new Error('页面已变化，正在重新连接。'));
        else resolve(value as Result);
      });
      try {
        port.postMessage({ id, command });
      } catch (error) {
        pending.delete(id);
        reject(error);
      }
    });
  }
  const page: GuidePage = {
    snapshot: (newRound, goal, retained, allowBaseline, learnInteractions) =>
      send({ kind: 'snapshot', newRound, goal, retained, allowBaseline, learnInteractions }),
    read: queries => send({ kind: 'read', queries }),
    recall: (entries, show) => send({ kind: 'recall', entries, show }),
    recallEntrances: (entries, lookups, allowRepeat) => send({ kind: 'recall-entrances', entries, lookups, allowRepeat }),
    recallInteraction: (entries, shared, finish) => send({ kind: 'recall-interaction', entries, shared, finish }),
    recallNavigation: step => send({ kind: 'recall-navigation', step }),
    apply: decision => send({ kind: 'apply', decision }),
    verify: request => send({ kind: 'verify', ...request }),
    finishDefinition: anchor => send({ kind: 'finish-definition', anchor }),
    trackScroll: id => { void send({ kind: 'track-scroll', id }).catch(() => {}); },
    clear: invalidate => { void send({ kind: 'clear', invalidate }).catch(() => {}); },
  };
  return { page, checkOpenContext: (targetId?: number) =>
    send<{ source: string; url?: string } | false>({ kind: 'check-open-context', targetId }) };
}

// 一个任务可以跨文档继续。这里把浏览器的连接、换页和切换标签事件转给同一个会话。
export function bindGuide(binding: Binding, windowId: number, session: GuideSession, report: (status: GuideStatus) => void,
  mayOpen: () => boolean, controls: GuideControls) {
  let closed = false;
  let connection: PagePort | undefined;
  let opening: PagePort | undefined;
  let lastStyled: string | undefined;
  const relatedTabs = new Set<number>();
  const openedAddresses = new Set<string>();
  let generation = 0;
  let reconnect: ReturnType<typeof setTimeout> | undefined;
  let refresh: ReturnType<typeof setTimeout> | undefined;
  let firstSignal = 0;
  let navigatingTab: number | undefined;
  let committed: { tabId: number; documentId: string; url: string; viaLink: boolean; serverRedirect: boolean } | undefined;

  function cancelRefresh() {
    clearTimeout(refresh);
    refresh = undefined;
    firstSignal = 0;
  }

  /**
   * 对高频页面变化做防抖并避开整页导航窗口：
   * - 连续信号按 200ms 延迟合并，最长不超过 650ms 必须刷新一次；
   * - 若浏览器正在导航（`navigatingTab` / `pendingUrl`）或已提交新文档但新端口尚未接手，
   *   推迟或放弃旧文档刷新，防止在即将销毁的页面上触发无效模型请求。
   */
  function queueRefresh(wait: number, reason: 'user' | 'lost' = 'user') {
    clearTimeout(refresh);
    const scheduled = setTimeout(async () => {
      const tab = await browser.tabs.get(binding.tabId).catch(() => undefined);
      // 等待期间可能已换页、切换标签或收到更新的操作，旧检查不能再推进引导。
      if (refresh !== scheduled) return;
      if (tab?.active && tab.windowId === windowId && (navigatingTab === binding.tabId
        || tab.pendingUrl && tab.pendingUrl !== tab.url)) {
        // 浏览器已经开始换页。等新文档接手，若跳转取消，再回到原文档重新观察。
        queueRefresh(200, reason);
        return;
      }
      cancelRefresh();
      // 提交新文档后等端口交接，别在旧文档重读。重定向期间 pendingUrl 可能暂时为空。
      if (committed?.tabId === binding.tabId && committed.documentId !== lastStyled) return;
      if (tab?.active && tab.windowId === windowId) void session.refresh(reason);
    }, wait);
    refresh = scheduled;
  }

  function disconnectPage(trigger: Interruption) {
    generation++;
    cancelRefresh();
    const old = connection;
    connection = undefined;
    opening = undefined;
    session.detach(trigger);
    old?.disconnect();
  }

  function onSignal(event: PageSignal, click?: RecentClick, navigation?: NavigationClick) {
    if (event === 'alive') return;
    if (event === 'stop-guide') { controls.stop(); return; }
    if (event === 'pause-guide') { cancelRefresh(); controls.pause(); return; }
    if (event === 'resume-guide') { cancelRefresh(); controls.resume(); return; }
    if (event === 'hidden') {
      // 窗口退到后台时废弃旧观察，等同一页面重新可见后再读取。
      session.invalidate(false, undefined, 'page-hidden');
      cancelRefresh();
      return;
    }
    if (event === 'action' || event === 'guided-action' || event === 'route' || event === 'boundary' || event === 'visible' || event === 'scroll') {
      if (event !== 'scroll') {
        const trigger = event === 'route' ? 'page-route'
          : event === 'boundary' ? 'navigation' : event === 'visible' ? 'new-round' : 'page-action';
        session.invalidate(event === 'guided-action', click, trigger, navigation);
      }
      firstSignal ||= Date.now();
      queueRefresh(Math.min(200, Math.max(0, 650 - (Date.now() - firstSignal))));
    } else if (!opening && refresh === undefined) {
      if (event === 'lost') {
        // 旧位置立即失效。等页面变化和用户操作合流，再读新的位置。
        session.invalidate(false, undefined, 'target-lost');
        queueRefresh(240, 'lost');
      } else {
        void session.refresh('soft');
      }
    }
  }

  function queueReconnect(wait = 200) {
    clearTimeout(reconnect);
    if (!closed) reconnect = setTimeout(() => { void attach(); }, wait);
  }

  async function attach() {
    if (closed || connection) return;
    // 只接入仍有权限的页面。用浏览器返回的 documentId 严格绑定脚本、样式和端口：
    // 任一异步步骤期间若标签页换了文档或被新连接取代（generation 递增），旧流程立即退出，
    // 防止把样式或指令错发给刚刚跳转的新页面。
    const { tabId } = binding;
    const attempt = ++generation;
    try {
      const tab = await browser.tabs.get(tabId);
      if (attempt !== generation) return;
      if (!tab.active || tab.windowId !== windowId) {
        controls.away(tabId);
        report({ kind: 'paused', text: '切换到了其他标签页，原任务已暂停。' });
        return;
      }
      controls.away();
      if (!isWebAddress(tab.url)) {
        report({ kind: 'paused', text: '暂时读不到当前网页。切到可访问的网页后继续引导。' });
        return;
      }
      const { origin } = new URL(tab.url);
      if (tab.pendingUrl && tab.pendingUrl !== tab.url) return;
      // 控件可能已经可用，浏览器的 document_idle 仍在等网站的脚本。
      const [injected] = await browser.scripting.executeScript({ target: { tabId }, files: ['guide-page.js'], injectImmediately: true });
      if (attempt !== generation) return;
      const nextDocument = injected?.documentId;
      if (!nextDocument) throw new Error('页面暂时无法连接。');
      const current = await browser.tabs.get(tabId);
      if (attempt !== generation || !current.active || current.url !== tab.url
        || (current.pendingUrl && current.pendingUrl !== current.url)) return;
      if (lastStyled !== nextDocument) {
        await browser.scripting.insertCSS({
          target: { tabId, documentIds: [nextDocument] }, files: ['assets/page-agent-style.css'],
        });
        if (attempt !== generation) return;
        lastStyled = nextDocument;
      }
      const port = browser.tabs.connect(tabId, { name: guidePort, documentId: nextDocument });
      connection = port;
      const { page, checkOpenContext } = connectPage(port, (event, click, navigation) => {
        if (connection === port) onSignal(event, click, navigation);
      }, () => {
        if (connection === port) {
          disconnectPage('connection-lost');
          queueReconnect();
        }
      });
      controls.refresh(tabId);
      void session.attach({
        ...page,
        async open(entry, signal) {
          // 防欺骗与防误跳三段校验：先查当前会话是否仍允许开页，再核对内容脚本上报的源地址与
          // 浏览器实时标签页状态一致（防止页面篡改或切页竞态），最后拦截重复跳转及会冲掉查询参数的同路径经验地址。
          if (!mayOpen()) return false;
          const link = 'targetId' in entry;
          const context = await checkOpenContext(link ? entry.targetId : undefined);
          if (!context) return false;
          const destination = URL.parse((link ? context.url : entry.url) ?? '');
          if (!destination || !['https:', 'http:'].includes(destination.protocol)
            || destination.username || destination.password) return false;
          const catalogOrigin = 'sourceOrigin' in entry ? entry.sourceOrigin : undefined;
          if (catalogOrigin && catalogOrigin !== origin) return false;
          const currentTab = await browser.tabs.get(tabId);
          const currentPage = URL.parse(currentTab.url ?? '');
          // 1. 权限、取消信号与端口归属检查
          if (!mayOpen() || signal.aborted || connection !== port) return false;
          // 2. 活跃标签、窗口归属、源地址一致性与导航竞态检查
          if (!currentTab.active || currentTab.windowId !== windowId || currentTab.url !== context.source
            || !currentPage || currentPage.origin !== origin
            || (currentTab.pendingUrl && currentTab.pendingUrl !== currentTab.url)) return false;
          // 3. 防重复开页，以及经验地址同路径时保留当前查询参数（避免重置所选账号）
          if (currentPage.href === destination.href || openedAddresses.has(destination.href)
            || (catalogOrigin && origin === destination.origin && currentPage.pathname === destination.pathname)) return false;
          openedAddresses.add(destination.href);
          opening = port;
          try {
            await browser.tabs.update(tabId, { url: destination.href });
            // 等浏览器提交新文档。跳转若取消，也会在待跳转地址消失后重读原页。
            if (connection === port) queueRefresh(200);
          } catch (error) {
            openedAddresses.delete(destination.href);
            throw error;
          } finally {
            if (opening === port) opening = undefined;
          }
          return true;
        },
      }, (() => {
        const matchedCommit = committed?.tabId === tabId
          && committed.documentId === nextDocument
          && committed.url === tab.url
          ? committed : undefined;
        return {
          id: nextDocument,
          tabId,
          address: tab.url,
          viaLink: Boolean(matchedCommit?.viaLink),
          serverRedirect: Boolean(matchedCommit?.serverRedirect),
        };
      })());
    } catch {
      if (generation === attempt) report({ kind: 'paused', text: '当前网页暂时无法连接，可以选择继续引导。' });
    }
  }

  function onUpdated(tabId: number, change: { status?: string; url?: string }) {
    if (tabId !== binding.tabId) {
      if (change.url || change.status === 'complete') void followRelatedTab(tabId);
      return;
    }
    if ((change.url || change.status) && !connection) queueReconnect();
  }

  function onActivated(info: { tabId: number; windowId: number }) {
    if (info.windowId !== windowId) return;
    if (info.tabId === binding.tabId) queueReconnect(0);
    else {
      disconnectPage('tab-switch');
      // 标签激活和新标签来源事件可能先后到达，给同一次跳转留一点时间。
      queueReconnect();
      void followRelatedTab(info.tabId);
    }
  }

  function onRemoved(tabId: number) {
    relatedTabs.delete(tabId);
    if (tabId !== binding.tabId) return;
    disconnectPage('tab-closed');
    controls.away();
    report({ kind: 'paused', text: '原标签页已关闭。切到要引导的网页后继续。' });
  }

  async function followRelatedTab(tabId: number) {
    if (closed || !relatedTabs.has(tabId)) return;
    const source = binding;
    const tab = await browser.tabs.get(tabId).catch(() => undefined);
    if (closed || source !== binding || !tab?.active || tab.windowId !== windowId || !isWebAddress(tab.url)) return;
    disconnectPage('navigation');
    binding = { tabId };
    relatedTabs.clear();
    queueReconnect(0);
  }

  function onCreatedNavigationTarget({ sourceTabId, tabId }: { sourceTabId: number; tabId: number }) {
    if (sourceTabId !== binding.tabId) return;
    // 用浏览器确认来源。网站用 noopener 打开新标签时，也能关联到当前任务。
    relatedTabs.add(tabId);
    void followRelatedTab(tabId);
  }

  function onBeforeNavigate(details: { tabId: number; frameId: number }) {
    if (details.tabId !== binding.tabId || details.frameId !== 0) return;
    navigatingTab = details.tabId;
    // 标签页的 loading 也可能来自 iframe。只有主文档导航需要撤销旧观察。
    session.invalidate(false, undefined, 'navigation');
  }

  function onCommitted(details: Parameters<Parameters<typeof browser.webNavigation.onCommitted.addListener>[0]>[0]) {
    if (details.tabId !== binding.tabId || details.frameId !== 0) return;
    navigatingTab = undefined;
    // 和真实点击配对。服务端转址单独交给会话核对，手输地址、刷新和历史记录不参与。
    const viaLink = details.transitionType === 'link';
    const qualifiers = details.transitionQualifiers;
    committed = details.documentId ? { tabId: details.tabId, documentId: details.documentId, url: details.url,
      viaLink: viaLink && qualifiers.length === 0,
      serverRedirect: viaLink && qualifiers.length === 1 && qualifiers[0] === 'server_redirect' } : undefined;
  }

  function onNavigationError(details: { tabId: number; frameId: number }) {
    if (details.tabId !== navigatingTab || details.frameId !== 0) return;
    navigatingTab = undefined;
    if (connection) queueRefresh(200);
  }

  browser.tabs.onUpdated.addListener(onUpdated);
  browser.tabs.onActivated.addListener(onActivated);
  browser.tabs.onRemoved.addListener(onRemoved);
  browser.webNavigation.onBeforeNavigate.addListener(onBeforeNavigate);
  browser.webNavigation.onCommitted.addListener(onCommitted);
  browser.webNavigation.onErrorOccurred.addListener(onNavigationError);
  browser.webNavigation.onCreatedNavigationTarget.addListener(onCreatedNavigationTarget);
  void attach();
  return {
    showCompact(state?: CompactState) {
      try { connection?.postMessage({ id: 0, command: { kind: 'compact', state } }); }
      catch { /* 页面已离开，下一次连接会收到最新状态。 */ }
    },
    dispose(trigger: Interruption) {
      closed = true;
      clearTimeout(reconnect);
      disconnectPage(trigger);
      browser.tabs.onUpdated.removeListener(onUpdated);
      browser.tabs.onActivated.removeListener(onActivated);
      browser.tabs.onRemoved.removeListener(onRemoved);
      browser.webNavigation.onBeforeNavigate.removeListener(onBeforeNavigate);
      browser.webNavigation.onCommitted.removeListener(onCommitted);
      browser.webNavigation.onErrorOccurred.removeListener(onNavigationError);
      browser.webNavigation.onCreatedNavigationTarget.removeListener(onCreatedNavigationTarget);
    },
  };
}
