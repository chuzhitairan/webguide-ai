// Playwright（真实浏览器自动化测试框架）配置文件。
// 当运行 `npm run test:e2e` 时，Playwright 会按这里的设置拉起独立的无头 Chromium 加载扩展并自动点击测试。
import { defineConfig } from '@playwright/test';

export default defineConfig({
  // 浏览器端到端（E2E）测试用例所在目录。
  testDir: 'tests/e2e',
  // 串行执行（同一时刻只跑 1 个浏览器进程），避免多个 Chromium 同时争抢 CPU/内存导致超时波动。
  workers: 1,
  // 单个 E2E 测试最长允许运行 60 秒（包含启动浏览器、加载扩展、模拟交互）。
  timeout: 60000,
  // 页面元素断言（expect）最多等待 8 秒，给异步 DOM 渲染留出缓冲。
  expect: { timeout: 8000 },
  // 测试失败时自动保留操作录像和网络/DOM 追踪包（trace.zip），方便事后回放排查；通过则不占磁盘。
  use: { trace: 'retain-on-failure' },
});
