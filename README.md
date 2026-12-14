# WebGuide AI

WebGuide AI 是一款网页操作引导扩展。第一次用 GitHub 等工具协作时，组员可以直接说出想做的事。AI 根据眼前的页面给出高亮和提示，用户自己操作，扩展随后核对结果。

**下载扩展**　[产品主页](https://webguide.chuzhitairan.com/) · [下载 v0.0.12（Chrome／Edge）][preview-zip] · [安装与使用](#安装与使用) · [控制台公开演示](https://webguide.chuzhitairan.com/console/)

**当前进度**　扩展支持自然语言目标、局部补看、操作后复查和故障恢复，并用个人 API 密钥直连模型。GitHub、Figma 和维基百科已有实测记录。[工程进度](docs/README.md) · [真实站点验证](docs/design/导航Harness-真实站点验证-2026-11-23.md)

<a id="试用新引导"></a>

## 安装与使用

### 安装扩展

1. 下载 [v0.0.12 安装包][preview-zip]并解压到一个固定文件夹。
2. 在 Chrome 打开 `chrome://extensions`，或在 Edge 打开 `edge://extensions`。
3. 打开「开发者模式」，点「加载解压缩的扩展」。找到 `manifest.json`，选中直接包含它的文件夹。

更新时，先解压新版，用新版文件替换原安装文件夹中的内容。保持原安装路径，再到扩展管理页点「重新加载」，已有配置可以沿用。

### 开始第一次引导

1. 打开一个普通网页，在浏览器工具栏点 WebGuide AI。卡片顶部的「使用指南」可以随时打开。
2. 选择模型服务，填入对应的 API 密钥。新安装默认选 DeepSeek 官方。扩展会把任务目标和必要的网页线索发给该模型服务。 [模型配置](docs/design/WebGuideAI-工程配置与开发方式-v0.1.md#6-扩展直连与模型配置)
3. 输入一个具体目标，例如 `在这个 GitHub 仓库中找到 Releases 入口`，点「开始引导」。蓝框会指向当前建议的控件。屏外控件可能随自动滚动进入视口，由你点击并继续操作。

密钥保存在当前浏览器会话中。退出浏览器后需要再次填写。如果扩展询问细节，可以补充目标再继续。

收到托管邀请的用户，可以从「模型服务」选择「WebGuide 托管（邀请制）」并用 GitHub 登录，由 WebGuide 服务调用模型。

### 使用卡片和悬浮球

- 拖动标题栏移动卡片。点「收起」或按 Esc，卡片会缩成悬浮球。开始显示指引后也会自动收起。
- 点悬浮球可以暂停、继续或查看详情。球可以拖动，松开后贴边。键盘方向键也能移动卡片或悬浮球。
- 想退出时，打开卡片右上角「⋯」并选择「关闭 WebGuide AI」。运行中可以在状态球里点「关闭并结束引导」。网页限制嵌入时，可以按提示打开 WebGuide 的小窗口。

### 经验与联网

| 设置 | 默认状态和用途 |
| --- | --- |
| 导航经验 | 扩展默认会在本机学习和使用已核对的入口、查找词和操作步骤。 [共享经验说明](deploy/trials/README.md#怎么用共享经验) |
| 经验共享 | 首次打开时可选择开启，之后在「经验共享」修改。开启后可贡献和复用路线、查找线索及核验结果。 [共享经验说明](deploy/trials/README.md#怎么用共享经验) |
| 直接开页 | 默认开启。扩展可以打开相关网页，再继续原任务。 [开页与接续实测](docs/design/导航Harness-真实站点验证-2026-11-23.md#开页接入开发版后的复测) |
| 联网搜索 | 默认关闭。需要查找网页之外的信息时，选支持搜索的模型服务再打开此项。 [各服务的联网支持](docs/design/WebGuideAI-工程配置与开发方式-v0.1.md#常见模型-api-的联网搜索) |

## 本机开发

开发时使用项目固定的 Node 24.22.3 和 npm 11.19.1。在仓库根目录运行以下命令。

```sh
node --version
npm --version
npm ci
npm run check
```

`npm run check` 会检查类型和代码规范、运行单元测试，并构建服务和扩展安装包。用浏览器的「加载解压缩的扩展」打开 `apps/extension/.output/chrome-mv3`，就能试用刚构建的版本。只打包扩展时，运行 `npm run package:extension`。[打包与交付说明](docs/design/WebGuideAI-工程配置与开发方式-v0.1.md#生成预览安装包)

第一次执行浏览器回归时，先运行 `npx playwright install chromium`，再运行 `npm run test:e2e`。测试会启动独立的 Chromium 配置。想看某一类用例，先打开测试地图。 [浏览器回归地图](tests/e2e/README.md)

想顺着一次实际任务读代码，可以从卡片提交目标的地方开始。 [按任务读源码](docs/design/WebGuideAI-工程配置与开发方式-v0.1.md#顺着一次任务读源码)

## 从哪里找文件

| 我想找 | 入口 |
| --- | --- |
| 实现和部署 | [浏览器扩展](apps/extension/) · [模型协议与经验服务](apps/api/) · [服务器部署](deploy/trials/README.md) |
| 自动化测试 | [浏览器回归地图](tests/e2e/README.md) · [GitHub Actions](https://github.com/chuzhitairan/webguide-ai/actions) |
| 产品需求、设计与实施记录 | [项目文档](docs/README.md) |
| 实验和开源借鉴 | [经验对照](experiments/experience-comparison/) · [早期原型快照](https://github.com/chuzhitairan/webguide-ai/tree/52a1b0ebd678d3b9ff5da7e50d92ad8f0df02bf4/experiments) · [开源研究](research/README.md) |
| 如何参与开发 | [贡献流程](CONTRIBUTING.md)、[项目经验](docs/experience/README.md) |

## 课程设计检查

| 周次 | 教师检查内容与仓库入口 |
| --- | --- |
| **第 12 周 · 分析建模** | [分析建模成果](docs/course/week12/README.md) · [类图、状态图、顺序图及源码](models/README.md) · [追溯矩阵 v1](docs/course/week12/追溯矩阵-v1.md) |
| 第 11 周 · 需求评审 | [评审过程与历史材料](docs/course/week11/README.md) · [SRS v1.0 需求基线](docs/requirements/WebGuideAI-SRS-v1.0.md) · [23 条故事 Issue](https://github.com/chuzhitairan/webguide-ai/labels/story) |
| 第 10 周 · 需求调研 | [调研报告](docs/course/week10/调研报告.md) · [14 条用户故事初稿](docs/course/week10/用户故事.md) · [课堂演示材料](docs/course/week10/presentation/README.md) |
| 第 9 周 · 组队与立项 | [选题 Issue](https://github.com/chuzhitairan/webguide-ai/issues/1) · [调研计划](docs/course/week10/调研计划.md) · [仓库配置与提交](docs/course/week10/仓库配置与提交清单.md) |
| 课程全过程 | [课程资料总览](docs/course/README.md) · [教学时间表与最终交付物](docs/course/课程任务与时间节点.md) · [团队与 AI 使用台账](docs/course/week10/团队与过程台账.md) |

分析建模以 SRS v1.0 的需求编号为依据，覆盖实时引导和后续经验复用。[需求基线 Release](https://github.com/chuzhitairan/webguide-ai/releases/tag/v1.0) · [原固定教程方案 v0.2](docs/requirements/WebGuideAI-SRS-v0.2.md) · [导航 Harness 设计](docs/design/WebGuideAI-导航-Harness-设计.md)

## 试用旧版实时引导

早期 GitHub 和 Figma 引导保存在[原型快照 `52a1b0e`](https://github.com/chuzhitairan/webguide-ai/tree/52a1b0ebd678d3b9ff5da7e50d92ad8f0df02bf4)。固定路线、协作练习和文件核对的设计见[旧版运行契约](docs/design/WebGuideAI-运行契约-v0.1.md)。

## 项目章程

| 项目 | 内容 |
| --- | --- |
| 目标 | 帮助刚接触网页工具的组员完成自己的操作目标，从眼前的界面开始，一步步找到入口并核对结果。 |
| 当前增量 | 桌面 Chrome／Edge 扩展，覆盖自然语言目标、网页高亮、用户操作后的观察与恢复。以公开或练习页面验证实际任务。 |
| 后续范围 | 扩大共享经验的试用场景，对照记录经验命中、回退和引导耗时。原固定教程方案及其操作用户、作者／维护者、管理员角色见[原项目提案](docs/requirements/项目提案-WebGuideAI.md)和 [SRS v0.2](docs/requirements/WebGuideAI-SRS-v0.2.md)。 |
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

[preview-zip]: https://github.com/chuzhitairan/webguide-ai/releases/download/v0.0.12/webguide-ai-v0.0.12-chrome-edge.zip

## AI 使用

AI 辅助研究、文档与实现草稿；成员负责理解、核读、真人访谈、需求与设计确认、评审及放行。按[过程台账](docs/course/week10/团队与过程台账.md)持续记录用途、核查和实际修改案例。[助手协作说明](AGENTS.md)
