/**
 * TypeScript 类型补充声明：允许在脚本中以 `*.css?raw` 方式直接导入纯文本 CSS（供 Shadow DOM 注入样式）。
 */
declare module '*.css?raw' {
  const css: string;
  export default css;
}
