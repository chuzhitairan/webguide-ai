import { browser } from 'wxt/browser';
import { dockMessage, goalDraftKey } from './control-messages.js';
import type { DockPageUpdate } from './control-messages.js';

type Dock = { tabId?: number; token: string; popup?: { id?: number }; folded?: boolean };
type DockEvents = {
  expanded(windowId: number): void;
  closed(windowId: number): Promise<unknown>;
  checkTaskTab(windowId: number): Promise<void>;
  taskOnAnotherTab(windowId: number): boolean;
};

// 网页卡片、小窗口和收起后的球都是同一窗口的显示方式。引导任务由 controller 管理。
export function createWindowDock(extensionOrigin: string, events: DockEvents) {
  const docks = new Map<number, Dock | null>();
  const dockKey = (windowId: number) => `webguide-dock:${windowId}`;
  const popupOwnerKey = (popupId: number) => `webguide-popup-owner:${popupId}`;

  async function getDock(windowId: number): Promise<Dock | undefined> {
    const cached = docks.get(windowId);
    if (cached !== undefined) return cached ?? undefined;
    const key = dockKey(windowId);
    const stored = (await browser.storage.session.get(key))[key] as Dock | undefined;
    // 弹出卡片后，用户可能等一会儿才输入。后台休眠后仍能认回这张卡片。
    if (docks.has(windowId)) return docks.get(windowId) ?? undefined;
    docks.set(windowId, stored ?? null);
    return stored;
  }

  async function rememberDock(windowId: number, dock: Dock) {
    docks.set(windowId, dock);
    await browser.storage.session.set({ [dockKey(windowId)]: dock });
  }

  function sendPage(tabId: number, message: DockPageUpdate) {
    return browser.tabs.sendMessage<DockPageUpdate, boolean>(tabId, message);
  }

  function hideDockPage(tabId?: number, kind: 'hide' | 'close' = 'hide') {
    if (tabId !== undefined) void sendPage(tabId, { type: dockMessage, kind }).catch(() => {});
  }

  function discardDock(dock: Dock, kind: 'hide' | 'close' = 'hide') {
    hideDockPage(dock.tabId, kind);
    if (dock.popup?.id !== undefined) void browser.windows.remove(dock.popup.id).catch(() => {});
  }

  async function closeDock(windowId: number, dock: Dock | undefined) {
    if (dock && docks.get(windowId) !== dock) return;
    const closed = events.closed(windowId);
    if (dock) {
      // 先忘掉停靠状态，换页回调就不会重新挂出球。
      docks.set(windowId, null);
      discardDock(dock, 'close');
      await browser.storage.session.remove([dockKey(windowId), goalDraftKey(windowId)]);
    }
    await closed;
  }

  function dockUrl(windowId: number, dock: Dock) {
    return `${extensionOrigin}/dock.html?window=${windowId}&token=${dock.token}`;
  }

  async function renderDockPage(windowId: number, dock: Dock) {
    const { tabId, folded } = dock;
    if (tabId === undefined) return;
    const isCurrent = () => docks.get(windowId) === dock && dock.tabId === tabId && dock.folded === folded;
    const show = () => sendPage(tabId, folded
      ? { type: dockMessage, kind: 'fold', taskPaused: events.taskOnAnotherTab(windowId) }
      : { type: dockMessage, kind: 'show', url: dockUrl(windowId, dock) });
    if (isCurrent() && !await show().catch(() => false)) {
      if (!isCurrent()) return;
      await browser.scripting.executeScript({ target: { tabId }, files: ['dock-page.js'] });
      if (isCurrent()) await show();
    }
  }

  async function followDock(windowId: number, tabId: number) {
    const dock = await getDock(windowId);
    if (!dock || dock.popup) return;
    const tab = await browser.tabs.get(tabId);
    if (docks.get(windowId) !== dock || !tab.active || tab.windowId !== windowId || !/^https?:\/\//.test(tab.url ?? '')) return;
    void events.checkTaskTab(windowId).catch(() => {});
    if (dock.tabId !== tabId) {
      hideDockPage(dock.tabId);
      dock.tabId = tabId;
      await rememberDock(windowId, dock);
    }
    await renderDockPage(windowId, dock);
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
    const previous = await getDock(windowId);
    if (previous?.popup) {
      if (previous.popup.id === undefined || await restoreDockWindow(windowId, previous)) return;
    }
    if (previous) discardDock(previous);
    const popup: NonNullable<Dock['popup']> = {};
    const dock: Dock = { tabId, token: crypto.randomUUID(), popup };
    await rememberDock(windowId, dock);
    try {
      const opened = await browser.windows.create({ type: 'popup', url: dockUrl(windowId, dock), width: 372, height: 500 });
      popup.id = opened?.id;
      if (docks.get(windowId) === dock) {
        // 即使后台休眠，系统关闭小窗口时也能找到原来的引导窗口。
        const owner = popup.id === undefined ? {} : { [popupOwnerKey(popup.id)]: windowId };
        await browser.storage.session.set({ [dockKey(windowId)]: dock, ...owner });
        if (docks.get(windowId) === dock) events.expanded(windowId);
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
    const previous = await getDock(windowId);
    if (previous?.tabId === tabId && previous.popup && await restoreDockWindow(windowId, previous)) return;
    const dock = previous?.tabId === tabId && !previous.popup ? previous : { tabId, token: crypto.randomUUID() };
    if (previous && previous !== dock) discardDock(previous);
    dock.folded = undefined;
    await rememberDock(windowId, dock);
    try {
      await renderDockPage(windowId, dock);
      if (docks.get(windowId) === dock && !dock.folded) events.expanded(windowId);
    } catch {
      if (docks.get(windowId) === dock && !dock.folded) await showDockWindow(windowId, tabId);
    }
  }

  async function foldDock(windowId: number, dock: Dock) {
    if (docks.get(windowId) !== dock) return;
    dock.folded = true;
    await rememberDock(windowId, dock);
    if (docks.get(windowId) !== dock || !dock.folded) return;
    if (dock.popup?.id !== undefined) await browser.windows.update(dock.popup.id, { state: 'minimized' });
    if (dock.folded) await renderDockPage(windowId, dock);
  }

  async function windowRemoved(windowId: number) {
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
    getDock, closeDock, dockUrl, followDock, showDockWindow, showDock, foldDock, sendPage, windowRemoved,
  };
}
