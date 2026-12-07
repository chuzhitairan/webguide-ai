import { defineBackground } from 'wxt/utils/define-background';
import { browser } from 'wxt/browser';
import { controlMessage, dockClose, dockFallback, dockMessage, dockRestore, expandGuide, goalDraftKey, guideUpdate, nativePanelPort } from '../src/guide/control-messages.js';
import type { GuideControl } from '../src/guide/control-messages.js';
import { createGuideController } from '../src/guide/controller.js';

type SidePanel = typeof browser.sidePanel & {
  close?: (options: { windowId: number }) => Promise<void>;
  onClosed?: { addListener(listener: (info: { windowId: number }) => void): void };
};
type Dock = { tabId?: number; token: string; popup?: { id?: number }; folded?: boolean };

export default defineBackground(() => {
  const sidePanel: SidePanel = browser.sidePanel;
  const controllers = new Map<number, ReturnType<typeof createGuideController>>();
  const docks = new Map<number, Dock | null>();
  const nativePanels = new Map<number, Set<ReturnType<typeof browser.runtime.connect>>>();
  const extensionOrigin = `chrome-extension://${browser.runtime.id}`;
  const nativeUrl = `${extensionOrigin}/sidepanel.html`;
  const dockKey = (windowId: number) => `webguide-dock:${windowId}`;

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

  function hideDockPage(tabId?: number, kind: 'hide' | 'close' = 'hide') {
    if (tabId !== undefined) void browser.tabs.sendMessage(tabId, { type: dockMessage, kind }).catch(() => {});
  }

  function discardDock(dock: Dock, kind: 'hide' | 'close' = 'hide') {
    hideDockPage(dock.tabId, kind);
    if (dock.popup?.id !== undefined) void browser.windows.remove(dock.popup.id).catch(() => {});
  }

  async function closeDock(windowId: number, dock: Dock | undefined) {
    if (dock && docks.get(windowId) !== dock) return;
    const closed = controllers.get(windowId)?.control({ kind: 'close-dock' });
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
    const show = () => browser.tabs.sendMessage(tabId, folded
      ? { type: dockMessage, kind: 'fold', taskPaused: controllers.get(windowId)?.taskOnAnotherTab() }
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
    void getController(windowId).checkSavedTaskTab().catch(() => {});
    if (dock.tabId !== tabId) {
      hideDockPage(dock.tabId);
      dock.tabId = tabId;
      await rememberDock(windowId, dock);
    }
    await renderDockPage(windowId, dock);
  }

  function getController(windowId: number) {
    let controller = controllers.get(windowId);
    if (!controller) {
      let taskPaused = false;
      controller = createGuideController(windowId, state => {
        void browser.runtime.sendMessage({ type: guideUpdate, windowId, state }).catch(() => {});
        const pausedElsewhere = state.returnTabId !== undefined;
        if (taskPaused !== pausedElsewhere) {
          taskPaused = pausedElsewhere;
          const dock = docks.get(windowId);
          if (dock?.folded && dock.tabId !== undefined) {
            void browser.tabs.sendMessage(dock.tabId, { type: dockMessage, kind: 'task-status', taskPaused }).catch(() => {});
          }
        }
      }, tabId => { void followDock(windowId, tabId).catch(() => {}); });
      controllers.set(windowId, controller);
    }
    return controller;
  }

  function showPanel(windowId: number) {
    // 直接从点击事件打开侧栏，保留浏览器要求的用户操作上下文。
    return sidePanel.open({ windowId }).then(() => controllers.get(windowId)?.setCompact(false));
  }

  async function restoreDockWindow(windowId: number, dock: Dock) {
    const popupId = dock.popup?.id;
    if (popupId === undefined) return false;
    if (!await browser.windows.update(popupId, { state: 'normal', focused: true }).catch(() => undefined)) return false;
    if (docks.get(windowId) === dock) {
      dock.folded = undefined;
      hideDockPage(dock.tabId);
      await rememberDock(windowId, dock);
      getController(windowId).setCompact(false);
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
        await rememberDock(windowId, dock);
        getController(windowId).setCompact(false);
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
      if (docks.get(windowId) === dock && !dock.folded) getController(windowId).setCompact(false);
    } catch {
      if (docks.get(windowId) === dock && !dock.folded) await showDockWindow(windowId, tabId);
    }
  }

  async function foldDock(windowId: number, dock: Dock) {
    dock.folded = true;
    await rememberDock(windowId, dock);
    if (docks.get(windowId) !== dock || !dock.folded) return;
    if (dock.popup?.id !== undefined) await browser.windows.update(dock.popup.id, { state: 'minimized' });
    if (dock.folded) await renderDockPage(windowId, dock);
  }

  browser.runtime.onConnect.addListener(port => {
    if (port.sender?.url !== nativeUrl || !port.name.startsWith(nativePanelPort)) return;
    const windowId = Number(port.name.slice(nativePanelPort.length));
    if (!Number.isSafeInteger(windowId)) return;
    const ports = nativePanels.get(windowId) ?? new Set();
    nativePanels.set(windowId, ports);
    ports.add(port);
    port.onDisconnect.addListener(() => {
      ports.delete(port);
      if (!ports.size) nativePanels.delete(windowId);
    });
  });

  browser.runtime.onMessage.addListener((message, sender, respond) => {
    const pageWindow = sender.tab?.windowId;
    const pageTab = sender.tab?.id;
    if ((message?.type === expandGuide || message?.type === dockFallback || message?.type === dockRestore || message?.type === dockClose)
      && sender.id === browser.runtime.id
      && typeof pageWindow === 'number' && typeof pageTab === 'number') {
      void (async () => {
        // 状态球由仍在运行的后台创建。直接读取内存，让原生侧栏保留点击授权。
        const dock = message.type === expandGuide ? docks.get(pageWindow) ?? undefined : await getDock(pageWindow);
        if (message.type === dockClose) {
          if (dock && dock.tabId !== pageTab) return respond(false);
          await closeDock(pageWindow, dock);
        } else if (message.type === dockFallback) {
          if (dock?.tabId !== pageTab || dock.popup || dock.folded) return respond(false);
          await showDockWindow(pageWindow, pageTab);
        } else if (message.type === dockRestore) {
          if (dock?.tabId !== pageTab || !dock.folded) return respond(false);
          await showDock(pageWindow, pageTab);
        } else if (dock) await showDock(pageWindow, pageTab);
        else await showPanel(pageWindow);
        respond(true);
      })().catch(() => respond(false));
      return true;
    }
    if (message?.type !== controlMessage || typeof message.windowId !== 'number') return;
    const windowId = message.windowId;
    const command = message.command as GuideControl | undefined;
    if (!command) return;
    void (async () => {
      const dock = sender.url?.startsWith(`${extensionOrigin}/dock.html?`) ? await getDock(windowId) : undefined;
      const isDock = dock && sender.url === dockUrl(windowId, dock)
        && (dock.popup ? pageWindow === dock.popup.id || dock.popup.id === undefined
          : pageTab === dock.tabId && pageWindow === windowId);
      if (!isDock && sender.url !== nativeUrl) return respond(null);
      if (command.kind === 'close-dock') {
        if (isDock) await closeDock(windowId, dock);
        return respond(null);
      }
      if (command.kind === 'dock-size') {
        if (isDock && !dock.popup && dock.tabId !== undefined && Number.isFinite(command.height)) {
          void browser.tabs.sendMessage(dock.tabId, { type: dockMessage, kind: 'size',
            height: Math.max(120, Math.min(900, command.height)), grip: command.grip }).catch(() => {});
        }
        return respond(null);
      }
      if (isDock && command.kind === 'fold-ball' && typeof command.goalDraft === 'string') {
        // 先保存待提交的文字，卡片即使重新创建也能恢复输入。
        await browser.storage.session.set({ [goalDraftKey(windowId)]: command.goalDraft.slice(0, 500) }).catch(() => {});
        if (docks.get(windowId) !== dock) return respond(null);
      }
      const state = await getController(windowId).control(command);
      respond(state);
      if (command.kind === 'minimize' || command.kind === 'fold-ball') {
        if (!isDock) void sidePanel.close?.({ windowId }).catch(() => {});
        else if (docks.get(windowId) === dock) {
          void foldDock(windowId, dock).catch(() => {});
        }
      }
    })().catch(() => respond(null));
    return true;
  });

  sidePanel.onClosed?.addListener(({ windowId }) => controllers.get(windowId)?.setCompact(true));
  // 卡片跟随窗口的当前标签。引导是否接到该标签由 browser-link 单独判断。
  browser.tabs.onActivated.addListener(({ windowId, tabId }) => { void followDock(windowId, tabId).catch(() => {}); });
  browser.tabs.onUpdated.addListener((tabId, change, tab) => {
    if (tab.active && change.status === 'complete') void followDock(tab.windowId, tabId).catch(() => {});
  });
  browser.windows.onRemoved.addListener(windowId => {
    controllers.get(windowId)?.dispose();
    controllers.delete(windowId);
    nativePanels.delete(windowId);
    const dock = docks.get(windowId);
    if (dock) discardDock(dock);
    docks.delete(windowId);
    void browser.storage.session.remove([dockKey(windowId), goalDraftKey(windowId)]).catch(() => {});
    for (const [owner, opened] of docks) {
      if (opened?.popup?.id === windowId) {
        hideDockPage(opened.tabId);
        docks.delete(owner);
        void browser.storage.session.remove([dockKey(owner), goalDraftKey(owner)]).catch(() => {});
        controllers.get(owner)?.setCompact(true);
      }
    }
  });

  browser.action.onClicked.addListener(tab => {
    if (typeof tab.windowId !== 'number') return;
    const open = typeof tab.id === 'number' && /^https?:\/\//.test(tab.url ?? '') && !nativePanels.has(tab.windowId)
      ? showDock(tab.windowId, tab.id) : nativePanels.has(tab.windowId) ? showPanel(tab.windowId) : showDockWindow(tab.windowId);
    void open.catch(console.warn);
  });
});
