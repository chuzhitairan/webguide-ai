/**
 * 浮窗卡片与独立小窗口的前端挂载入口（对应 `dock.html`）。
 * 安全门禁：先向后台完成 `dockRegister` 一次性口令登记，只有后台校验通过后才渲染 React `<App dock />`。
 */
import { createRoot } from 'react-dom/client';
import { browser } from 'wxt/browser';
import { dockRegister } from '../../src/guide/control-messages.js';
import { App } from '../../src/sidepanel/App.js';
import '../../src/sidepanel/styles.css';

const root = document.getElementById('root');
const windowId = Number(new URLSearchParams(location.search).get('window'));

if (root && Number.isSafeInteger(windowId) && windowId > 0) {
  let mounted = false;
  async function register(registration?: string) {
    const accepted = await browser.runtime.sendMessage({ type: dockRegister, windowId, registration }).catch(() => false);
    if (!accepted || mounted) return accepted === true;
    mounted = true;
    window.removeEventListener('message', onRegistration);
    createRoot(root!).render(<App dock />);
    return true;
  }
  function onRegistration(event: MessageEvent) {
    if (event.source === window.parent && event.data?.type === dockRegister && typeof event.data.registration === 'string') {
      void register(event.data.registration);
    }
  }
  // 独立小窗口由后台创建并按浏览器窗口编号登记，网页里的卡片走独立交接。
  if (window.parent === window) {
    // 创建窗口和加载页面并行，稍等后台拿到可信的窗口编号再登记。
    void (async () => {
      for (let attempt = 0; attempt < 8; attempt++) {
        if (await register()) return;
        await new Promise(resolve => setTimeout(resolve, 125));
      }
    })();
  }
  else window.addEventListener('message', onRegistration);
}
