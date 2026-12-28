/**
 * 浏览器扩展的 WXT（浏览器扩展工程框架）构建与 Manifest V3（第三代扩展清单）配置。
 *
 * 调用方：开发调试与打包阶段由 WXT 构建工具自动加载。
 * 核心能力：启用 React（前端界面框架）模块、配置产物输出与安装包命名，声明扩展权限、全站点网页访问范围及可嵌入资源 `dock.html`。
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
    default_locale: 'zh_CN',
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    homepage_url: 'https://chuzhitairan.github.io/webguide-ai/',
    minimum_chrome_version: '126',
    icons: { 16: 'icon/16.png', 24: 'icon/24.png', 32: 'icon/32.png', 48: 'icon/48.png', 128: 'icon/128.png' },
    action: {
      default_title: '__MSG_actionTitle__',
      default_icon: { 16: 'icon/16.png', 24: 'icon/24.png', 32: 'icon/32.png' },
    },
    permissions: ['sidePanel', 'activeTab', 'scripting', 'storage', 'webNavigation'],
    // 安装时授予普通网页访问权限。引导开始后才按需注入页面脚本。
    host_permissions: ['*://*/*'],
    // 网页可以承载扩展卡片。卡片内部仍是扩展自己的页面。
    web_accessible_resources: [{ resources: ['dock.html'], matches: ['*://*/*'] }],
  },
});
