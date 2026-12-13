import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default [
  { ignores: ['**/dist/**', '**/generated/**', '**/.output*/**', '**/.wxt/**', '**/tmp/**', '**/research/repos/**', '**/experiments/**', '**/docs/course/**'] },
  { ...js.configs.recommended, files: ['apps/**/*.{js,mjs}', 'scripts/**/*.mjs', 'tests/**/*.mjs'], languageOptions: { globals: { console: 'readonly', process: 'readonly', Buffer: 'readonly', URL: 'readonly', URLSearchParams: 'readonly', setTimeout: 'readonly' } } },
  ...tseslint.configs.recommended,
  {
    files: ['apps/extension/**/*.{ts,tsx}'],
    rules: {
      // 两个应用通过 packages 的公开入口共享代码。
      'no-restricted-imports': ['error', { patterns: ['**/api/**'] }],
    },
  },
];
