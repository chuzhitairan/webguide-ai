/**
 * 【它是干什么的】
 * WebGuide AI 浏览器扩展的构建与打包配置文件，基于 WXT（专门开发浏览器扩展的工程框架）生成 Chrome（谷歌浏览器）所需的 Manifest V3（第三代扩展清单文件）。
 *
 * 【谁会用到它】
 * 在本地开发调试或打包发布扩展压缩包时，由 WXT 构建工具自动读取。
 *
 * 【核心做的事】
 * - 启用 React（交互界面框架）支持，并指定构建产物输出目录与安装包命名规则。
 * - 声明扩展图标、核心权限（侧边栏、当前标签页、动态注入脚本、本地存储、网页跳转监听）与普通网页访问范围。
 * - 将 `dock.html`（悬浮卡片页面）设为网页可嵌入资源，使普通网页能够承载扩展的浮窗外壳。
 */
import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  browser: 'chrome',
  manifestVersion: 3,
  outDirTemplate: '{{browser}}-mv{{manifestVersion}}',
  zip: { artifactTemplate: 'webguide-ai-v{{version}}-chrome-edge{{modeSuffix}}.zip' },
  webExt: { disabled: true },
  manifest: {
    name: 'WebGuide AI',
    icons: { 16: 'icon/16.png', 32: 'icon/32.png', 48: 'icon/48.png', 128: 'icon/128.png' },
    action: {
      default_title: '打开 WebGuide AI',
      default_icon: { 16: 'icon/16.png', 24: 'icon/24.png', 32: 'icon/32.png' },
    },
    permissions: ['sidePanel', 'activeTab', 'scripting', 'storage', 'webNavigation'],
    // 安装时授予普通网页访问权限。引导开始后才按需注入页面脚本。
    host_permissions: ['*://*/*'],
    // 网页可以承载扩展卡片。卡片内部仍是扩展自己的页面。
    web_accessible_resources: [{ resources: ['dock.html'], matches: ['*://*/*'] }],
  },
});
