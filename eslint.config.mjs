import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default [
  { ignores: ['**/dist/**', '**/.output*/**', '**/.wxt/**', '**/tmp/**', '**/research/repos/**', '**/experiments/**', '**/docs/course/**', 'private/**', '软工设计课/**'] },
  { ...js.configs.recommended, files: ['apps/**/*.{js,mjs}', 'scripts/**/*.mjs', 'tests/**/*.mjs'], languageOptions: { globals: { console: 'readonly', process: 'readonly', Buffer: 'readonly', URL: 'readonly', URLSearchParams: 'readonly', setTimeout: 'readonly' } } },
  ...tseslint.configs.recommended,
  {
    files: ['apps/extension/**/*.{ts,tsx}', 'apps/console/**/*.{ts,tsx}'],
    rules: {
      // 前端应用与后端服务通过 packages/* 的公开入口共享契约，禁止跨目录直接导入 api 源码。
      'no-restricted-imports': ['error', { patterns: ['**/api/**'] }],
    },
  },
];
