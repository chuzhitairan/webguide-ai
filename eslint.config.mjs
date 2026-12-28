/**
 * ESLint 静态检查与 Monorepo 模块边界配置（由 `npm run lint` 加载）。
 *
 * 职责范围：
 * - 忽略构建产物、临时目录、外部参考仓及课程/私人目录；
 * - 为 `.js`/`.mjs` 工具脚本启用推荐规则并声明 Node 全局变量，为全仓 `.ts`/`.tsx` 启用 `typescript-eslint`；
 * - 通过 `no-restricted-imports` 强制约束 `apps/extension` 与 `apps/console` 只能经 `packages/*` 共享契约，禁止跨应用直接互导源码。
 */
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default [
  { ignores: ['**/dist/**', '**/.output*/**', '**/.wxt/**', '**/tmp/**', '**/research/repos/**', '**/experiments/**', '**/docs/course/**', 'private/**', '软工设计课/**'] },
  { ...js.configs.recommended, files: ['apps/**/*.{js,mjs}', 'scripts/**/*.mjs', 'tests/**/*.mjs'], languageOptions: { globals: { console: 'readonly', process: 'readonly', Buffer: 'readonly', URL: 'readonly', URLSearchParams: 'readonly', setTimeout: 'readonly' } } },
  ...tseslint.configs.recommended,
  {
    files: ['apps/extension/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['**/api/**', '**/console/**'] }],
    },
  },
  {
    files: ['apps/console/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['**/api/**', '**/extension/**'] }],
    },
  },
];
