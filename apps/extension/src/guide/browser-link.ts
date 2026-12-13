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

export type Binding = { tabId: number };

function isWebAddress(url?: string): url is string {
  return /^https?:\/\//.test(url ?? '');
}

export async function readActiveBinding(windowId: number): Promise<(Binding & { site: string }) | undefined> {
  const [tab] = await browser.tabs.query({ windowId, active: true });
  if (tab?.id === undefined || !isWebAddress(tab.url)) return;
  return { tabId: tab.id, site: URL.parse(tab.url)?.hostname ?? '' };
}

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
    // 只接入仍有权限的页面。用浏览器返回的 documentId 绑定脚本、样式和端口。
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
          // 经验地址只补入口。已经同路径时保留当前查询参数，避免重置所选账号。
          if (!mayOpen() || signal.aborted || connection !== port || currentTab.url !== context.source
            || !currentTab.active || currentTab.windowId !== windowId
            || currentPage?.origin !== origin || currentPage.href === destination.href || openedAddresses.has(destination.href)
            || (catalogOrigin && origin === destination.origin && currentPage.pathname === destination.pathname)
            || (currentTab.pendingUrl && currentTab.pendingUrl !== currentTab.url)) return false;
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
      }, { id: nextDocument, tabId, address: tab.url!, viaLink: committed?.tabId === tabId
        && committed.documentId === nextDocument && committed.url === tab.url && committed.viaLink,
        serverRedirect: committed?.tabId === tabId && committed.documentId === nextDocument
          && committed.url === tab.url && committed.serverRedirect });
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
