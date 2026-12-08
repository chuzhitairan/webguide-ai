# WebGuide AI

WebGuide AI 是一款网页操作引导扩展。第一次用 GitHub 等工具协作时，组员可以直接说出想做的事。AI 根据眼前的页面给出高亮和提示，用户自己操作，扩展随后核对结果。

**组内试用**　[下载 v0.0.9（Chrome／Edge）](https://github.com/chuzhitairan/webguide-ai/releases/download/v0.0.9/webguide-ai-v0.0.9-chrome-edge.zip) · [安装与试用说明](#试用新引导)

**当前进度**　实时引导原型已能试用，支持自然语言目标、局部补看、操作后复查和故障恢复。扩展用个人 API 密钥直连模型。GitHub、Figma 和维基百科已有实测记录。[工程进度](docs/README.md) · [真实站点验证](docs/design/导航Harness-真实站点验证-2026-11-23.md) · [试用新引导](#试用新引导)

## 课程设计检查

| 周次 | 教师检查内容与仓库入口 |
| --- | --- |
| **第 12 周 · 分析建模** | [分析建模成果](docs/course/week12/README.md) · [类图、状态图、顺序图及源码](models/README.md) · [追溯矩阵 v1](docs/course/week12/追溯矩阵-v1.md) |
| 第 11 周 · 需求评审 | [评审过程与历史材料](docs/course/week11/README.md) · [SRS v1.0 需求基线](docs/requirements/WebGuideAI-SRS-v1.0.md) · [23 条故事 Issue](https://github.com/chuzhitairan/webguide-ai/labels/story) |
| 第 10 周 · 需求调研 | [调研报告](docs/course/week10/调研报告.md) · [14 条用户故事初稿](docs/course/week10/用户故事.md) · [课堂演示材料](docs/course/week10/presentation/README.md) |
| 第 9 周 · 组队与立项 | [选题 Issue](https://github.com/chuzhitairan/webguide-ai/issues/1) · [调研计划](docs/course/week10/调研计划.md) · [仓库配置与提交](docs/course/week10/仓库配置与提交清单.md) |
| 课程全过程 | [课程资料总览](docs/course/README.md) · [教学时间表与最终交付物](docs/course/课程任务与时间节点.md) · [团队与 AI 使用台账](docs/course/week10/团队与过程台账.md) |

分析建模以 SRS v1.0 的需求编号为依据，覆盖实时引导和后续经验复用。[需求基线 Release](https://github.com/chuzhitairan/webguide-ai/releases/tag/v1.0) · [原固定教程方案 v0.2](docs/requirements/WebGuideAI-SRS-v0.2.md) · [导航 Harness 设计](docs/design/WebGuideAI-导航-Harness-设计.md)

## 本机开发

1. 使用 Node 24.22.3 和 npm 11.19.1。在仓库根目录运行 `npm ci`。
2. 运行 `npm run check`，检查类型、运行测试并构建扩展与本机服务。
3. 在 Chrome 或 Edge 的扩展管理页打开开发者模式，加载 `apps/extension/.output/chrome-mv3`。已有本机安装时可点击「重新加载」。

- 首次执行浏览器测试前运行 `npx playwright install chromium`。随后运行 `npm run test:e2e`，在独立 Chromium 中验证侧栏和模拟引导。
- `npm run dev:api` 供本机服务实验使用。常规试用从扩展侧栏开始。

## 试用新引导

下载 [v0.0.9 安装包](https://github.com/chuzhitairan/webguide-ai/releases/tag/v0.0.9)并解压。在 Chrome 的 `chrome://extensions` 或 Edge 的 `edge://extensions` 打开开发者模式，选择「加载解压缩的扩展」，选中包含 `manifest.json` 的文件夹。扩展可访问普通网页，引导运行时会读取当前任务的页面。

已经加载过旧版时，可以将新版文件解压到原目录，在扩展管理页点「重新加载」，再刷新正在试用的网页。

1. 在练习网页点击工具栏上的 WebGuide AI 图标，打开网页角落的小卡片。首次使用可以点卡片顶部的「使用指南」。
2. 默认使用「DeepSeek 官方」。在「模型 API 密钥」填入对应的密钥，也可以在「模型服务」里选择其他预设。已保存的密钥可在「模型设置」里修改。输入目标，例如「带我找到这个页面的导出设置」，然后点「开始引导」。扩展会把目标和必要的页面线索发给你选的模型服务。[模型配置与接口说明](docs/design/WebGuideAI-工程配置与开发方式-v0.1.md#6-扩展直连与模型配置)
3. 跟着蓝框和提示操作。定位到屏外控件后，扩展可以滚到它的位置再高亮。点击、输入和提交由你完成。密钥在本次浏览器会话中有效，退出浏览器后重新填写。模型地址和名称可以继续沿用。

遇到几个不同的设置方向时，引导会在确认共同路径后请你选一个。补看仍缺线索时会结束本轮，你可以修改目标、继续引导或进入相关页面。

拖动标题栏可以移动卡片。点击「收起」或按 Esc，卡片会收成悬浮球。出现可执行的指引后，卡片也会自动收成状态球。球上的图标提示当前进度，点击球可暂停、继续或打开详情。球可以拖动，松手后自动贴边。标题栏和球的移动区也支持方向键。完成后可查看结果、补填反馈或开始新任务。网页限制嵌入时，可在提示中打开 WebGuide 的小窗口。

关闭时，打开卡片右上角的「⋯」菜单（更多操作），选择「关闭 WebGuide AI」。运行中也可以点状态球，在操作面板底部选「关闭并结束引导」。关闭后可用浏览器工具栏的扩展图标重新打开。

「启用导航经验（试验）」和「共享导航经验（试验）」默认开启。扩展会按站点自动收发已经现场核对的入口、查找词和标题字号设置。换到另一个页面时，扩展会重新检查这条经验能否使用。可以在「模型设置」中关闭其中任一开关。[经验模块设计](docs/design/WebGuideAI-经验模块设计.md) · [共享经验说明](deploy/trials/README.md#怎么用共享搜索经验)

首次打开卡片时，扩展会说明组内试用记录的内容。勾选同意后开始自动记录，实际结果和卡点可以在引导后补填。[开启和查看试用记录](deploy/trials/README.md)

直接开页默认开启。扩展可在当前标签页打开相关网页，随后继续引导。Google 表单的账号由你核对。选账号在同一窗口打开新标签时，引导会自动接过去。[试验记录](docs/design/导航Harness-真实站点验证-2026-11-23.md#开页接入开发版后的复测)

「联网搜索」默认关闭。打开后，支持搜索的模型服务可在新任务开始时搜索。需要扩展打开查到的入口时，保持「允许引导直接打开网页」开启。例如输入「联网查找并打开 Google 账号归属地更改申请表」，收到来源后卡片会提示正在核对。[各服务的联网支持](docs/design/WebGuideAI-工程配置与开发方式-v0.1.md#常见模型-api-的联网搜索)

试用时可以先做一项明确任务，例如在 GitHub 找仓库的 Releases，或在英文维基百科找到词条当前版本的永久链接。复杂目标、动态加载的菜单和个别模型接口可能需要分步或重试。Chrome 和 Edge 普通网页是当前试用范围。[真实站点验证](docs/design/导航Harness-真实站点验证-2026-11-23.md)

## 试用旧版实时引导

早期 GitHub 和 Figma 引导保存在[原型快照 `52a1b0e`](https://github.com/chuzhitairan/webguide-ai/tree/52a1b0e)。固定路线、协作练习和文件核对的设计见[旧版运行契约](docs/design/WebGuideAI-运行契约-v0.1.md)。

## 从哪里找文件

| 我想找 | 入口 |
| --- | --- |
| 实现和部署 | [浏览器扩展](apps/extension/) · [模型协议与试用服务](apps/api/) · [服务器部署](deploy/trials/README.md) |
| 自动化测试 | [浏览器测试](tests/e2e/) · [GitHub Actions](https://github.com/chuzhitairan/webguide-ai/actions) |
| 产品需求、设计与实施记录 | [项目文档](docs/README.md) |
| 实验和开源借鉴 | [经验对照](experiments/experience-comparison/) · [早期原型快照](https://github.com/chuzhitairan/webguide-ai/tree/52a1b0ebd678d3b9ff5da7e50d92ad8f0df02bf4/experiments) · [开源研究](research/README.md) |
| 如何参与开发 | [贡献流程](CONTRIBUTING.md)、[项目经验](docs/experience/README.md) |

## 项目章程

| 项目 | 内容 |
| --- | --- |
| 目标 | 帮助刚接触网页工具的组员完成自己的操作目标，从眼前的界面开始，一步步找到入口并核对结果。 |
| 当前增量 | 桌面 Chrome／Edge 扩展，覆盖自然语言目标、网页高亮、用户操作后的观察与恢复。以公开或练习页面验证实际任务。 |
| 后续范围 | 用试用记录验证经验积累和复用，逐步评估共享与维护。原固定教程方案及其操作用户、作者／维护者、管理员角色见[原项目提案](docs/requirements/项目提案-WebGuideAI.md)和 [SRS v0.2](docs/requirements/WebGuideAI-SRS-v0.2.md)。 |
| 团队 | 五人，组长负责主线与集成，成员按实际参与认领可独立验收的工作包。[团队台账](docs/course/week10/团队与过程台账.md) |

## 过程模型与交付

采用增量迭代。每个增量围绕一段可以独立试用的功能，经过计划、构造、测试和评审后形成可交付版本。需求、模型、代码和验收通过 Issue 与 PR 关联。

网页会动态变化，模型也会在相同页面上作出不同判断。增量交付让组员尽早使用真实页面，按实际卡点安排下一版，并保留各版的测试和评审依据。

课程要求至少 3 个可交付增量、2 轮完整迭代。文档基线与软件版本分别记录，当前发布状态见 [Releases](https://github.com/chuzhitairan/webguide-ai/releases)。[课程数量要求](docs/course/课程任务与时间节点.md#4-必须满足的数量要求)

## 风险清单

| 风险 | 影响 | 应对与当前证据 |
| --- | --- | --- |
| 页面改版或控件被替换 | 指向错误位置 | 新一轮重新观察，绘制前复核控件及其归属，及时撤销已失效提示。 |
| 把中间步骤当成完成 | 用户停在错误终点 | 分别核对入口、实际到达和设置生效。测试覆盖过期证据、同名控件和未生效状态。 |
| 模型超时或返回无效结果 | 引导中断 | 控制重试与会话额度，侧栏可沿原目标恢复。 |
| 调研或评审证据不足 | 需求偏差、材料缺项 | 分别保留公开调研、组员试用、真人访谈与正式评审的实际记录。 |

## 仓库协作

改动通过 PR 合入 `main`。查看[贡献流程](CONTRIBUTING.md)了解验证、评审和合并方式。[仓库配置记录](docs/course/week10/仓库配置与提交清单.md)记录分支保护、看板和里程碑。

本地的上游学习副本放在 `research/repos/`，教师原始资料放在 `软工设计课/`，临时输出放在 `tmp/`。研究结论、来源与可复用的实验脚本随仓库维护，访谈只提交获准的匿名摘要。

## AI 使用

AI 辅助研究、文档与实现草稿；成员负责理解、核读、真人访谈、需求与设计确认、评审及放行。按[过程台账](docs/course/week10/团队与过程台账.md)持续记录用途、核查和实际修改案例。[助手协作说明](AGENTS.md)
