# WebGuide AI 工程配置与开发方式 v0.1

> 更新于 2026-12-14 · 适用版本：`v0.0.12` 全栈基线（扩展 + 经验治理与托管 API + Web 控制台）。
> 本文面向新接手工程的开发者，说明 Monorepo 组织方式、依赖版本、常用命令、源码阅读入口、权限边界以及模型直连/托管配置。

## 1. 采用方式及理由

WebGuide AI 采用 **TypeScript 全栈 Monorepo（npm workspaces）**，让浏览器扩展、后端 API、Web 控制台与共享包共用一份根目录依赖锁文件（`package-lock.json`）和一套统一的质量检查入口。

| 架构方案 | 本项目取舍 |
| --- | --- |
| **npm workspaces（采用）** | `packages/shared` 与 `packages/model-client` 作为内部包由三大应用共享，一次 `npm ci` 完成安装，`npm run check` 一键跑完类型、静态检查、单测与全端构建 |
| 扩展、后端、控制台分仓 | 物理边界独立，但当前由小团队推进、跨端引导协议与治理契约共同演进，分仓同步发版和跨仓联测的摩擦成本过高 |
| 后端改用 Java / Spring | 对部分企业实习方向友好，但本项目核心是浏览器端云协同，选用 TypeScript + Fastify 可直接复用同一份协议校验器与类型定义，调试链路更短；HTTP / SSE 契约本身不绑定 Node 专有传输 |

端云职责保持清晰边界：浏览器扩展负责网页观察、任务推进、高亮绘制与最终 DOM 核验；默认公开模式由扩展后台直接用用户的 API Key 调用模型服务，同时为获准用户提供可选的邀请制托管 SSE 网关；后端 API 还承担 MySQL 8 + Redis 7 经验目录治理、端云诊断 Trace 汇总与控制台接口。

## 2. 版本与依赖

项目通过根目录 `.node-version` 与 `package.json` 锁定运行时版本，安装依赖统一使用 `npm ci`，确保本机与 CI 环境完全一致。

