/**
 * 【它是干什么的】
 * TypeScript（带静态类型检查的 JavaScript 语言）的类型声明补充文件，让代码可以按纯文本字符串形式导入 CSS（层叠样式表）文件。
 *
 * 【谁会用到它】
 * 在代码编译和类型检查阶段由 TypeScript 编译器自动读取，供需要把外部 `.css` 样式原样塞进 Shadow DOM（影子文档树）的页面脚本使用。
 *
 * 【核心做的事】
 * - 为 `*.css?raw`（带 `?raw` 原始文本后缀的样式导入语法）声明默认导出类型为 `string`（字符串），消除编辑器和构建时的模块类型报错。
 */
declare module '*.css?raw' {
  const css: string;
  export default css;
}
