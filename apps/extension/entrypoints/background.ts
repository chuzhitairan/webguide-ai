import { defineBackground } from 'wxt/utils/define-background';
import { browser } from 'wxt/browser';
import { bindingKey } from '../src/guide/browser-link.js';
import { controlMessage, dockFallback, dockMessage, expandGuide, guideUpdate, nativePanelPort } from '../src/guide/control-messages.js';
import type { GuideControl } from '../src/guide/control-messages.js';
import { createGuideController } from '../src/guide/controller.js';

type SidePanel = typeof browser.sidePanel & {
  close?: (options: { windowId: number }) => Promise<void>;
  onClosed?: { addListener(listener: (info: { windowId: number }) => void): void };
};
type Dock = { tabId?: number; token: string; popupId?: number };

export default defineBackground(() => {
  const sidePanel: SidePanel = browser.sidePanel;
  const controllers = new Map<number, ReturnType<typeof createGuideController>>();
  const docks = new Map<number, Dock>();
  const nativePanels = new Map<number, Set<ReturnType<typeof browser.runtime.connect>>>();
  const extensionOrigin = `chrome-extension://${browser.runtime.id}`;
  const nativeUrl = `${extensionOrigin}/sidepanel.html`;
  const dockKey = (windowId: number) => `webguide-dock:${windowId}`;

  async function getDock(windowId: number): Promise<Dock | undefined> {
    const cached = docks.get(windowId);
    if (cached) return cached;
    const key = dockKey(windowId);
    const stored = (await browser.storage.session.get(key))[key] as Dock | undefined;
    // 弹出卡片后，用户可能等一会儿才输入。后台休眠后仍能认回这张卡片。
    const current = docks.get(windowId) ?? stored;
    if (current) docks.set(windowId, current);
    return current;
  }

  async function rememberDock(windowId: number, dock: Dock) {
    docks.set(windowId, dock);
    await browser.storage.session.set({ [dockKey(windowId)]: dock });
  }

  function hideDock(dock: Dock) {
    if (dock.tabId !== undefined) void browser.tabs.sendMessage(dock.tabId, { type: dockMessage, kind: 'hide' }).catch(() => {});
    if (dock.popupId !== undefined) void browser.windows.remove(dock.popupId).catch(() => {});
  }

  function dockUrl(windowId: number, dock: Dock) {
    return `${extensionOrigin}/dock.html?window=${windowId}&token=${dock.token}`;
  }

  function getController(windowId: number) {
    let controller = controllers.get(windowId);
    if (!controller) {
      controller = createGuideController(windowId, state => {
        void browser.runtime.sendMessage({ type: guideUpdate, windowId, state }).catch(() => {});
      });
      controllers.set(windowId, controller);
    }
    return controller;
  }

  function showPanel(windowId: number) {
    // 直接从点击事件打开侧栏，保留浏览器要求的用户操作上下文。
    return sidePanel.open({ windowId }).then(() => controllers.get(windowId)?.setCompact(false));
  }

  async function showDockWindow(windowId: number) {
    const previous = await getDock(windowId);
    if (previous?.popupId !== undefined) {
      if (await browser.windows.update(previous.popupId, { focused: true }).catch(() => undefined)) return;
    }
    if (previous) hideDock(previous);
    const dock: Dock = { token: crypto.randomUUID() };
    await rememberDock(windowId, dock);
    const popup = await browser.windows.create({ type: 'popup', url: dockUrl(windowId, dock), width: 372, height: 500 });
    dock.popupId = popup?.id;
    if (docks.get(windowId) === dock) await rememberDock(windowId, dock);
    getController(windowId).setCompact(false);
  }

  async function showDock(windowId: number, tabId: number) {
    const previous = await getDock(windowId);
    const dock = previous?.tabId === tabId ? previous : { tabId, token: crypto.randomUUID() };
    if (previous && previous !== dock) hideDock(previous);
    await rememberDock(windowId, dock);
    const message = { type: dockMessage, kind: 'show', url: dockUrl(windowId, dock) };
    try {
      if (!await browser.tabs.sendMessage(tabId, message).catch(() => false)) {
        await browser.scripting.executeScript({ target: { tabId }, files: ['dock-page.js'] });
        if (docks.get(windowId) !== dock) return;
        await browser.tabs.sendMessage(tabId, message);
      }
      if (docks.get(windowId) === dock) getController(windowId).setCompact(false);
    } catch {
      if (docks.get(windowId) === dock) await showDockWindow(windowId);
    }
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
    if ((message?.type === expandGuide || message?.type === dockFallback) && sender.id === browser.runtime.id
      && typeof pageWindow === 'number' && typeof pageTab === 'number') {
      const dock = docks.get(pageWindow);
      const opened = message.type === dockFallback && dock?.tabId === pageTab ? showDockWindow(pageWindow)
        : dock ? showDock(pageWindow, pageTab) : showPanel(pageWindow);
      void opened.then(() => respond(true), () => respond(false));
      return true;
    }
    if (message?.type !== controlMessage || typeof message.windowId !== 'number') return;
    const windowId = message.windowId;
    const command = message.command as GuideControl | undefined;
    if (!command) return;
    void (async () => {
      const dock = sender.url?.startsWith(`${extensionOrigin}/dock.html?`) ? await getDock(windowId) : undefined;
      const isDock = dock && sender.url === dockUrl(windowId, dock)
        && (dock.tabId !== undefined ? pageTab === dock.tabId && pageWindow === windowId
          : dock.popupId === undefined || pageWindow === dock.popupId);
      if (!isDock && sender.url !== nativeUrl) return respond(null);
      if (command.kind === 'dock-size') {
        if (isDock && dock.tabId !== undefined && Number.isFinite(command.height)) {
          void browser.tabs.sendMessage(dock.tabId, { type: dockMessage, kind: 'size', height: Math.max(120, Math.min(900, command.height)) }).catch(() => {});
        }
        return respond(null);
      }
      const state = await getController(windowId).control(command);
      respond(state);
      if (command.kind === 'minimize' || command.kind === 'dismiss') {
        if (isDock) hideDock(dock);
        else void sidePanel.close?.({ windowId }).catch(() => {});
      }
    })().catch(() => respond(null));
    return true;
  });

  sidePanel.onClosed?.addListener(({ windowId }) => controllers.get(windowId)?.setCompact(true));
  browser.windows.onRemoved.addListener(windowId => {
    controllers.get(windowId)?.dispose();
    controllers.delete(windowId);
    nativePanels.delete(windowId);
    const dock = docks.get(windowId);
    if (dock) hideDock(dock);
    docks.delete(windowId);
    void browser.storage.session.remove(dockKey(windowId)).catch(() => {});
    for (const [owner, opened] of docks) {
      if (opened.popupId === windowId) {
        opened.popupId = undefined;
        void rememberDock(owner, opened).catch(() => {});
        controllers.get(owner)?.setCompact(true);
      }
    }
  });

  browser.action.onClicked.addListener(tab => {
    if (typeof tab.windowId !== 'number') return;
    if (typeof tab.id === 'number' && tab.url && /^https?:\/\//.test(tab.url)) {
      void browser.storage.session.set({
        // 工具栏点击也可以手动把当前任务接到这个标签页。
        [bindingKey(tab.windowId)]: { tabId: tab.id, activationId: crypto.randomUUID() },
      }).catch(console.warn);
    } else {
      void browser.storage.session.remove(bindingKey(tab.windowId)).catch(console.warn);
    }
    const open = typeof tab.id === 'number' && /^https?:\/\//.test(tab.url ?? '') && !nativePanels.has(tab.windowId)
      ? showDock(tab.windowId, tab.id) : nativePanels.has(tab.windowId) ? showPanel(tab.windowId) : showDockWindow(tab.windowId);
    void open.catch(console.warn);
  });
});