| 模块 / 工具 | 当前锁定版本 | 工程用途与落地方式 |
| --- | --- | --- |
| Node.js | `24.22.3`（LTS） | `.node-version` 与 CI 统一声明，不强制覆盖本机全局默认 Node（可用 NVM 切换）[Node 24.22.3](https://nodejs.org/en/blog/release/v24.22.3) |
| npm | `11.19.1` | 根目录 `packageManager` 锁定版本，管理 workspaces 与锁文件 |
| TypeScript | `5.9.3` | 扩展与控制台使用 Bundler 解析，后端与共享包采用 NodeNext ESM |
| WXT | `0.21.5` | Chrome / Edge Manifest V3 扩展构建、开发热重载与 ZIP 打包 [WXT 文档](https://wxt.dev/guide/installation) |
| React / React DOM | `19.3.1` | 扩展浮窗/侧栏界面与 Web 控制台统一界面框架 |
| Driver.js | `1.12.1` | 网页侧高亮框与气泡渲染层（第三方许可见 `THIRD_PARTY_NOTICES.md`） |
| Fastify | `5.12.8` | 后端 HTTP / SSE 服务，提供 `createApp()` 工厂便于无端口注入单测 [Fastify LTS](https://fastify.dev/docs/latest/Reference/LTS/) |
| mysql2 | `3.26.6` | 连接 MySQL 8.4 执行经验治理、托管账本、Trace 与评测归档事务 |
| `@redis/client` | `6.4.0` | 连接 Redis 7.4 执行 Lua 目录缓存、滑动窗口限流、并发槽位与 Streams 消费 |
| Vite | `8.3.8` | 构建 `apps/console` 静态控制台（子路径 `/console/`） |
| Vitest | `4.1.12` | 跨包单元测试与 MySQL / Redis 专项集成测试 |
| Playwright | `1.62.1` | 在独立隔离 Chromium 中运行扩展端到端回归与 `@harness-eval` 基准评测 |
| ESLint | `9.39.5` | 全仓 TypeScript 静态代码规范检查 |

## 3. 目录与依赖方向

仓库采用**三层单向依赖**：纯契约包 `@webguide/shared` 位于最底层（零网络、零浏览器/Node 副作用），`@webguide/model-client` 依赖 `@webguide/shared`，顶层三个应用只通过公开子路径导入共享包，应用之间互不直接引用源码。

```text
软件工程课程设计/
├─ packages/
│  ├─ shared/                    跨端纯契约与校验器（引导协议、决策校验、经验目录、托管、Trace、Eval、Console）
│  └─ model-client/              系统提示词、多厂商协议适配与联网搜索来源提取
├─ apps/
│  ├─ extension/                 WXT MV3 扩展（浮窗/侧栏 React UI、后台会话协调、内容脚本观察与高亮）
│  ├─ api/                       Fastify 全栈后端：
│  │  └─ src/
│  │     ├─ governance/          MySQL 8 经验治理目录、Redis 7 Lua 缓存/限流、Transactional Outbox 消费者
│  │     ├─ hosted/              邀请制托管 SSE 网关、双层 PKCE GitHub OAuth、熔断路由与防死锁 Token 账本
│  │     ├─ console/             Web 控制台会话、无状态 CSRF、RBAC 与只读聚合模型
│  │     ├─ eval/                Harness Eval 评测报告校验与幂等入库
│  │     ├─ trace/               端云拼接 Agent Trace 存储与跨账号归属校验
│  │     └─ legacy/              匿名到达线索 SQLite 路由/存储与历史 SQLite 导入辅助
│  └─ console/                   React + Vite 管理控制台与公开演示静态 JSON 快照（public/demo/）
├─ website/                      产品官网静态页（部署在站点根路径 `/`）
├─ tests/e2e/                    独立 Chromium 浏览器回归与 `@harness-eval` 评测套件
├─ scripts/                      构建产物核对、目录压测基准、Eval 运行器与公开快照发布脚本
├─ deploy/trials/                Docker Compose 模块编排（MySQL/Redis/Hosted/Console）、Caddy 配置与上线清单
├─ models/                       软件工程分析与设计建模材料
├─ docs/                         架构说明、ADR、规格、实验记录与项目经验
├─ experiments/                  早期原型实验与观察回放样本
├─ research/                     开源调研笔记（repos/ 忽略不入库）
└─ package.json / package-lock.json / tsconfig / eslint / vitest / playwright 配置
```

根目录的测试、类型检查与构建命令都配置了 `pre*` 钩子自动编译共享包；若只改了 `packages/` 想单独检查编译，可运行 `npm run build:packages`。

### 顺着一次任务读源码

以**「在当前仓库找到 Releases」**为例，顺着一条用户任务的端云流转阅读核心代码（完整 5 条端到端业务流图解另见 [系统全景架构](../ARCHITECTURE.md)）：

| 阶段 | 推荐起点文件 | 这段代码负责什么 |
| --- | --- | --- |
| 1. 界面发起与窗口调度 | [App.tsx](../../apps/extension/src/sidepanel/App.tsx) · [background.ts](../../apps/extension/entrypoints/background.ts) · [window-dock.ts](../../apps/extension/src/guide/window-dock.ts) · [controller.ts](../../apps/extension/src/guide/controller.ts) | 浮窗卡片/侧栏提交目标与设置；后台按 `windowId` 校验浮窗身份，持久化检查点并管理暂停、跨标签恢复与任务代次 |
| 2. 观察网页与编号索引 | [guide-page.ts](../../apps/extension/entrypoints/guide-page.ts) · [snapshot.ts](../../apps/extension/src/page/snapshot.ts) · [page-semantics.ts](../../apps/extension/src/page/page-semantics.ts) | 内容脚本遍历主文档与开放式 Shadow DOM，提取语义角色、区域归属与状态，为本轮可见与可补看节点分配临时编号 |
| 3. 会话协调与经验优先 | [session.ts](../../apps/extension/src/guide/session.ts) · [session-recall.ts](../../apps/extension/src/guide/session-recall.ts) · [model-round.ts](../../apps/extension/src/guide/model-round.ts) · [round-evidence.ts](../../apps/extension/src/guide/round-evidence.ts) | 协调器先查本地终点与四层经验召回，未命中再进入双层预算模型回合，处理补看去重、拒收纠错与单次自动重试 |
| 4. 协议校验与模型调用 | [guide-protocol.ts](../../packages/shared/src/guide-protocol.ts) · [decision.ts](../../packages/shared/src/decision.ts) · [guide.ts](../../packages/model-client/src/guide.ts) · [model-client.ts](../../apps/extension/src/guide/model-client.ts) · [hosted-client.ts](../../apps/extension/src/guide/hosted-client.ts) | 后台按用户模式选择自带 Key 直连或托管 SSE 网关，并对模型输出执行语法与当前证据两阶段校验 |
| 5. 现场核验与高亮交付 | [completion.ts](../../apps/extension/src/guide/completion.ts) · [completion-proof.ts](../../apps/extension/src/page/completion-proof.ts) · [renderer.ts](../../apps/extension/src/page/renderer.ts) | 后台规划多条件收尾顺序；内容脚本在真实 DOM 上复查可见性、同名归属与生效状态后，驱动 Driver.js 绘制蓝框 |
| 6. 端云治理、托管与控制台 | [session-experience.ts](../../apps/extension/src/guide/session-experience.ts) · [governance/routes.ts](../../apps/api/src/governance/routes.ts) · [directory-cache.ts](../../apps/api/src/governance/directory-cache.ts) · [hosted/gateway.ts](../../apps/api/src/hosted/gateway.ts) · [Governance.tsx](../../apps/console/src/Governance.tsx) | 扩展拉取/贡献共享经验并上报核验；API 执行 MySQL 事务治理、Redis 热读缓存与托管路由熔断（旧版兼容路径位于 [legacy/experience-routes.ts](../../apps/api/src/legacy/experience-routes.ts) 与 [legacy/experience-evidence-store.ts](../../apps/api/src/legacy/experience-evidence-store.ts)）；控制台展示治理、Trace 与 Eval 视图 |

## 4. 构建与开发入口

以下命令均在**仓库根目录**执行。首次拉取代码后先用 `node --version` 和 `npm --version` 核对第 2 节版本，再运行 `npm ci`；首次执行浏览器端到端测试前，运行 `npx playwright install chromium` 安装配套 Chromium。

| 命令 | 说明 |
| --- | --- |
| `npm run build:packages` | 单独编译 `@webguide/shared` 与 `@webguide/model-client` |
| `npm run dev:extension` | 启动 WXT 扩展开发模式（已禁用自动拉起浏览器，避免污染个人配置，输出位于 `apps/extension/.output/chrome-mv3`） |
| `npm run dev:api` | 构建并启动 Fastify 后端（默认监听 `127.0.0.1:43130`，自动读取 `apps/api/.env`，端口占用直接报错） |
| `npm run dev -w @webguide/console` | 启动 React + Vite 控制台开发服务器 |
| `npm test` | 运行全仓 Vitest 单元测试（默认轻量模式，无需 MySQL / Redis） |
| `npm run typecheck` | 对测试配置、扩展和控制台执行全量 TypeScript 类型检查 |
| `npm run lint` | 运行 ESLint 静态规范检查 |
| `npm run check` | 完整质量门禁：依次执行 `typecheck` → `lint` → `test` → `build:api` → `build:console` → `package:extension` |
| `npm run package:extension` | 打包 Chrome / Edge 共用预览 ZIP，并用 `scripts/check-build.mjs --zip` 核对产物结构 |
| `npm run test:e2e` | 构建扩展与控制台并在独立 Chromium 中执行完整 Playwright 浏览器回归 |
| `npm run eval -- --suite benchmark --output tmp/eval/report.json --repeat 3` | 运行固定 Chromium Harness 基准评测（`--repeat` 可选 `1–30`，默认 `1`） |

**运行 MySQL / Redis 专项集成测试**：在本地启动 MySQL 8.4 与 Redis 7.4 后，设置环境变量 `WG_TEST_MYSQL_URL` 与 `WG_TEST_REDIS_URL`（建议使用独立测试库，例如 Redis `/15`），即可运行以下四套真实中间件集成测试：

```powershell
$env:WG_TEST_MYSQL_URL = "mysql://webguide_test:local_mysql_test_only@127.0.0.1:3306/webguide_test"
$env:WG_TEST_REDIS_URL = "redis://127.0.0.1:6379/15"
npm test -- apps/api/tests/mysql-governance.test.ts apps/api/tests/redis-governance.test.ts apps/api/tests/hosted-gateway.test.ts apps/api/tests/console.test.ts
```

WXT 默认关闭自动启动浏览器（见 [WXT 浏览器启动配置](https://wxt.dev/guide/essentials/config/browser-startup)），防止误入个人 Edge 配置；自动化浏览器回归统一使用 Playwright 配套 Chromium 与临时持久化上下文（见 [Playwright 扩展测试文档](https://playwright.dev/docs/chrome-extensions)）。

**持续集成与持续部署（CI/CD）三条工作流**：
- [Engineering checks](../../.github/workflows/check.yml)：每次发起 PR 或手动触发时先运行轻量 `changes` 路径分流，再按需并行触发 3 个作业——① `check` 跑全量 `npm run check`（纯文档改动时秒级跳过耗时步骤并返回绿灯）；② `api-image` 仅在后端/共享包/Dockerfile/依赖变动时构建镜像并无网冒烟验证；③ `browser` 仅在三端源码/测试/配置变动时在锁定镜像 `mcr.microsoft.com/playwright:v1.62.1` 中跑完 `npm run test:e2e` 与 1 轮固定 `harness-eval` 并归档报告。合并至 `main` 后不再重复执行，避免浪费双倍 CI 时长。
- [Experience governance integration](../../.github/workflows/mysql-governance.yml)：当 PR 修改 `apps/api/**`、`packages/shared/**`、`deploy/trials/**` 或锁文件时自动触发（也支持手动 `workflow_dispatch`），拉起真实的 `mysql:8.4` 与 `redis:7.4-alpine` 服务容器，逐一运行治理、Redis 缓存/限流/Outbox、托管网关和控制台四套集成测试。
- [Production deploy](../../.github/workflows/deploy.yml)：当 PR 合并推送至 `main` 或手动触发时运行。通过 `concurrency` 串行保护，按改动路径精准部署 API/Worker 容器、官网静态页、`/console/` 控制台或 Caddy 网关，自动保留当前版与上一稳定版（N 与 N-1）并清理过期镜像与缓存，最后自动执行线上 HTTPS 全链路体检。

### 生成预览安装包

在仓库根目录运行 `npm run package:extension`。WXT 会读取 `apps/extension/package.json` 中的版本号，生成 `apps/extension/.output/webguide-ai-v<版本>-chrome-edge.zip`，并自动校验压缩包内的 `manifest.json`、入口脚本与样式完整性（详见 [WXT 打包说明](https://wxt.dev/guide/essentials/publishing.html)）。

发布新预览版时的标准步骤：
1. 在目标版本代码上跑通 `npm run check` 与相关浏览器回归；
2. 解压生成的 ZIP，用浏览器「加载解压缩的扩展」选中直接包含 `manifest.json` 的目录实测一次（也可执行 `node scripts/check-build.mjs "解压目录"` 核对目录层级）；
3. 若版本涉及共享经验或托管接口变更，按顺序先更新生产 API 与网关，再把 ZIP 附到对应版本的 GitHub Preview Release，并同步更新根目录 `README.md` 与产品主页下载链接。

## 5. 页面工具与扩展权限

扩展在清单（[wxt.config.ts](../../apps/extension/wxt.config.ts)）中声明 `sidePanel`、`activeTab`、`scripting`、`storage`、`webNavigation` 权限以及 `*://*/*` 普通网页主机权限，并仅将 `dock.html` 列为网页可加载资源：

- **普通网页按需注入，内部页主动禁用**：在 `chrome://`、`edge://` 等浏览器内部页面，后台会自动禁用工具栏按钮并提示「WebGuide AI 仅适用于普通网页」；在普通 HTTP/HTTPS 网页点击开始引导后，后台才按当前主文档的 `documentId` 注入页面观察与高亮脚本（`guide-page.ts`）。
- **跨页与同窗新标签接续**：跨源整页跳转、刷新以及从当前引导页打开并在同一窗口获焦点的新标签页，均会自动携带原目标与进度无缝接续（详见 [授权、整页跳转与恢复](WebGuideAI-导航-Harness-设计.md#53-授权整页跳转与恢复)）。
- **页面侧职责纯净**：内容脚本仅负责读取可访问 DOM 结构、监听变化、核对真实位置与状态，以及调用 Driver.js 绘制或撤销高亮，不直接发起外部模型网络请求，也不接触用户 API Key。

## 6. 扩展直连与模型配置

v0.0.12 同时支持**自带 API Key 直连模式**（默认公开模式）和**邀请制托管模式（Hosted SSE）**，两种模式的网络请求都统一由扩展后台 Service Worker 发出，密钥与会话令牌仅保留在浏览器当前会话（`storage.session`）中，关闭浏览器即清除。

| 对比项 | 自带 Key 直连模式（默认） | 邀请制托管模式（Hosted SSE） |
| --- | --- | --- |
| 适用人群 | 所有公开使用者与课程试用者 | 列入服务端 GitHub 数字账号白名单的受邀用户 |
| 配置方式 | 在「模型服务」任选 17 个预设或「自定义接口」，填入对应 API Key（新安装默认选中 DeepSeek 官方 `deepseek-flash`） | 选择「WebGuide AI 托管」，通过独立弹窗完成 GitHub OAuth 双层 PKCE 登录 |
| 后台请求入口 | [model-client.ts](../../apps/extension/src/guide/model-client.ts) 直接 HTTPS 请求所选模型 API | [hosted-client.ts](../../apps/extension/src/guide/hosted-client.ts) 向 `POST /api/v2/guide/stream` 发起 SSE 流式请求 |
| 预算与超时 | 单次预留最多 4,096 输出 token；单次等待 15 秒，整轮预算 45 秒 | 客户端单次等待 22 秒；服务端执行全局/单人/单服务商日 Token 预留结算、复杂度路由与三态半开熔断 |
| 联网搜索 | 可按需开启（限首条模型请求，取决于所选接口支持） | 托管模式默认关闭联网搜索，可随时切回直连模式 |

预设地址、默认模型与推理档位集中维护在 [model-providers.ts](../../apps/extension/src/guide/model-providers.ts)，接口协议与联网格式识别由共享包 [model-endpoint.ts](../../packages/model-client/src/model-endpoint.ts) 统一提供。若 API 密钥被拒绝或需要修改地址，卡片会暂停任务并在修改设置后保留原目标继续。安装与上手步骤另见 [根目录 README](../../README.md#安装与使用)。

本地运行 Fastify 服务（`npm run dev:api`）默认监听 `127.0.0.1:43130`，`GET /health` 返回 `{"status":"ok"}`，环境变量从 `apps/api/.env` 读取（参考 `deploy/trials/.env.example`）。

### 常见模型 API 的联网搜索

核对于 2026-12-02，从 v0.0.5 预览版起适用。普通引导要求模型返回约定 JSON；扩展按各服务商的接口格式发送请求并提取结构化来源，再交回统一引导循环。

| 服务和接口 | 怎样开启搜索 | 怎样确认搜到了什么 | WebGuide AI 接入状态 |
| --- | --- | --- | --- |
| DeepSeek 官方 Chat Completions | `deepseek-flash` 在 `tools` 里声明 `deepseek_web_search`，由模型判断何时搜索 | 从 `server_tool_calls` 中读取成功调用携带的来源 | 已接入。[官方说明](https://api-docs.deepseek.com/zh-cn/guides/web_tools/#chat-completions-api) |
| OpenAI Responses | 在 `tools` 里声明 `web_search`，模型可按需使用 | 查看 `web_search_call` 和引用，可用 `include` 请求搜索来源 | 预设 `gpt-6-luna`。[官方说明](https://developers.openai.com/api/docs/guides/tools-web-search) |
| OpenAI Chat Completions | 联网请求使用专用模型 `gpt-5-search-api` 和 `web_search_options`，后续引导使用用户设置的模型 | 查看消息中的 `url_citation` 引用 | 自定义接口支持。[官方说明](https://developers.openai.com/api/docs/guides/tools-web-search#chat-completions-api) |
| Anthropic Claude Messages | 在 `tools` 里声明 `web_search_20250305`，每次请求最多使用一次 | 查看 `web_search_tool_result` 和引用。工具失败时，HTTP 200 的响应体也可能含错误 | 预设 `claude-haiku-5-5`。[官方说明](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool) |
| Google Gemini 原生 API | Interactions 用 `google_search` 工具，GenerateContent 也支持 Google 搜索 | Interactions 看 `google_search_call` 和引用，GenerateContent 看 `groundingMetadata` | Interactions 预设 `gemini-4-hydrogen`，自定义接口支持 GenerateContent。[官方说明](https://ai.google.dev/gemini-api/docs/google-search) |
| 阿里云百炼 DashScope | 支持搜索的模型使用 `enable_search`，并开启 `search_options.enable_source` | 从 `output.search_info.search_results` 取来源 | 北京预设 `qwen-plus`。[官方说明](https://help.aliyun.com/zh/model-studio/web-search) |
| 同济 DeepSeek | 普通请求使用兼容的 Chat Completions。启用搜索时尝试 `deepseek_web_search` | 实测此网关会拒绝该搜索工具 | 预设 `DeepSeek-V4.1-Flash`，普通引导已实测。[接口实测](导航Harness-真实站点验证-2026-11-23.md#改用模型服务提供的搜索) |
| 智谱 GLM | 在 `tools` 里声明 `web_search` 并请求返回结果 | 从响应的 `web_search` 读取来源 | 预设 `glm-5.3-flash`。[对话接口](https://docs.bigmodel.cn/api-reference/模型-api/对话补全) · [工具说明](https://docs.bigmodel.cn/cn/guide/tools/web-search) |
| 火山方舟·豆包 | Chat Completions 用 `web_search_options`，账号需开通对应搜索服务 | 读取消息中的 `url_citation` 引用 | 预设 `doubao-seed-2-1-pro-260915`。[官方说明](https://docs.volcengine.com/docs/ark/web-search?lang=zh) |
| Grok（xAI）Responses | 在 `tools` 里声明 `web_search`，模型可按需使用 | 读取响应中的 `url_citation` 引用 | 预设 `grok-4.7`。[工具说明](https://docs.grok.com/developers/tools/web-search) · [返回来源](https://docs.grok.com/developers/tools/citations) |
| OpenRouter | Chat Completions 用 `openrouter:web_search`，请求至多返回 6 条结果 | 读取消息中的 `url_citation` 引用 | 默认模型 `deepseek/deepseek-v4.1-flash`，可在设置中更换模型。[官方说明](https://openrouter.ai/tool/web-search/) |

以下 7 个平台已接入普通引导（使用时保持「联网搜索」关闭，需要联网来源时切换到上表支持搜索的服务）：

| 服务 | 默认模型 | 接口文档 |
| --- | --- | --- |
| 月之暗面 Kimi | `kimi-k3.1-pro` | [Chat Completions](https://platform.kimi.com/docs/api/chat) |
| MiniMax（中国） | `MiniMax-M3.1-Flash` | [OpenAI 兼容接口](https://platform.minimax.cn/docs/api-reference/text-openai-api) |
| 百度千帆·文心 | `ernie-5.5-flash-preview` | [文本生成](https://cloud.baidu.com/doc/qianfan-api/s/wmwbl48n4) |
| 腾讯 TokenHub·混元 | `hy4-flash` | [混元调用指南](https://cloud.tencent.com/document/product/1823/132252) |
| Mistral | `mistral-small-latest` | [Chat Completions](https://docs.mistral.ai/api/endpoint/chat) |
| 硅基流动（中国） | `deepseek-ai/DeepSeek-V4-Flash` | [Chat Completions](https://docs.siliconflow.cn/docs/api/chat-completions-post) |
| Groq | `openai/gpt-oss-20b` | [Chat Completions](https://console.groq.com/docs/api/reference) |

「联网搜索」默认关闭。开启后仅在新任务的首条模型请求中附带搜索参数，等待返回来源后显示「正在核对搜索结果…」。若服务拒绝搜索参数、接口未接入搜索，或未返回可用来源，卡片会给出明确原因和「关闭联网并继续」按钮，同时保留用户原目标。

## 7. 历史参考

<a id="原型模型接入记录"></a><a id="9-开工前检查与小组接入"></a><a id="本机验证记录2026-11-19"></a>

- **原型模型与代理排查**：早期原型曾率先接入同济人工智能平台 `DeepSeek-V4.1-Flash`（`https://agi.tongji.edu.cn/v1/chat/completions`）。若在本机开启代理虚拟网卡导致访问校内接口返回 `403`，排查步骤与直连建议已沉淀至 [项目协作经验](../experience/项目协作.md)。
- **早期预检与固定路线资料**：2026-11-19 首轮 Node 24.22.3 / Playwright 1.62.1 隔离 Chromium 生命周期预检已演进为现行 `npm run check` 与 `npm run test:e2e`；旧版固定教程 Schema、协作适配与首轮切片记录见 [首轮工程实施计划](首轮工程实施计划-2026-11-18.md)、[固定教程运行契约 v0.1](WebGuideAI-运行契约-v0.1.md) 与 [浏览器导航原型](WebGuideAI-浏览器导航原型.md)。
- **团队协作规范**：分支与提交流程沿用 [CONTRIBUTING.md](../../CONTRIBUTING.md)，多阶段架构取舍分别归档于 [ADR-001](ADR-001-会话协调与现场核验.md)、[ADR-002](ADR-002-经验目录与托管边界.md) 与 [ADR-003](ADR-003-控制台与可复现评测.md)。
