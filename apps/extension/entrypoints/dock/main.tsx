/**
 * 【它是干什么的】
 * 浮窗卡片与独立小窗口的前端启动入口（对应 `dock.html`），负责在通过后台安全验明正身后挂载主界面。
 *
 * 【谁会用到它】
 * 会被两种外壳加载：一是网页宿主脚本 `entrypoints/dock-page.ts` 嵌入的 `iframe`（网页内嵌子窗口），二是降级时由 `src/guide/window-dock.ts` 弹出的独立小窗口。
 *
 * 【核心做的事】
 * - 从网址查询参数解析目标浏览器窗口编号（`windowId`），确保关联到正确的引导窗口。
 * - 内嵌模式通过 `postMessage`（跨窗口安全传话机制）接收一次性登记口令，独立小窗模式则轮询重试向后台发起 `dockRegister` 登记。
 * - 只有后台校验通过后，才用 React（前端界面框架）渲染 `<App dock />`（`src/sidepanel/App.tsx`），防止恶意网页直接打开扩展页操控引导。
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
