/**
 * WXT 浏览器扩展构建与 Manifest V3 清单配置。
 * 声明扩展图标、核心权限（侧栏/按需注入/存储/导航监听）、网页访问权限与浮窗可嵌入资源 `dock.html`。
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
