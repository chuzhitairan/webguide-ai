import { defineBackground } from 'wxt/utils/define-background';
import { browser } from 'wxt/browser';
import type { Browser } from 'wxt/browser';
import { controlMessage, dockClose, dockFallback, dockMessage, dockRegister, dockRestore, expandGuide, goalDraftKey, guideUpdate, nativePanelPort } from '../src/guide/control-messages.js';
import type { GuideControl } from '../src/guide/control-messages.js';
import { createGuideController } from '../src/guide/controller.js';
import { createWindowDock } from '../src/guide/window-dock.js';

type SidePanel = typeof browser.sidePanel & {
  close?: (options: { windowId: number }) => Promise<void>;
  onClosed?: { addListener(listener: (info: { windowId: number }) => void): void };
};

function supportsGuide(tab: Browser.tabs.Tab) {
  return /^https?:\/\//.test(tab.pendingUrl ?? tab.url ?? '');
}

async function updateToolbar(tab: Browser.tabs.Tab) {
  if (tab.id === undefined) return;
  const enabled = supportsGuide(tab);
  await Promise.all([
    enabled ? browser.action.enable(tab.id) : browser.action.disable(tab.id),
    browser.action.setTitle({ tabId: tab.id, title: enabled ? '打开 WebGuide AI' : 'WebGuide AI 仅适用于普通网页' }),
  ]);
}

