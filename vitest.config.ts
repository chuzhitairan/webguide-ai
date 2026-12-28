/**
 * Vitest 单元测试配置（由 `npm test` 加载）。
 *
 * 仅收录 `apps/` 与 `packages/` 下的 `*.test.ts` 单元测试，与 `tests/e2e/` 下的 Playwright 浏览器回归相互隔离。
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['apps/**/*.test.ts', 'packages/**/*.test.ts'],
  },
});
