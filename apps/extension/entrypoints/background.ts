import { defineBackground } from 'wxt/utils/define-background';
import { browser } from 'wxt/browser';
import { bindingKey } from '../src/guide/browser-link.js';
import { parseTrialSnapshot } from '../../api/src/trial-record.js';
import { sendTrial, trialConsentKey, trialProgressMessage } from '../src/guide/trial-client.js';

export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.url !== `chrome-extension://${browser.runtime.id}/sidepanel.html` || message?.type !== trialProgressMessage) return;
    const snapshot = parseTrialSnapshot(message.snapshot);
    if (!snapshot) return;
    // 侧栏关闭后，已经交给后台的进度仍可以写完。
    void browser.storage.local.get(trialConsentKey).then(async values => {
      if (values[trialConsentKey] !== true) return respond('off');
      let result = await sendTrial(snapshot);
      if (result === 'failed' && (await browser.storage.local.get(trialConsentKey))[trialConsentKey] === true) {
        result = await sendTrial(snapshot);
      }
      return respond(result);
    }).catch(() => respond('failed'));
    return true;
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
    // 直接在工具栏点击事件中打开侧栏，保留浏览器要求的用户操作上下文。
    void browser.sidePanel.open({ windowId: tab.windowId }).catch(console.warn);
  });
});
