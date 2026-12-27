// ESLint（静态代码体检工具）配置文件，运行 `npm run lint` 时读取。
// 除了检查常见语法隐患（如未使用的变量），这里还用来强制守住 Monorepo 的模块依赖边界。
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default [
  // 忽略自动生成的构建产物、临时文件、外部参考仓和私人/课程目录，只检查自己写的源码。
  { ignores: ['**/dist/**', '**/.output*/**', '**/.wxt/**', '**/tmp/**', '**/research/repos/**', '**/experiments/**', '**/docs/course/**', 'private/**', '软工设计课/**'] },
  // 对纯 JavaScript / .mjs 脚本（如 scripts/ 里的工具脚本）启用官方推荐规则，并声明 Node 全局对象。
  { ...js.configs.recommended, files: ['apps/**/*.{js,mjs}', 'scripts/**/*.mjs', 'tests/**/*.mjs'], languageOptions: { globals: { console: 'readonly', process: 'readonly', Buffer: 'readonly', URL: 'readonly', URLSearchParams: 'readonly', setTimeout: 'readonly' } } },
  // 对全部 TypeScript 文件启用 typescript-eslint 推荐规则。
  ...tseslint.configs.recommended,
  {
    files: ['apps/extension/**/*.{ts,tsx}'],
    rules: {
      // 架构红线：扩展只能通过 packages/* 共享契约，禁止跨目录直接导入后端或控制台源码。
      'no-restricted-imports': ['error', { patterns: ['**/api/**', '**/console/**'] }],
    },
  },
  {
    files: ['apps/console/**/*.{ts,tsx}'],
    rules: {
      // 架构红线：控制台只能通过 packages/* 共享契约，禁止跨目录直接导入后端或扩展源码。
      'no-restricted-imports': ['error', { patterns: ['**/api/**', '**/extension/**'] }],
    },
  },
];
