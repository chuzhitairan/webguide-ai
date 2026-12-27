/**
 * 单窗口浮窗形态管理器与安全登记中心（`createWindowDock`），运行于后台 Service Worker（后台事件脚本），统一调度内嵌卡片、降级独立小窗与悬浮球。
 *
 * 协作关系：`entrypoints/background.ts` → 本模块 → `entrypoints/dock-page.ts`、`dock.html`（`entrypoints/dock/main.tsx`）、`storage.session`（会话级存储）
 * 核心职责：
 * 1. 休眠恢复与缓存（`getDock`、`rememberDock`、`current`）：按窗口维护停靠状态，后台唤醒后从 `storage.session` 恢复既有卡片或小窗口记录。
 * 2. 身份校验与登记握手（`matchesDock`、`registerDock`、`authorizedDock`）：核验 `MessageSender`（消息发送方身份）的扩展编号、来源地址、`frameId`（框架编号）及随机 `registration` 口令，并绑定 `documentId`（文档唯一编号）。
 * 3. 网页浮窗渲染与按需注入（`renderDockPage`、`sendPage`）：向活跃标签顶层文档下发显示或折叠指令，未挂载宿主时自动注入 `dock-page.js` 后重发。
 * 4. 展开、降级、折叠与跟随（`showDock`、`showDockWindow`、`foldDock`、`followDock`）：展开前探活防篡改、嵌入失败降级为独立小窗、收起折成悬浮球并随标签切换自动迁移。
 * 5. 关闭与窗口销毁联动（`closeDock`、`windowRemoved`）：统一清理停靠记录与目标草稿，并在用户关闭独立小窗时结束对应引导任务。
 * 约束边界：顶层 `parentDocumentId` 随整页刷新变化时立即轮换 `registration` 口令并作废旧 `documentId`；小窗归属映射同步写入 `storage.session`，确保后台休眠后关闭小窗仍能准确回收原窗口任务。
 */
import { browser } from 'wxt/browser';
import type { Browser } from 'wxt/browser';
import { isWebAddress } from './browser-link.js';
import { dockMessage, goalDraftKey } from './control-messages.js';
import type { DockPageUpdate } from './control-messages.js';

type Dock = { tabId?: number; registration: string; documentId?: string; parentDocumentId?: string;
  popup?: { id?: number }; folded?: boolean };
type DockEvents = {
  expanded(windowId: number): void;
  closed(windowId: number): Promise<unknown>;
  checkTaskTab(windowId: number): Promise<void>;
  taskOnAnotherTab(windowId: number): boolean;
};

