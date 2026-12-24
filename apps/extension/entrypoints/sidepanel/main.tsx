/**
 * 【它是干什么的】
 * 浏览器原生侧边栏（Side Panel）的前端启动入口（对应 `sidepanel.html`），负责把主界面挂载到侧边栏页面上。
 *
 * 【谁会用到它】
 * 当用户在浏览器侧边栏打开 WebGuide AI，或后台 `entrypoints/background.ts` 调用 `sidePanel.open()` 时由浏览器加载。
 *
 * 【核心做的事】
 * - 引入共享样式表 `styles.css`，找到页面上的 `#root`（根挂载节点）。
 * - 使用 React（前端界面框架）渲染 `<App />`（`src/sidepanel/App.tsx`），不传 `dock` 属性以启用原生侧边栏布局。
 */
import { createRoot } from 'react-dom/client';
import { App } from '../../src/sidepanel/App.js';
import '../../src/sidepanel/styles.css';

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
