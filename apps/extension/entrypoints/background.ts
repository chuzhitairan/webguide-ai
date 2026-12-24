/**
 * 【它是干什么的】
 * 扩展运行在后台的总控入口，对应 Manifest V3（第三代扩展规范）里的 Service Worker（后台服务脚本，闲置时会被浏览器休眠，有事件时再唤醒）。
 * 它按浏览器窗口编号（`windowId`）隔离维护每个窗口的引导状态、原生侧边栏连接和网页浮窗状态，也是所有扩展内部消息的安全把关口。
 *
 * 【上下游关系】
 * - 上游触发：浏览器工具栏点击、标签页切换/加载、窗口关闭，以及原生侧边栏（`sidepanel.html`）、浮窗卡片（`dock.html`）和网页宿主脚本（`dock-page.ts`）发来的消息。
 * - 下游调用：`src/guide/controller.ts`（单窗口引导控制器）、`src/guide/window-dock.ts`（浮窗/小窗/悬浮球调度）、`src/guide/browser-link.ts`（网页地址校验）与浏览器扩展 API（应用程序接口）。
 *
 * 【文件内部主要干哪几件事】
 * 1. 工具栏状态同步（`updateToolbar`）：普通网页才点亮扩展图标，浏览器内部页自动置灰禁用。
 * 2. 窗口级状态管理（`getController`、`nativePanels`、`dockUi`）：为每个窗口按需创建引导控制器，广播 `guideUpdate`（状态更新消息），并把跨标签暂停状态同步给悬浮球。
 * 3. 三路消息安全分发（`runtime.onMessage` + `handleDockPageAction` + `handleControlCommand`）：分别校验并处理网页浮窗动作、浮窗 `dockRegister`（一次性登记握手）和前端控制指令，收起卡片时顺带把未发送的目标草稿写入 `storage.session`（浏览器会话级存储）。
 * 4. 原生侧栏连接登记（`runtime.onConnect`）：追踪哪些窗口当前开着原生侧栏，决定点击扩展图标时打开侧栏还是网页浮窗。
 * 5. 浏览器生命周期联动：监听侧栏关闭、标签切换/刷新与窗口关闭，及时让浮窗跟随当前标签或在关窗时彻底释放控制器与后台资源。
 *
 * 【关键防坑与边界】
 * - 严格校验发送者：结合浏览器自带且无法伪造的 `MessageSender`（消息发送方身份信息，含扩展唯一编号、来源地址、`frameId`（框架编号，0 表示顶层页面）与登记文档编号），防止普通网页脚本伪造控制指令。
 * - 保留用户手势与响应顺序：`showPanel` 在进入异步等待前同步调用 `sidePanel.open()`，避免浏览器拒绝弹窗；`handleControlCommand` 先把最新状态回传前端再收起浮窗，防止 `iframe`（网页内嵌子窗口）提前销毁导致通信报错。
 */
import { defineBackground } from 'wxt/utils/define-background';
import { browser } from 'wxt/browser';
import type { Browser } from 'wxt/browser';
import { isWebAddress } from '../src/guide/browser-link.js';
import { controlMessage, dockClose, dockFallback, dockMessage, dockRegister, dockRestore, expandGuide, goalDraftKey, guideUpdate, nativePanelPort } from '../src/guide/control-messages.js';
import type { GuideControl } from '../src/guide/control-messages.js';
import { createGuideController } from '../src/guide/controller.js';
import { createWindowDock } from '../src/guide/window-dock.js';

type SidePanel = typeof browser.sidePanel & {
  close?: (options: { windowId: number }) => Promise<void>;
  onClosed?: { addListener(listener: (info: { windowId: number }) => void): void };
};

