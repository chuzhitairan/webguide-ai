import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  browser: 'chrome',
  manifestVersion: 3,
  outDirTemplate: '{{browser}}-mv{{manifestVersion}}',
  webExt: { disabled: true },
  manifest: {
    name: 'WebGuide AI',
    action: { default_title: '打开 WebGuide AI' },
    permissions: ['sidePanel', 'activeTab', 'scripting', 'storage', 'webNavigation'],
    // 安装时授予普通网页访问权限。引导开始后才按需注入页面脚本。
    host_permissions: ['*://*/*'],
  },
});
