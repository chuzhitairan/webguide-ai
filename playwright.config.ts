/**
 * Playwright 浏览器端到端回归配置（由 `npm run test:e2e` 加载）。
 *
 * 约定：测试位于 `tests/e2e`，单 worker 串行执行避免多 Chromium 争抢资源，单用例上限 60 秒、断言 8 秒，失败时保留追踪包便于回放排查。
 */
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  timeout: 60000,
  expect: { timeout: 8000 },
  use: { trace: 'retain-on-failure' },
});
