# WebGuide AI

**WebGuide AI** 是一款面向桌面 Chrome／Edge 的实时网页操作引导扩展与端云协同平台。面对陌生复杂的网页工具（例如 GitHub、Figma、Wikipedia、OpenStreetMap），用户直接用自然语言说出想完成的事，扩展会在真实页面上实时高亮下一步控件并给出简短提示；全程由用户自己点击操作，扩展在每次界面变化后重新观察 DOM，并用确定性规则核验终点，既不越权代点，也不让模型凭感觉谎称完成。

**快速入口**　[产品主页](https://webguide.chuzhitairan.com/) · [Microsoft Edge 商店安装](https://microsoftedge.microsoft.com/addons/detail/webguide-ai/ohmechhcinicecapccmlpadlaeodppcc?hl=zh-CN) · [下载 v0.1.0 ZIP][preview-zip] · [安装与使用](#安装与使用) · [隐私政策](https://webguide.chuzhitairan.com/privacy) · [控制台公开演示](https://webguide.chuzhitairan.com/console/) · [系统架构与源码导读](docs/ARCHITECTURE.md)

---

## 核心亮点与实测数据

| 能力维度 | 我们是怎么做的 | 可复验实测结果 |
| --- | --- | --- |
| **实时引导与防幻觉核验** | 首读仅采集高价值可见节点（≤40 个），缺线索时由模型发起按需局部补看（Read）；收尾前必须在浏览器内按「找到入口 / 到达界面 / 设置生效 / 展开面板」实时重验 DOM，拒绝把导航链接或旧页面残留当作完成。 | 可复现 Eval 基准 3 轮共 **30 次试次**：**24/24 正例全部完成**、**6/6 反例 0 误收尾**；经验复用使导出任务单次模型调用从 **2 次降至 0 次**。[ADR-003](docs/design/ADR-003-控制台与可复现评测.md) |
| **端云经验学习与高并发治理** | 扩展自动从已核验操作中沉淀入口、查找词、同页状态路线与跨页多跳路线；服务端由 MySQL 承载候选池、审核与不可变发布快照，热读经 Redis Lua 单调世代缓存与进程内 Single-Flight 合并，异步统计走 Transactional Outbox + Redis Streams。 | 4,000 次 16 路并发读压测：100 站点下 MySQL 查询从 **4,000 → 75 次**、P95 延迟从 **66.44 ms → 10.76 ms**；1,000 站点下 MySQL 查询从 **4,000 → 516 次**、P95 从 **70.91 ms → 40.12 ms**。[ADR-002](docs/design/ADR-002-经验目录与托管边界.md) |
| **自带 Key 直连 + 邀请制托管网关** | 默认支持 17 个模型预设（开箱默认 DeepSeek 官方），密钥仅存浏览器当前会话，由扩展后台直连模型；获邀用户可选用 WebGuide 托管模式，通过双层 PKCE GitHub OAuth 登录，经服务端脱敏清洗、复杂度路由、三态半开熔断与“先预留后结算”账本经 SSE 推流。 | 生产环境 Edge 实测：正常引导 **774 ms** 完成（输入 4,226 / 输出 110 Token）；返回响应头后主动中止 **568 ms** 即时传导取消给上游并结算。[上线验收清单](deploy/trials/上线验收清单.md) |
| **可观测控制台与评测闭环** | React + Vite 构建的 `/console/` 集成经验治理工作台、Agent Trace 阶段瀑布流与 Harness Eval 配对对比面板；公网未登录演示读取构建校验过的静态 JSON 快照，实现公开展示与在线数据库物理隔离。 | 生产主机单机部署全套容器（MySQL 768 MiB + Redis 192 MiB + API 192 MiB + Worker 128 MiB），上线验收时整机仍余约 **2 GiB** 可用内存。[线上启用清单](deploy/trials/上线验收清单.md) |

---

## 系统全栈架构

```mermaid
flowchart LR
    subgraph Browser["浏览器端（Chrome / Edge MV3 扩展）"]
        UI["浮窗卡片 / 悬浮球 / 原生侧栏"]
        SW["后台 Service Worker（会话、经验召回、Trace 记录）"]
        CS["内容脚本（DOM 观察、终点核验、Driver.js 高亮）"]
        UI <--> SW
        SW <--> CS
    end

    LLM["17 家第三方模型服务（DeepSeek / OpenAI / Claude 等）"]
    SW -->|"默认：自带 API Key 直连"| LLM

    subgraph Edge["生产网关（Caddy · webguide.chuzhitairan.com）"]
        Web["静态官网 / 与控制台 /console/（含 CSP 与公开演示快照）"]
        Proxy["HTTPS 反向代理（/api/v2/*、到达线索接口与 SSE 流式透传）"]
    end

    SW -->|"经验目录同步、邀请制 SSE 托管、可选 Trace 上传"| Proxy
    Admin["访客 / 维护者 / 管理员浏览器"] --> Web
    Admin -->|"GitHub OAuth + CSRF 治理操作"| Proxy

    subgraph Backend["后端服务（Docker Compose 分层部署）"]
        API["Fastify API 服务（治理、托管网关、控制台与兼容层）"]
        Worker["独立 Worker 进程（Outbox 消费、统计聚合、TTL 清理）"]
    end

    Proxy --> API
    API -->|"托管模式：脱敏、路由、熔断、计量"| LLM

    subgraph Data["数据层（内网隔离）"]
        MySQL[("MySQL 8.4（候选、发布快照、Outbox、账本、Trace、Eval）")]
        Redis[("Redis 7.4 noeviction（单调世代缓存、滑动窗口限流、Streams）")]
    end

    API <--> MySQL
    API <--> Redis
    Worker <--> MySQL
    Worker <--> Redis
```

想进一步了解包边界、核心术语、五条端到端代码链路以及隐私安全防线，请直接阅读 **[系统架构与源码导读（docs/ARCHITECTURE.md）](docs/ARCHITECTURE.md)**。

---

## 仓库结构地图（Monorepo）

本项目使用 **npm workspaces** 管理，前端应用、后端服务与共享协议共用根目录锁文件与统一检查入口：

| 目录 / 文件 | 职责说明 | 入口与导读 |
| --- | --- | --- |
| `apps/extension/` | Chrome／Edge MV3 浏览器扩展（WXT + React + Driver.js）：浮窗/侧栏界面、后台状态机、内容脚本观察与终点核验 | [扩展模块说明](apps/extension/README.md) · [链路 A 源码导读](docs/ARCHITECTURE.md#链路-a扩展直连引导闭环) |
| `apps/api/` | Fastify 5 后端服务与独立 Outbox Worker：MySQL/Redis 经验治理与自动晋升/熔断、到达线索存储、邀请制 SSE 托管网关、控制台 API 与 Trace/Eval 存储 | [API 服务说明](apps/api/README.md) · [服务端链路导读](docs/ARCHITECTURE.md#链路-b邀请制托管-ai-网关) |
| `apps/console/` | React + Vite Web 控制台（部署在 `/console/`）：经验治理工作台、Agent Trace 瀑布流、Harness Eval 配对对比与静态公开演示 | [控制台说明](apps/console/README.md) · [公开演示](https://webguide.chuzhitairan.com/console/) |
| `packages/shared/` | 零运行依赖的共享协议与校验库（`@webguide/shared/*`）：引导请求、决策、经验目录、托管事件、控制台、Trace 与 Eval 契约 | [共享契约说明](packages/shared/README.md) · [包边界说明](docs/ARCHITECTURE.md#1-全景分层与包依赖) |
| `packages/model-client/` | 端云共用的多模型调用客户端（`@webguide/model-client/*`）：系统提示词按需拼装（`guide-prompts.ts`）与 OpenAI／原生／通义传输层 | [模型客户端说明](packages/model-client/README.md) |
| `deploy/trials/` | 生产与测试环境 Docker Compose 分层编排、Caddy 网关配置、运维命令与上线验收记录 | [部署与运维说明](deploy/trials/README.md) · [上线验收清单](deploy/trials/上线验收清单.md) |
| `tests/e2e/` | Playwright 隔离 Chromium 浏览器回归与 `@harness-eval` 评测套件，模拟可控模型回复与真实 DOM 交互 | [浏览器回归地图](tests/e2e/README.md) |
| `scripts/` | 自动化辅助脚本：扩展打包核验、MySQL/Redis 目录压测、可复现 Eval 执行与公开演示快照脱敏导出 | [scripts](scripts/) |
| `website/` | 产品主页静态源码（原生 HTML／CSS／JS 交互案例展示），部署在根路径 `/` | [website](website/) · [线上主页](https://webguide.chuzhitairan.com/) |
| `docs/` | 工程基线、架构导读、设计文档与 ADR、需求规格（SRS）、复用经验与课程交付材料 | [项目文档入口](docs/README.md) · [设计文档索引](docs/design/README.md) · [需求文档索引](docs/requirements/README.md) |
| `models/` | 软件工程分析建模产物：用例图、类图、状态图、顺序图、活动图、CRC 职责卡与 `.mmd`/`.puml` 源码 | [分析模型索引](models/README.md) |
| `research/` | 前期调研的 9 个开源网页引导／浏览器 Agent 项目源码阅读笔记、选型对照与版本清单 | [开源研究索引](research/README.md) |
| `experiments/` | 经验对照脚本与历史实验记录（更早的早期原型快照见 [`52a1b0e`](https://github.com/chuzhitairan/webguide-ai/tree/52a1b0ebd678d3b9ff5da7e50d92ad8f0df02bf4/experiments)） | [经验对照目录](experiments/experience-comparison/) |

---

<a id="试用新引导"></a>

## 安装与使用

### 安装扩展

- **Microsoft Edge（推荐）**：直接前往 [Microsoft Edge 加载项商店](https://microsoftedge.microsoft.com/addons/detail/webguide-ai/ohmechhcinicecapccmlpadlaeodppcc?hl=zh-CN) 一键安装。
- **Chrome（或手动加载 ZIP）**：
  1. 下载 [v0.1.0 安装包][preview-zip] 并解压到一个固定文件夹。
  2. 在 Chrome 打开 `chrome://extensions`（或在 Edge 打开 `edge://extensions`）。
  3. 打开右上角「开发者模式」，点击「加载解压缩的扩展」，找到包含 `manifest.json` 的那一层文件夹并选中。

后续更新版本时，解压新版并覆盖原安装文件夹内的文件，保持路径不变，再到扩展管理页点「重新加载」，已有配置即可自动沿用。

### 开始第一次引导

1. 打开任意普通网页（`http://` 或 `https://`，浏览器内部页会自动禁用工具栏入口），点击浏览器工具栏中的 WebGuide AI 图标。卡片顶部的「使用指南」可随时查看帮助。
2. 选择模型服务并填入对应的 API 密钥。新安装默认选 **DeepSeek 官方**；扩展只会把当前任务目标和必要的结构化网页线索发往你所选的模型服务。[模型配置与直连说明](docs/design/WebGuideAI-工程配置与开发方式-v0.1.md#6-扩展直连与模型配置)
3. 输入一个具体目标（例如 `在这个 GitHub 仓库中找到 Releases 入口`），点击「开始引导」。蓝色高亮框会指向当前建议操作的控件；屏外控件可能随自动滚动进入视口，由你亲自点击推进。

个人 API 密钥仅保存在当前浏览器会话内存中，关闭浏览器后需要重新填写。如果页面信息存在歧义，扩展会在卡片中向你追问细节后再继续。

收到托管邀请的用户，可在「模型服务」中选择「WebGuide 托管（邀请制）」并用 GitHub 登录，由 WebGuide 托管网关代为调用模型。

### 使用卡片和悬浮球

- 拖动卡片标题栏即可移动位置；点击「收起」或按 `Esc` 键可缩成悬浮球，开始在页面显示高亮指引时也会自动收起，避免遮挡视线。
- 点击悬浮球可以暂停、继续或查看当前状态；拖动松开后会自动贴边，也可使用键盘方向键微调卡片或悬浮球位置。
- 想彻底退出时，点卡片右上角「⋯」选择「关闭 WebGuide AI」，或在运行中的状态球里点「关闭并结束引导」。若个别网站的安全策略（CSP）限制页面内嵌卡片，按提示切换为 WebGuide 独立小窗口即可继续使用。

### 经验与联网

| 设置项 | 默认状态与用途 |
| --- | --- |
| 导航经验 | **默认开启**。扩展在本机自动学习并复用已经核对通过的入口、查找词与操作步骤。[共享经验说明](deploy/trials/README.md#怎么用共享经验) |
| 经验共享 | **首次打开可选**，之后随时在「经验共享」修改。开启后可匿名贡献和复用同站路线、查找线索及命中/失配结果。[共享经验说明](deploy/trials/README.md#怎么用共享经验) |
| 直接开页 | **默认开启**。任务需要跳转时，扩展可按授权打开相关网页并自动接续原任务。[开页与接续实测](docs/design/导航Harness-真实站点验证-2026-11-23.md#开页接入开发版后的复测) |
| 联网搜索 | **默认关闭**。需要查询当前网页之外的资料时，先选用支持内置联网搜索的模型服务再开启。[各服务的联网支持](docs/design/WebGuideAI-工程配置与开发方式-v0.1.md#常见模型-api-的联网搜索) |

---

## 本机开发

开发环境固定使用 **Node `24.22.3`** 和 **npm `11.19.1`**（参见根目录 `.node-version` 与 `package.json`）。克隆仓库后 5 分钟即可跑通全套构建与验证：

```sh
node --version          # 应为 v24.22.3
npm --version           # 应为 11.19.1
npm ci                  # 按锁文件安装全部 workspace 依赖
npm run check           # 一次跑完类型检查、ESLint、单测、API/控制台构建与扩展打包
```

执行完 `npm run check` 后，在浏览器「加载解压缩的扩展」中指向 `apps/extension/.output/chrome-mv3`，即可直接调试刚刚构建的扩展。

### 常用开发命令速查

| 命令 | 用途说明 |
| --- | --- |
| `npm run check` | 全量门禁：依次执行 `typecheck`、`lint`、`test`、`build:api`、`build:console`、`package:extension` |
| `npm run dev:extension` | 启动 WXT 扩展热重载开发模式（启动前自动构建共享包） |
| `npm run dev:api` | 构建并启动本机 Fastify API 服务（自动读取 `apps/api/.env`，若存在） |
| `npm run dev -w @webguide/console` | 启动 Phase 3 React 控制台的 Vite 本地开发服务器 |
| `npm test` | 运行 Vitest 单元测试（涵盖协议、扩展会话、模型传输层、API 路由与治理逻辑） |
| `npm run test:e2e` | 构建扩展与控制台后运行 Playwright 隔离浏览器回归（首次需先执行 `npx playwright install chromium`） |
| `npm run eval` | 执行可复现 `@harness-eval` 评测套件并输出 JSON 报告（可附加 `-- --suite benchmark --output tmp/eval/report.json --repeat 3`） |
| `npm run package:extension` | 单独构建扩展 ZIP 安装包并校验产物体积与清单（[打包说明](docs/design/WebGuideAI-工程配置与开发方式-v0.1.md#生成预览安装包)） |

- 想定位某一类浏览器回归测试，先看 [浏览器回归地图](tests/e2e/README.md)。
- 想顺着一次真实任务从界面一路读到 DOM 核验与服务端治理，请看 **[系统架构与源码导读](docs/ARCHITECTURE.md)**；协作规范与踩坑总结见 [贡献流程](CONTRIBUTING.md) 与 [项目经验索引](docs/experience/README.md)。

---

## 课程设计与期末答辩

> 课程评分仓库封存时间：**2027-01-08 12:00** · 对应版本标签：**[`v0.1.0`](https://github.com/chuzhitairan/webguide-ai/releases/tag/v0.1.0)** · **[课程展示与答辩证据总览](docs/course/README.md)** · [课程安排与评分依据](docs/course/课程任务与时间节点.md)

| 评审材料类别 | 仓库直达入口 |
| --- | --- |
| **调研与用户故事** | [需求调研报告](docs/course/week10/调研报告.md) · [发起人体验记录](docs/course/week10/发起人体验记录.md) · [开源项目调研](research/README.md) · [23 条用户故事 Issue（`story`）](https://github.com/chuzhitairan/webguide-ai/labels/story) |
| **需求规格与变更** | **[SRS v1.0 Release](https://github.com/chuzhitairan/webguide-ai/releases/tag/v1.0)** · [SRS v1.0 正文](docs/requirements/WebGuideAI-SRS-v1.0.md) · [需求变更记录（DC01–DC10 与基线声明）](docs/requirements/需求变更记录.md) |
| **分析模型与全链追溯** | [分析模型图与 `.mmd`/`.puml`/`.drawio` 源码](models/README.md) · [25 张 CRC 职责卡](models/CRC职责卡.md) · **[23 条故事全链追溯矩阵（终版）](docs/course/追溯矩阵-终版.md)** |
| **设计文档、ADR 与部署图** | [概要设计](docs/course/week14/README.md) · [API 契约](docs/course/week14/API契约.md) · [详细设计与部署图](docs/course/week15/README.md) · **[架构决策记录 ADR（001–004）](docs/adr/README.md)** · [生产部署指南](deploy/trials/README.md) |
| **测试、评审与 CI 过程** | [验收测试计划（T01–T07）](docs/course/week15/验收计划.md) · **[测试报告与核心模块覆盖率声明](docs/course/测试报告.md)** · **[设计与迭代评审记录](docs/course/设计与迭代评审记录.md)** · [GitHub Actions CI](https://github.com/chuzhitairan/webguide-ai/actions/workflows/check.yml) · [里程碑](https://github.com/chuzhitairan/webguide-ai/milestones?state=all) · [Releases 与版本标签](https://github.com/chuzhitairan/webguide-ai/releases) |
| **AI 使用与团队台账** | **[《AI 使用报告》（正式版）](docs/course/AI使用报告.md)** · [团队与过程台账](docs/course/week10/团队与过程台账.md) · [仓库协作规范](CONTRIBUTING.md) |
| **期末答辩演示包** | **[答辩材料总览](docs/course/final-defense/README.md)** · [答辩 PPTX](docs/course/final-defense/WebGuideAI-期末答辩.pptx) · [高清 PDF](docs/course/final-defense/WebGuideAI-期末答辩.pdf) · [主讲脚本与问答小抄](docs/course/final-defense/主讲讲稿与实操清单.md) |

全部 23 条故事已贯通「需求 → 用例 → 模型 → 代码/PR → 测试用例」，分析建模与实现对照见 [终版追溯矩阵](docs/course/追溯矩阵-终版.md) · [原固定教程归档 v0.2](docs/requirements/WebGuideAI-SRS-v0.2.md) · [导航 Harness 设计](docs/design/WebGuideAI-导航-Harness-设计.md)。

## 试用旧版实时引导

早期 GitHub 与 Figma 预设任务原型保存在 [原型快照 `52a1b0e`](https://github.com/chuzhitairan/webguide-ai/tree/52a1b0ebd678d3b9ff5da7e50d92ad8f0df02bf4)。早期固定路线、协作练习与文件核对的设计见 [旧版运行契约](docs/design/WebGuideAI-运行契约-v0.1.md)。

## 项目章程

| 项目 | 内容 |
| --- | --- |
| 目标 | 帮助刚接触复杂网页工具的组员从眼前的界面出发，一步步找到操作入口并核对结果，降低工具上手门槛。 |
| 当前增量 | 桌面 Chrome／Edge 扩展（`v0.1.0`）及端云治理与控制台体系，覆盖自然语言实时引导、确定性 DOM 核验、多源防刷自动治理、邀请制托管网关与可复现评测。 |
| 后续范围 | 扩大真实 OAuth 账号抽查并持续维护线上共享目录；原固定教程方案及其操作用户、作者／维护者、管理员角色规划见 [原项目提案](docs/requirements/项目提案-WebGuideAI.md) 与 [SRS v0.2](docs/requirements/WebGuideAI-SRS-v0.2.md)。 |
| 团队 | 五人小组，组长负责架构主线与集成，成员按实际参与认领可独立验收的工作包。[团队台账](docs/course/week10/团队与过程台账.md) |

## 过程模型与交付

项目采用**增量迭代模型**。每个增量围绕一段可独立试用的能力，完整经历计划、设计、构造、自动化验证与评审后形成可交付版本，需求、模型、代码与验收通过 Issue、PR 与 ADR 双向关联。

选择增量迭代的核心原因是网页 DOM 会持续改版，大语言模型对同一页面也可能给出不同判断——只有尽早把可用增量放到真实网站和隔离浏览器中跑通，才能按真实卡点调整下一轮架构（如本项目的 Phase 1–3 演进），并留存可复现的压测与评测证据。课程要求至少 3 个可交付增量与 2 轮完整迭代，文档基线与软件版本分别记录，发布历史见 [Releases](https://github.com/chuzhitairan/webguide-ai/releases) 与 [课程数量要求](docs/course/课程任务与时间节点.md#4-必须满足的数量要求)。

## 风险清单

| 风险 | 潜在影响 | 应对机制与当前证据 |
| --- | --- | --- |
| 网页改版或控件被替换 | 高亮指向错误或失效位置 | 每轮交互后重新观察 DOM，按 `documentId` 与五元组身份复核控件归属，失效即撤销提示并回退到模型重新判断。 |
| 模型幻觉把中间步骤当完成 | 用户停在错误终点 | 用 [completion-proof.ts](apps/extension/src/page/completion-proof.ts) 按入口、到达、设置生效、展开四类条件做本地确定性核验；Eval 30 次基准达到 6/6 反例 0 误收尾。 |
| 模型超时、上游抖动或预算失控 | 引导卡死或产生异常费用 | 扩展侧实施任务 12 次／回合 3 次 & 45 秒双层预算与自动纠错重试；托管网关配备三态半开熔断、客户端断连即时取消与原子预留账本。 |
| 调研或评审证据不足 | 需求偏离真实痛点或材料缺项 | 分别保留公开调研、真实站点走查、真人访谈、正式评审与自动化回归产物。 |

## 仓库协作

所有改动通过 Pull Request 合入 `main`，详见 [贡献流程](CONTRIBUTING.md) 与 [仓库配置记录](docs/course/week10/仓库配置与提交清单.md)。本地第三方参考源码位于 `research/repos/`，课程原始资料位于 `软工设计课/`，临时运行输出写入已忽略的 `tmp/`；研究结论、版本清单与可复现脚本随仓库维护，访谈仅提交获准的匿名摘要。

## AI 使用

AI 辅助开展开源调研、文档整理、代码草稿与测试编写；团队成员负责架构拍板、源码核读、真机实测、评审与生产发布放行。完整的工具清单、各阶段参与比例估算、人工把关机制及 4 个真实修改／拒绝 AI 产出的具体案例见 **[《AI 使用报告》（正式版）](docs/course/AI使用报告.md)**，过程流水见 [团队与过程台账](docs/course/week10/团队与过程台账.md)，协作约定见 [AGENTS.md](AGENTS.md)。

[preview-zip]: https://github.com/chuzhitairan/webguide-ai/releases/download/v0.1.0/webguide-ai-v0.1.0-chrome-edge.zip
