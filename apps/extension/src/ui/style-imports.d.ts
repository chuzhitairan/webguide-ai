/**
 * TypeScript（静态类型脚本语言）模块声明文件，支持以原始字符串形式导入 CSS（层叠样式表）资源。
 *
 * 调用方：由 TypeScript 编译器在类型检查与构建阶段自动加载，供需向 Shadow DOM（样式隔离容器）注入样式的脚本使用。
 * 核心能力：为 `*.css?raw`（原始文本导入后缀）声明默认导出类型 `string`，消除静态类型校验报错。
 */
declare module '*.css?raw' {
  const css: string;
  export default css;
}