async function updateToolbar(tab: Browser.tabs.Tab) {
  if (tab.id === undefined) return;
  const enabled = isWebAddress(tab.pendingUrl ?? tab.url);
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
    // 浏览器要求 sidePanel.open() 必须在用户点击的同步调用栈内触发（不能先 await storage），
    // 因此必须在进入异步前直接同步调用，以保留用户手势上下文。
    return sidePanel.open({ windowId }).then(() => controllers.get(windowId)?.setCompact(false));
  }

  async function handleDockPageAction(type: string, pageWindow: number, pageTab: number): Promise<boolean> {
    // 展开原生侧栏时同步读取内存中的 dock 状态，避免 await storage 打断浏览器对用户点击手势的校验。
    const dock = type === expandGuide ? dockUi.current(pageWindow) : await dockUi.getDock(pageWindow);
    if (type === dockClose) {
      if (dock && dock.tabId !== pageTab) return false;
      await dockUi.closeDock(pageWindow, dock);
    } else if (type === dockFallback) {
      if (dock?.tabId !== pageTab || dock.popup || dock.folded) return false;
      await dockUi.showDockWindow(pageWindow, pageTab);
    } else if (type === dockRestore) {
      if (dock?.tabId !== pageTab || !dock.folded) return false;
      await dockUi.showDock(pageWindow, pageTab);
    } else if (dock) {
      await dockUi.showDock(pageWindow, pageTab);
    } else {
      await showPanel(pageWindow);
    }
    return true;
  }

  async function handleControlCommand(windowId: number, command: GuideControl, sender: Browser.runtime.MessageSender,
    respond: (value: unknown) => void) {
    const dock = sender.url?.startsWith(`${extensionOrigin}/dock.html?`)
      ? await dockUi.authorizedDock(windowId, sender) : undefined;
    if (!dock && sender.url !== nativeUrl) {
      respond(null);
      return;
    }
    if (command.kind === 'close-dock') {
      if (dock) await dockUi.closeDock(windowId, dock);
      respond(null);
      return;
    }
    if (command.kind === 'dock-size') {
      if (dock && !dock.popup && dock.tabId !== undefined && Number.isFinite(command.height)) {
        void dockUi.sendPage(dock.tabId, { type: dockMessage, kind: 'size',
          height: Math.max(120, Math.min(900, command.height)), grip: command.grip }).catch(() => {});
      }
      respond(null);
      return;
    }
    if (dock && command.kind === 'fold-ball' && typeof command.goalDraft === 'string') {
      // 先保存待提交的文字，卡片即使重新创建也能恢复输入。
      await browser.storage.session.set({ [goalDraftKey(windowId)]: command.goalDraft.slice(0, 500) }).catch(() => {});
      if (dockUi.current(windowId) !== dock) {
        respond(null);
        return;
      }
    }
    const state = await getController(windowId).control(command);
    // 先将最新状态回传给发起方，再关闭侧栏或收起浮窗，避免收起动作早于响应销毁 iframe。
    respond(state);
    if (command.kind === 'minimize' || command.kind === 'fold-ball') {
      if (!dock) void sidePanel.close?.({ windowId }).catch(() => {});
      else void dockUi.foldDock(windowId, dock).catch(() => {});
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

  // 统一承接 3 条扩展消息通道，并各自执行来源与登记凭据校验，防止网页脚本伪造控制命令：
  // 1. 宿主网页主框架的浮窗/状态球动作（expandGuide / dockFallback / dockRestore / dockClose）：
  //    仅信任本扩展注入到顶层框架（frameId === 0）且 tabId 与当前浮窗一致的消息；
  // 2. 浮窗 iframe 登记握手（dockRegister）：校验一次性随机 registration 令牌并绑定 sender.documentId；
  // 3. 引导控制指令（controlMessage）：仅接受原生 sidepanel.html 或已通过登记的 dock.html。
  browser.runtime.onMessage.addListener((message, sender, respond) => {
    const pageWindow = sender.tab?.windowId;
    const pageTab = sender.tab?.id;
    if ((message?.type === expandGuide || message?.type === dockFallback || message?.type === dockRestore || message?.type === dockClose)
      && sender.id === browser.runtime.id && sender.frameId === 0
      && typeof pageWindow === 'number' && typeof pageTab === 'number') {
      void handleDockPageAction(message.type, pageWindow, pageTab).then(respond, () => respond(false));
      return true;
    }
    if (message?.type === dockRegister && Number.isSafeInteger(message.windowId)) {
      void dockUi.registerDock(message.windowId, sender, message.registration).then(respond, () => respond(false));
      return true;
    }
    if (message?.type !== controlMessage || !Number.isSafeInteger(message.windowId) || sender.id !== browser.runtime.id) return;
    const command = message.command as GuideControl | undefined;
    if (!command) return;
    void handleControlCommand(message.windowId, command, sender, respond).catch(() => respond(null));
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
    if (typeof tab.id !== 'number' || !isWebAddress(tab.pendingUrl ?? tab.url)) return;
    if (nativePanels.has(tab.windowId)) {
      void showPanel(tab.windowId).catch(console.warn);
    } else {
      void dockUi.showDock(tab.windowId, tab.id).catch(console.warn);
    }
  });

  // 扩展重载后，已经打开的内部页可能没有新的标签切换事件。
  void browser.tabs.query({ active: true }).then(tabs => Promise.all(tabs.map(updateToolbar))).catch(() => {});
});
