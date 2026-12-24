/**
 * 浏览器原生侧边栏的前端挂载入口（对应 `sidepanel.html`）。
 * 与浮窗共用同一份 React `<App />` 组件，只是不传 `dock` 属性。
 */
import { createRoot } from 'react-dom/client';
import { App } from '../../src/sidepanel/App.js';
import '../../src/sidepanel/styles.css';

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
