# 浏览器回归怎么读

测试会创建只用于当前用例的 Chromium 配置，加载构建好的扩展，在练习页上模拟用户操作。多数用例用固定模型回复，能重复检查浏览器是否正确高亮、核对结果或恢复任务。真实模型和站点的表现见[实测记录](../../docs/design/导航Harness-真实站点验证-2026-11-23.md)。

| 想验证什么 | 测试文件 |
| --- | --- |
| 从开始引导到确认结果，包括超时重试和用户补充确认 | [guide.spec.ts](guide.spec.ts) |
| 同名控件、屏外入口、遮挡和属性栏换选择 | [guide-targets.spec.ts](guide-targets.spec.ts) |
| 到达详情、换页接续、新标签和开页前复查 | [guide-arrival.spec.ts](guide-arrival.spec.ts) |
| 字号效果、模型使用经验和本机经验复用 | [guide-experience.spec.ts](guide-experience.spec.ts) |
| 模型内置联网搜索和开页 | [guide-search.spec.ts](guide-search.spec.ts) |
| 两个独立浏览器配置自动贡献和复用经验 | [shared-lookups.spec.ts](shared-lookups.spec.ts) |
| 卡片、悬浮球和侧栏交互 | [dock.spec.ts](dock.spec.ts) · [sidepanel.spec.ts](sidepanel.spec.ts) |
| 选择模型服务以及联网配置 | [providers.spec.ts](providers.spec.ts) |
| GitHub、Figma、维基百科等常见页面结构 | [task-matrix.spec.ts](task-matrix.spec.ts) |

首次准备环境和全量测试入口见[开发说明](../../README.md#本机开发)。构建之后，以下命令只跑到达和换页相关用例。

```sh
npx playwright test tests/e2e/guide-arrival.spec.ts
```

读用例时可以顺着三个动作看。先准备页面和模型回复，再模拟用户点击或换页，最后检查蓝框位置和侧栏状态。测试共用的配置、扩展加载和模型模拟从这里读。 [fixtures.ts](fixtures.ts)
