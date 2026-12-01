import { defineBackground } from 'wxt/utils/define-background';
import { browser } from 'wxt/browser';
import { bindingKey } from '../src/guide/browser-link.js';
import { controlMessage, expandGuide, guideUpdate } from '../src/guide/control-messages.js';
import { createGuideController } from '../src/guide/controller.js';

type SidePanel = typeof browser.sidePanel & {
  close?: (options: { windowId: number }) => Promise<void>;
  onClosed?: { addListener(listener: (info: { windowId: number }) => void): void };
};

export default defineBackground(() => {
  const sidePanel: SidePanel = browser.sidePanel;
  const controllers = new Map<number, ReturnType<typeof createGuideController>>();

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

  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type === expandGuide && sender.id === browser.runtime.id && typeof sender.tab?.windowId === 'number') {
      void showPanel(sender.tab.windowId).then(() => respond(true), () => respond(false));
      return true;
    }
    if (sender.url !== `chrome-extension://${browser.runtime.id}/sidepanel.html` || message?.type !== controlMessage
      || typeof message.windowId !== 'number') return;
    const { windowId, command } = message;
    void getController(windowId).control(command).then(state => {
      respond(state);
      if (command.kind === 'minimize') void sidePanel.close?.({ windowId }).catch(() => {});
    }).catch(() => respond(null));
    return true;
  });

  sidePanel.onClosed?.addListener(({ windowId }) => controllers.get(windowId)?.setCompact(true));
  browser.windows.onRemoved.addListener(windowId => {
    controllers.get(windowId)?.dispose();
    controllers.delete(windowId);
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
    void showPanel(tab.windowId).catch(console.warn);
  });
});
