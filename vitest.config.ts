// Vitest（单元测试框架）配置文件。
// 当运行 `npm test` 时，Vitest 会读取此文件，扫描所有符合规则的单元测试并执行。
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 只把 apps/ 和 packages/ 下的 *.test.ts 当作单元测试（不扫描 tests/e2e/ 里的浏览器端到端测试）。
    include: ['apps/**/*.test.ts', 'packages/**/*.test.ts'],
  },
});
