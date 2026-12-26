/**
 * 浮窗卡片与降级独立小窗口（`dock.html`）的前端入口，负责完成后台登记鉴权后挂载主界面。
 *
 * 调用方：由 `entrypoints/dock-page.ts` 嵌入的 `iframe`（网页内嵌子窗口）或 `src/guide/window-dock.ts` 创建的独立小窗口加载。
 * 核心能力：解析查询参数中的 `window` 窗口编号，内嵌模式通过 `postMessage`（跨窗口通信机制）接收一次性口令、独立小窗模式轮询重试向后台发起 `dockRegister` 登记，仅校验通过后以 React（前端界面框架）渲染 `<App dock />`。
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
