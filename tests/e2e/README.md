# 浏览器回归怎么读

测试会创建只用于当前用例的 Chromium 配置，加载构建好的扩展，在练习页上模拟用户操作。HTTP 请求须由用例的模拟路由处理。多数用例用固定模型回复，能重复检查浏览器是否正确高亮、核对结果或恢复任务。真实模型和站点的表现见[实测记录](../../docs/design/导航Harness-真实站点验证-2026-11-23.md)。

| 想验证什么 | 测试文件 |
| --- | --- |
| 从开始引导到确认结果，包括超时重试和用户补充确认 | [guide.spec.ts](guide.spec.ts) |
| 同名控件、屏外入口、遮挡和属性栏换选择 | [guide-targets.spec.ts](guide-targets.spec.ts) |
| 到达详情、换页接续、新标签和开页前复查 | [guide-arrival.spec.ts](guide-arrival.spec.ts) |
| 字号效果、模型使用经验和本机经验复用 | [guide-experience.spec.ts](guide-experience.spec.ts) |
| 学习同文档改址和跨页步骤、改述复用、核对对象及跳转变化 | [interaction-experience.spec.ts](interaction-experience.spec.ts) |
| 从已核验的局部跳转提炼文字提示，并用另一份浏览器配置复验命中 | [arrival-experience.spec.ts](arrival-experience.spec.ts) |
| 模型内置联网搜索和开页 | [guide-search.spec.ts](guide-search.spec.ts) |
| 各浏览器配置自动贡献和复用搜索经验与状态路线。覆盖三十条同起点路线的候选筛选、屏外和稍晚渲染的控件 | [shared-lookups.spec.ts](shared-lookups.spec.ts) |
| 两份配置共享跨页路线、复验完成条件，以及链路改址或控件复位后的回退 | [shared-navigation.spec.ts](shared-navigation.spec.ts) |
| 卡片、悬浮球和侧栏交互，小窗口收起与关闭，恢复开页设置，首次共享选择与旧设置迁移 | [dock.spec.ts](dock.spec.ts) · [sidepanel.spec.ts](sidepanel.spec.ts) |
| 选择模型服务以及联网配置 | [providers.spec.ts](providers.spec.ts) |
| GitHub、Figma、维基百科等常见页面结构 | [task-matrix.spec.ts](task-matrix.spec.ts) |

首次准备环境和全量测试入口见[开发说明](../../README.md#本机开发)。构建之后，以下命令只跑到达和换页相关用例。

```sh
npx playwright test tests/e2e/guide-arrival.spec.ts
```

读用例时可以顺着三个动作看。先准备页面和模型回复，再模拟用户点击或换页，最后检查蓝框位置和侧栏状态。测试共用的配置、扩展加载和模型模拟从这里读。 [fixtures.ts](fixtures.ts)

浏览器会等待扩展后台的工具栏监听就绪再触发按钮。小窗口兜底用例只在临时扩展副本中跳过嵌入卡片的启动，验证用户打开独立小窗口后仍能使用原功能。