// 网页卡片、小窗口和收起后的球都是同一窗口的显示方式。引导任务由 controller 管理。
export function createWindowDock(extensionOrigin: string, events: DockEvents) {
  const docks = new Map<number, Dock | null>();
  const revisions = new Map<number, number>();
  const bump = (windowId: number) => {
    const next = (revisions.get(windowId) ?? 0) + 1;
    revisions.set(windowId, next);
    return next;
  };
  const dockKey = (windowId: number) => `webguide-dock:${windowId}`;
  const popupOwnerKey = (popupId: number) => `webguide-popup-owner:${popupId}`;

  async function getDock(windowId: number): Promise<Dock | undefined> {
    const cached = docks.get(windowId);
    if (cached !== undefined) return cached ?? undefined;
    const key = dockKey(windowId);
    const stored = (await browser.storage.session.get(key))[key] as Dock | undefined;
    // 弹出卡片后，用户可能等一会儿才输入。后台休眠后仍能认回这张卡片。
    if (docks.has(windowId)) return docks.get(windowId) ?? undefined;
    if (stored) stored.registration ??= crypto.randomUUID();
    docks.set(windowId, stored ?? null);
    return stored;
  }

  async function rememberDock(windowId: number, dock: Dock) {
    docks.set(windowId, dock);
    await browser.storage.session.set({ [dockKey(windowId)]: dock });
  }

  function sendPage(tabId: number, message: DockPageUpdate, documentId?: string) {
    return browser.tabs.sendMessage<DockPageUpdate, boolean>(tabId, message, { frameId: 0, documentId });
  }

  function hideDockPage(tabId?: number, kind: 'hide' | 'close' = 'hide', documentId?: string) {
    if (tabId !== undefined) void sendPage(tabId, { type: dockMessage, kind }, documentId).catch(() => {});
  }

  function discardDock(dock: Dock, kind: 'hide' | 'close' = 'hide') {
    hideDockPage(dock.tabId, kind, dock.parentDocumentId);
    if (dock.popup?.id !== undefined) void browser.windows.remove(dock.popup.id).catch(() => {});
  }

  async function closeDock(windowId: number, dock: Dock | undefined) {
    if (dock && docks.get(windowId) !== dock) return;
    bump(windowId);
    const closed = events.closed(windowId);
    if (dock) {
      // 先忘掉停靠状态，换页回调就不会重新挂出球。
      docks.set(windowId, null);
      discardDock(dock, 'close');
      await browser.storage.session.remove([dockKey(windowId), goalDraftKey(windowId)]);
    }
    await closed;
  }

  function dockUrl(windowId: number) {
    return `${extensionOrigin}/dock.html?window=${windowId}`;
  }

  function matchesDock(windowId: number, dock: Dock, sender: Browser.runtime.MessageSender) {
    if (dock.folded || sender.id !== browser.runtime.id || sender.url !== dockUrl(windowId)
      || !sender.documentId || typeof sender.frameId !== 'number') return false;
    if (dock.popup) return dock.popup.id !== undefined && sender.frameId === 0 && sender.tab?.windowId === dock.popup.id;
    return sender.frameId > 0 && dock.tabId === sender.tab?.id && sender.tab?.windowId === windowId;
  }

  async function registerDock(windowId: number, sender: Browser.runtime.MessageSender, registration?: string) {
    const dock = await getDock(windowId);
    if (!dock || docks.get(windowId) !== dock || !matchesDock(windowId, dock, sender)
      || (!dock.popup && registration !== dock.registration)
      || (dock.documentId && sender.documentId !== dock.documentId)) return false;
    // URL 只负责找到界面。只有经过扩展内部交接的页面可以登记这个浏览器文档编号。
    dock.documentId = sender.documentId;
    await rememberDock(windowId, dock);
    return docks.get(windowId) === dock && matchesDock(windowId, dock, sender) && dock.documentId === sender.documentId;
  }

  async function authorizedDock(windowId: number, sender: Browser.runtime.MessageSender) {
    const dock = await getDock(windowId);
    if (dock && docks.get(windowId) === dock && matchesDock(windowId, dock, sender) && dock.documentId === sender.documentId) return dock;
  }

  async function renderDockPage(windowId: number, dock: Dock, expectedRevision?: number) {
    const { tabId, folded } = dock;
    if (tabId === undefined) return;
    const isCurrent = () => docks.get(windowId) === dock && dock.tabId === tabId && dock.folded === folded
      && (expectedRevision === undefined || revisions.get(windowId) === expectedRevision);
    const parent = await browser.webNavigation.getFrame({ tabId, frameId: 0 });
    if (!isCurrent()) return;
    const parentDocumentId = parent?.documentId;
    if (!parentDocumentId) return;
    if (!dock.popup && dock.parentDocumentId !== parentDocumentId) {
      // 标签页编号可跨刷新保留，父文档编号则随整页加载变化。
      dock.parentDocumentId = parentDocumentId;
      dock.registration = crypto.randomUUID();
      dock.documentId = undefined;
      await rememberDock(windowId, dock);
    }
    const show = () => sendPage(tabId, folded
      ? { type: dockMessage, kind: 'fold', taskPaused: events.taskOnAnotherTab(windowId) }
      : { type: dockMessage, kind: 'show', url: dockUrl(windowId), registration: dock.registration }, parentDocumentId);
    if (isCurrent() && !await show().catch(() => false)) {
      if (!isCurrent()) return;
      await browser.scripting.executeScript({ target: { tabId, documentIds: [parentDocumentId] }, files: ['dock-page.js'] });
      if (isCurrent()) await show();
    }
  }

  async function followDock(windowId: number, tabId: number) {
    const rev = bump(windowId);
    const dock = await getDock(windowId);
    if (!dock || dock.popup || revisions.get(windowId) !== rev) return;
    const tab = await browser.tabs.get(tabId);
    if (revisions.get(windowId) !== rev || docks.get(windowId) !== dock || !tab.active || tab.windowId !== windowId || !isWebAddress(tab.url)) return;
    void events.checkTaskTab(windowId).catch(() => {});
    if (dock.tabId !== tabId) {
      hideDockPage(dock.tabId, 'hide', dock.parentDocumentId);
      dock.tabId = tabId;
      dock.parentDocumentId = undefined;
      dock.documentId = undefined;
      await rememberDock(windowId, dock);
      if (revisions.get(windowId) !== rev) return;
    }
    await renderDockPage(windowId, dock, rev);
  }

  async function restoreDockWindow(windowId: number, dock: Dock) {
    const popupId = dock.popup?.id;
    if (popupId === undefined) return false;
    if (!await browser.windows.update(popupId, { state: 'normal', focused: true }).catch(() => undefined)) return false;
    if (docks.get(windowId) === dock) {
      dock.folded = undefined;
      hideDockPage(dock.tabId);
      await rememberDock(windowId, dock);
      events.expanded(windowId);
    }
    return true;
  }

  async function showDockWindow(windowId: number, tabId?: number) {
    const rev = bump(windowId);
    const previous = await getDock(windowId);
    if (revisions.get(windowId) !== rev) return;
    if (previous?.popup) {
      if (previous.popup.id === undefined || await restoreDockWindow(windowId, previous)) return;
    }
    if (revisions.get(windowId) !== rev) return;
    if (previous) discardDock(previous);
    const popup: NonNullable<Dock['popup']> = {};
    const dock: Dock = { tabId, registration: crypto.randomUUID(), popup };
    await rememberDock(windowId, dock);
    if (revisions.get(windowId) !== rev) return;
    try {
      const opened = await browser.windows.create({ type: 'popup', url: dockUrl(windowId), width: 372, height: 500 });
      popup.id = opened?.id;
      if (docks.get(windowId) === dock && revisions.get(windowId) === rev) {
        // 即使后台休眠，系统关闭小窗口时也能找到原来的引导窗口。
        const owner = popup.id === undefined ? {} : { [popupOwnerKey(popup.id)]: windowId };
        await browser.storage.session.set({ [dockKey(windowId)]: dock, ...owner });
        if (docks.get(windowId) === dock && revisions.get(windowId) === rev) events.expanded(windowId);
      } else if (popup.id !== undefined) {
        await browser.windows.remove(popup.id).catch(() => {});
      }
    } catch (error) {
      if (docks.get(windowId) === dock) {
        docks.delete(windowId);
        await browser.storage.session.remove(dockKey(windowId));
      }
      throw error;
    }
  }

  async function showDock(windowId: number, tabId: number) {
    const rev = bump(windowId);
    const previous = await getDock(windowId);
    if (revisions.get(windowId) !== rev) return;
    if (previous?.tabId === tabId && previous.popup && await restoreDockWindow(windowId, previous)) return;
    if (revisions.get(windowId) !== rev) return;
    const sameTab = previous?.tabId === tabId && !previous.popup ? previous : undefined;
    const dock = sameTab ?? { tabId, registration: crypto.randomUUID() };
    if (previous && previous !== dock) discardDock(previous);
    if (sameTab?.documentId) {
      const intact = await sendPage(tabId, { type: dockMessage, kind: 'check-card' }, dock.parentDocumentId).catch(() => false);
      if (revisions.get(windowId) !== rev || docks.get(windowId) !== dock || dock.tabId !== tabId) return;
      if (!intact) {
        // 正常收起保留卡片里的输入。文档被换过时由本次用户操作重新登记。
        dock.registration = crypto.randomUUID();
        dock.documentId = undefined;
      }
    }
    dock.folded = undefined;
    await rememberDock(windowId, dock);
    if (revisions.get(windowId) !== rev) return;
    try {
      await renderDockPage(windowId, dock, rev);
      if (revisions.get(windowId) === rev && docks.get(windowId) === dock && !dock.folded) events.expanded(windowId);
    } catch {
      if (revisions.get(windowId) === rev && docks.get(windowId) === dock && !dock.folded) await showDockWindow(windowId, tabId);
    }
  }

  async function foldDock(windowId: number, dock: Dock) {
    if (docks.get(windowId) !== dock) return;
    const rev = bump(windowId);
    dock.folded = true;
    await rememberDock(windowId, dock);
    if (revisions.get(windowId) !== rev || docks.get(windowId) !== dock || !dock.folded) return;
    if (dock.popup?.id !== undefined) await browser.windows.update(dock.popup.id, { state: 'minimized' });
    if (revisions.get(windowId) === rev && dock.folded) await renderDockPage(windowId, dock, rev);
  }

  async function windowRemoved(windowId: number) {
    bump(windowId);
    revisions.delete(windowId);
    const dock = docks.get(windowId);
    if (dock) discardDock(dock);
    docks.delete(windowId);
    // 从系统标题栏关闭小窗口，与卡片菜单里的「关闭」走同一条清理路径。
    // 主动换显示方式时，旧小窗口已从状态中替换，不会结束任务。
    const ownerKey = popupOwnerKey(windowId);
    const openOwner = [...docks].find(([, opened]) => opened?.popup?.id === windowId)?.[0];
    const owner = openOwner ?? (await browser.storage.session.get(ownerKey))[ownerKey];
    const current = typeof owner === 'number' ? await getDock(owner) : undefined;
    await Promise.all([
      typeof owner === 'number' && current?.popup?.id === windowId ? closeDock(owner, current) : undefined,
      browser.storage.session.remove([dockKey(windowId), goalDraftKey(windowId), ownerKey]),
    ]);
  }

  return {
    current: (windowId: number) => docks.get(windowId) ?? undefined,
    getDock, closeDock, registerDock, authorizedDock, followDock, showDockWindow, showDock, foldDock, sendPage, windowRemoved,
  };
}