export default defineBackground(() => {
  const sidePanel: SidePanel = browser.sidePanel;
  const controllers = new Map<number, ReturnType<typeof createGuideController>>();
  const nativePanels = new Map<number, Set<ReturnType<typeof browser.runtime.connect>>>();
  const extensionOrigin = `chrome-extension://${browser.runtime.id}`;
  const nativeUrl = `${extensionOrigin}/sidepanel.html`;
  const dockUi = createWindowDock(extensionOrigin, {
    expanded: windowId => getController(windowId).setCompact(false),
    closed: windowId => getController(windowId).control({ kind: 'close-dock' }),
    checkTaskTab: windowId => getController(windowId).checkSavedTaskTab(),
    taskOnAnotherTab: windowId => controllers.get(windowId)?.taskOnAnotherTab() ?? false,
  });

  function getController(windowId: number) {
    let controller = controllers.get(windowId);
    if (!controller) {
      let taskPaused = false;
      controller = createGuideController(windowId, state => {
        void browser.runtime.sendMessage({ type: guideUpdate, windowId, state }).catch(() => {});
        const pausedElsewhere = state.returnTabId !== undefined;
        if (taskPaused !== pausedElsewhere) {
          taskPaused = pausedElsewhere;
          const dock = dockUi.current(windowId);
          if (dock?.folded && dock.tabId !== undefined) {
            void dockUi.sendPage(dock.tabId, { type: dockMessage, kind: 'task-status', taskPaused }).catch(() => {});
          }
        }
      }, tabId => { void dockUi.followDock(windowId, tabId).catch(() => {}); });
      controllers.set(windowId, controller);
    }
    return controller;
  }

  function showPanel(windowId: number) {
    // 直接从点击事件打开侧栏，保留浏览器要求的用户操作上下文。
    return sidePanel.open({ windowId }).then(() => controllers.get(windowId)?.setCompact(false));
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
      && sender.id === browser.runtime.id && sender.frameId === 0
      && typeof pageWindow === 'number' && typeof pageTab === 'number') {
      void (async () => {
        // 状态球由仍在运行的后台创建。直接读取内存，让原生侧栏保留点击授权。
        const dock = message.type === expandGuide ? dockUi.current(pageWindow) : await dockUi.getDock(pageWindow);
        if (message.type === dockClose) {
          if (dock && dock.tabId !== pageTab) return respond(false);
          await dockUi.closeDock(pageWindow, dock);
        } else if (message.type === dockFallback) {
          if (dock?.tabId !== pageTab || dock.popup || dock.folded) return respond(false);
          await dockUi.showDockWindow(pageWindow, pageTab);
        } else if (message.type === dockRestore) {
          if (dock?.tabId !== pageTab || !dock.folded) return respond(false);
          await dockUi.showDock(pageWindow, pageTab);
        } else if (dock) await dockUi.showDock(pageWindow, pageTab);
        else await showPanel(pageWindow);
        respond(true);
      })().catch(() => respond(false));
      return true;
    }
    if (message?.type === dockRegister && Number.isSafeInteger(message.windowId)) {
      void dockUi.registerDock(message.windowId, sender, message.registration).then(respond, () => respond(false));
      return true;
    }
    if (message?.type !== controlMessage || !Number.isSafeInteger(message.windowId) || sender.id !== browser.runtime.id) return;
    const windowId = message.windowId;
    const command = message.command as GuideControl | undefined;
    if (!command) return;
    void (async () => {
      const dock = sender.url?.startsWith(`${extensionOrigin}/dock.html?`) ? await dockUi.authorizedDock(windowId, sender) : undefined;
      if (!dock && sender.url !== nativeUrl) return respond(null);
      if (command.kind === 'close-dock') {
        if (dock) await dockUi.closeDock(windowId, dock);
        return respond(null);
      }
      if (command.kind === 'dock-size') {
        if (dock && !dock.popup && dock.tabId !== undefined && Number.isFinite(command.height)) {
          void dockUi.sendPage(dock.tabId, { type: dockMessage, kind: 'size',
            height: Math.max(120, Math.min(900, command.height)), grip: command.grip }).catch(() => {});
        }
        return respond(null);
      }
      if (dock && command.kind === 'fold-ball' && typeof command.goalDraft === 'string') {
        // 先保存待提交的文字，卡片即使重新创建也能恢复输入。
        await browser.storage.session.set({ [goalDraftKey(windowId)]: command.goalDraft.slice(0, 500) }).catch(() => {});
        if (dockUi.current(windowId) !== dock) return respond(null);
      }
      const state = await getController(windowId).control(command);
      respond(state);
      if (command.kind === 'minimize' || command.kind === 'fold-ball') {
        if (!dock) void sidePanel.close?.({ windowId }).catch(() => {});
        else void dockUi.foldDock(windowId, dock).catch(() => {});
      }
    })().catch(() => respond(null));
    return true;
  });

  sidePanel.onClosed?.addListener(({ windowId }) => controllers.get(windowId)?.setCompact(true));
  // 卡片跟随窗口的当前标签。引导是否接到该标签由 browser-link 单独判断。
  browser.tabs.onActivated.addListener(({ windowId, tabId }) => {
    void browser.tabs.get(tabId).then(updateToolbar).catch(() => {});
    void dockUi.followDock(windowId, tabId).catch(() => {});
  });
  browser.tabs.onUpdated.addListener((tabId, change, tab) => {
    if (change.url || change.status === 'complete') void updateToolbar(tab).catch(() => {});
    if (tab.active && change.status === 'complete') void dockUi.followDock(tab.windowId, tabId).catch(() => {});
  });
  browser.windows.onRemoved.addListener(windowId => {
    controllers.get(windowId)?.dispose();
    controllers.delete(windowId);
    nativePanels.delete(windowId);
    void dockUi.windowRemoved(windowId).catch(() => {});
  });

  browser.action.onClicked.addListener(tab => {
    // 切换页面时浏览器按钮可能晚一步更新，点击仍要核对当前页面。
    if (typeof tab.id !== 'number' || !supportsGuide(tab)) return;
    if (nativePanels.has(tab.windowId)) {
      void showPanel(tab.windowId).catch(console.warn);
    } else {
      void dockUi.showDock(tab.windowId, tab.id).catch(console.warn);
    }
  });

  // 扩展重载后，已经打开的内部页可能没有新的标签切换事件。
  void browser.tabs.query({ active: true }).then(tabs => Promise.all(tabs.map(updateToolbar))).catch(() => {});
});
