/**
 * 浏览器 Side Panel（原生侧边栏）页面（`sidepanel.html`）的前端入口。
 *
 * 调用方：由浏览器侧边栏机制或 `entrypoints/background.ts` 调用 `sidePanel.open()` 时加载。
 * 核心能力：引入共享样式表 `styles.css`，定位 `#root` 挂载节点并通过 React（前端界面框架）渲染原生布局的 `<App />`（`src/sidepanel/App.tsx`）。
 */
import { createRoot } from 'react-dom/client';
import { App } from '../../src/sidepanel/App.js';
import '../../src/sidepanel/styles.css';

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
