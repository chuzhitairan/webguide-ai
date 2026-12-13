# WebGuide AI 工程配置与开发方式 v0.1

初稿于 2026-11-17，开发入口更新于 2026-12-08。本页说明怎样运行当前工程、怎样读代码，并保留早期选型和模型接入记录。[浏览器导航原型](WebGuideAI-浏览器导航原型.md)

## 1. 采用方式及理由

项目使用 **npm workspaces**，扩展和服务端共用根目录的依赖锁文件。扩展直接调用用户配置的模型。经验服务负责保存和分发共享经验、汇总核验结果。本机 Fastify 服务也可用于测试模型接口。

| 选择 | 本项目取舍 |
| --- | --- |
| npm workspaces | 扩展和后端共用一份锁文件与检查入口 |
| 扩展与后端分仓 | 边界独立，但当前一人主导、契约仍在共同演进，同步版本和 CI 的成本较高 |
| Java 后端 | 能对应一类实习方向，但当前需要先完成浏览器引导，已选 TypeScript／Node.js，共享类型和调试更直接；后续接口不依赖 Node 专有传输 |

以上沿用方案 A。npm、目录、开发端口及下列初值是本稿具体建议，不回写为发起人逐项指定的决定。实习可迁移经验落实在 TypeScript、React、HTTP 接口、鉴权边界、自动化测试、Git 协作和 CI 的实际交付中。

## 2. 版本与依赖

| 项目 | 项目基线 | 落地方式 |
| --- | --- | --- |
| Node.js | 24 LTS；首次工程基线 24.22.3 | 项目记录 `.node-version` 和 CI 版本；不直接替换全局 Node |
| npm | 11.19.1 | 根 `package.json` 记录版本，使用 `npm ci` 按同一份锁文件安装 |
| WXT | 0.21.5 | React 模块按依赖声明配套 |
| TypeScript／React | TypeScript 5.9.3、React 19.3.1 | 扩展使用 Bundler 解析，后端采用 NodeNext ESM |
| Fastify | 5.12.8 | 已有健康检查接口，后端提供 app 工厂用于测试 |
| Driver.js | 1.12.1 | 由渲染层负责高亮和气泡，保留第三方许可 |
| 检查 | Vitest、Playwright、ESLint | 精确版本见根目录 `package-lock.json` |

2026-11-19 已通过 NVM 并行安装并运行 Node 24.22.3／npm 11.19.1。本机默认仍为 Node 25.5.0／npm 11.15.0，项目检查调用 Node 24 的可执行文件。首轮已按锁文件完成干净安装和构建。调整运行时补丁时，同步更新本地说明与 CI。

Node 24 是仍受支持、较成熟的 LTS 选择，并非当日最新主版本。依据：[Node 24.22.3 发布记录](https://nodejs.org/en/blog/release/v24.22.3)、[Node 发布计划](https://github.com/nodejs/Release)。WXT 的安装与测试入口见[安装文档](https://wxt.dev/guide/installation)、[单元测试](https://wxt.dev/guide/essentials/unit-testing)；Fastify 按其[支持策略](https://fastify.dev/docs/latest/Reference/LTS/)核对运行时。

## 3. 目录与依赖方向

以下是已有的仓库目录和职责。

```text
软件工程课程设计/
├─ apps/
│  ├─ extension/                 WXT、侧栏、元素检查、页面观察、高亮
│  └─ api/                       Fastify 路由、SQLite 和经验治理命令
├─ packages/
│  ├─ shared/                    引导与经验契约、校验器、内置经验目录
│  └─ model-client/              模型请求、提示词和服务商适配
├─ tests/e2e/                    在独立 Chromium 中执行浏览器回归
├─ deploy/trials/                组内服务器的容器配置和部署步骤
├─ scripts/                      扩展构建产物检查
├─ docs/                         需求、设计和开发记录
├─ research/                     保留资料；repos/ 不加入产品版本控制
├─ experiments/                  经验对照和观察回放
└─ package.json / package-lock.json / 配置文件
```

扩展和服务都通过包的公开入口使用模型客户端和共享契约。模型客户端依赖共享契约，两个包都无需依赖任一应用。根目录的开发和检查命令会先构建共享包。单独检查包时可运行 `npm run build:packages`。

### 顺着一次任务读源码

以「在当前仓库找到 Releases」为例，先在卡片输入任务，再顺着下面的入口读一遍。

| 顺序 | 从哪里读 | 这段处理什么 |
| --- | --- | --- |
| 1. 开始任务 | [App.tsx](../../apps/extension/src/sidepanel/App.tsx) · [controller.ts](../../apps/extension/src/guide/controller.ts) | 卡片收集目标和模型设置，后台保存这一窗口的引导状态。 |
| 2. 观察网页 | [guide-page.ts](../../apps/extension/entrypoints/guide-page.ts) · [snapshot.ts](../../apps/extension/src/page/snapshot.ts) · [page-semantics.ts](../../apps/extension/src/page/page-semantics.ts) | 页面脚本读取控件和所属区域，为本轮可引用的候选分配编号。 |
| 3. 决定下一步 | [session.ts](../../apps/extension/src/guide/session.ts) · [session-recall.ts](../../apps/extension/src/guide/session-recall.ts) · [model-round.ts](../../apps/extension/src/guide/model-round.ts) | 会话负责推进和取消。经验召回先核对当前页或跨页路线，缺线索时再由模型回合处理补看与纠错。 |
| 4. 显示和核对 | [completion.ts](../../apps/extension/src/guide/completion.ts) · [completion-proof.ts](../../apps/extension/src/page/completion-proof.ts) · [renderer.ts](../../apps/extension/src/page/renderer.ts) | 会话检查缺哪些证明，以及是否还要请用户确认。网页复查真实位置、到达或设置状态后再显示结果。 |
| 5. 保存与复用 | [session-experience.ts](../../apps/extension/src/guide/session-experience.ts) · [experience-routes.ts](../../apps/api/src/experience-routes.ts) · [experience-evidence-store.ts](../../apps/api/src/experience-evidence-store.ts) | 扩展的经验模块读取、贡献条目和提交核验结果。服务器按站点分发目录，对同一轮引导的核验结果去重。 |

要改卡片和小窗口在哪里显示，从 [window-dock.ts](../../apps/extension/src/guide/window-dock.ts) 开始。要改暂停、恢复或当前任务的开页设置，从 [controller.ts](../../apps/extension/src/guide/controller.ts) 开始。浏览器发出的点击、标签切换和窗口关闭事件从 [background.ts](../../apps/extension/entrypoints/background.ts) 接入。

2026-11-18 更新：课程 Git 仓库已经建立，文档基线通过组长直接验收的 PR #3 交付；工程实施沿用现有仓库，从合入 main 的基线创建独立 codex/ 分支，不重复初始化。可提交范围为 apps、packages、scripts、tests、docs、必要根配置与研究摘要。research/repos、课程原件、tmp、浏览器配置、构建输出、依赖、日志与 .env 排除；已有课程文件保持原位。提交前核对实际暂存清单，不运行无差别 git add .。

固定路线的 Schema 和样例保存在 `docs/design/contracts/`，可结合旧版代码查阅。[协作契约](GitHub协作适配契约-v0.1.md) · [当前开发顺序](../requirements/版本交付范围-2026-11-17.md#当前开发顺序)

## 4. 构建与开发入口

下列命令都从仓库根目录运行。首次开发先用 `node --version` 和 `npm --version` 核对上一节，再运行 `npm ci`。首次运行浏览器回归前，用 `npx playwright install chromium` 安装配套浏览器。

| 命令 | 含义 |
| --- | --- |
| npm run dev:extension | WXT 开发模式，默认不自动打开浏览器 |
| npm run dev:api | 仅监听 127.0.0.1:43130；端口占用明确报错 |
| npm run check | 依次运行类型检查、静态检查、单元测试、生产构建和产物核对 |
| npm run package:extension | 构建扩展、生成 Chrome 和 Edge 共用的 ZIP 并检查产物 |
| npm run test:e2e | 构建并加载扩展，在独立 Chromium 中回归页面观察、指路、完成、经验和恢复 |

WXT 设置关闭自动启动浏览器，避免进入个人 Edge 配置；需要调试时显式选择独立配置。正式 Edge 加载仍是发布前的兼容检查，不把它分解成连续要求用户操作的小实验。[WXT 浏览器启动配置](https://wxt.dev/guide/essentials/config/browser-startup)提供关闭自动启动的入口；[Playwright 扩展文档](https://playwright.dev/docs/chrome-extensions)说明使用其配套 Chromium 与持久化上下文，不能依赖个人 Edge 的命令行加载。

CI 使用 `.node-version` 指定的 Node 版本，执行 `npm ci` 和 `npm run check`。浏览器作业使用锁定版本的 Playwright 容器，执行 `npm run test:e2e`。Windows 含中文与空格的路径由本机检查覆盖。

构建输出为 `apps/extension/.output/chrome-mv3`。浏览器测试通过普通扩展标签页打开同一个侧栏页面。

### 生成预览安装包

在仓库根目录运行 `npm run package:extension`。命令用 WXT 生成 `apps/extension/.output/webguide-ai-v<版本>-chrome-edge.zip`，版本来自扩展的 `package.json`，写入 `manifest.json` 和压缩包文件名。[WXT 打包说明](https://wxt.dev/guide/essentials/publishing.html)

准备新预览版时，用对应版本的代码运行 `npm run check` 和相关浏览器回归。解压生成的 ZIP，选中直接包含 `manifest.json` 的文件夹加载，也可运行 `node scripts/check-build.mjs "解压目录"` 检查扩展入口、脚本和样式。验证后，把 ZIP 附到同版本的 GitHub Preview Release，再更新根 README 和产品主页的下载链接。课程文档的 Release 另有版本号，扩展链接指向带 ZIP 的具体版本。

## 5. 页面工具与扩展权限

当前开发版默认可访问 HTTP 和 HTTPS 网页。在目标网页打开侧栏并开始引导后，扩展才按需注入页面观察和高亮脚本。跨域跳转和源自引导页的新标签可以继续原任务。[授权与接续](WebGuideAI-导航-Harness-设计.md#53-授权整页跳转与恢复)

页面组件读取控件、监听页面变化，并用 Driver.js 显示或清除高亮。模型根据一份精简的页面地图给出指引，也可以先要求查看某个区域。

## 6. 扩展直连与模型配置

开发版在「模型服务」选择预设后只需填写对应的 API 密钥。新安装默认选 DeepSeek 官方，之前保存的模型设置会沿用。「模型设置」里可以更换模型名称，切到「自定义接口」也可以填写 API 地址。扩展后台用 HTTPS 直连该服务。地址和模型保存在本地，密钥只保留在当前浏览器会话内，切换服务时需要填写新服务的密钥。[安装与使用](../../README.md#安装与使用)

服务的默认地址、模型和推理档位从 [model-providers.ts](../../apps/extension/src/guide/model-providers.ts) 读取。请求层和设置页共用 [model-endpoint.ts](../../packages/model-client/src/model-endpoint.ts) 里的接口识别规则。密钥被服务拒绝时，可以修改设置后继续原任务。地址或模型名称仍需修正时，任务继续保持暂停。

2026-11-25 用隔离 Chromium 和真实同济模型验证。测试浏览器预先授予相应模型域名的访问权限，加载生产构建后，从合成练习页的目标出发，直连模型并高亮正确入口。侧栏报告已完成，浏览器仅向同济模型地址发出引导请求。

原本的 Fastify 本机服务可用 `npm run dev:api` 启动，用于接口实验。默认 `127.0.0.1:43130`，`GET /health` 返回 `{"status":"ok"}`，配置从 `apps/api/.env` 读取。

### 常见模型 API 的联网搜索

核对于 2026-12-02。普通引导要求模型返回约定好的 JSON。扩展按各接口的格式发送请求，再把回复转成交给引导层的同一种结果。下表从 v0.0.5 预览版起适用。

| 服务和接口 | 怎样开启搜索 | 怎样确认搜到了什么 | WebGuide AI 接入状态 |
| --- | --- | --- | --- |
| DeepSeek 官方 Chat Completions | `deepseek-flash` 在 `tools` 里声明 `deepseek_web_search`，由模型判断何时搜索 | 从 `server_tool_calls` 中读取成功调用携带的来源 | 已接入。[官方说明](https://api-docs.deepseek.com/zh-cn/guides/web_tools/#chat-completions-api) |
| OpenAI Responses | 在 `tools` 里声明 `web_search`，模型可按需使用 | 查看 `web_search_call` 和引用，可用 `include` 请求搜索来源 | 预设 `gpt-6-luna`。 [官方说明](https://developers.openai.com/api/docs/guides/tools-web-search) |
| OpenAI Chat Completions | 联网请求使用专用模型 `gpt-5-search-api` 和 `web_search_options`，后续引导使用用户设置的模型 | 查看消息中的 `url_citation` 引用 | 自定义接口支持。 [官方说明](https://developers.openai.com/api/docs/guides/tools-web-search#chat-completions-api) |
| Anthropic Claude Messages | 在 `tools` 里声明 `web_search_20250305`，每次请求最多使用一次 | 查看 `web_search_tool_result` 和引用。工具失败时，HTTP 200 的响应体也可能含错误 | 预设 `claude-haiku-5-5`。 [官方说明](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool) |
| Google Gemini 原生 API | Interactions 用 `google_search` 工具，GenerateContent 也支持 Google 搜索 | Interactions 看 `google_search_call` 和引用，GenerateContent 看 `groundingMetadata` | Interactions 预设 `gemini-4-hydrogen`，自定义接口支持 GenerateContent。 [官方说明](https://ai.google.dev/gemini-api/docs/google-search) |
| 阿里云百炼 DashScope | 支持搜索的模型使用 `enable_search`，并开启 `search_options.enable_source` | 从 `output.search_info.search_results` 取来源 | 北京预设 `qwen-plus`。 [官方说明](https://help.aliyun.com/zh/model-studio/web-search) |
| 同济 DeepSeek | 普通请求使用兼容的 Chat Completions。启用搜索时尝试 `deepseek_web_search` | 实测此网关会拒绝该搜索工具 | 预设 `DeepSeek-V4.1-Flash`，普通引导已实测。 [接口实测](导航Harness-真实站点验证-2026-11-23.md#改用模型服务提供的搜索) |
| 智谱 GLM | 在 `tools` 里声明 `web_search` 并请求返回结果 | 从响应的 `web_search` 读取来源 | 预设 `glm-5.3-flash`。[对话接口](https://docs.bigmodel.cn/api-reference/模型-api/对话补全) · [工具说明](https://docs.bigmodel.cn/cn/guide/tools/web-search) |
| 火山方舟·豆包 | Chat Completions 用 `web_search_options`，账号需开通对应搜索服务 | 读取消息中的 `url_citation` 引用 | 预设 `doubao-seed-2-1-pro-260915`。[官方说明](https://docs.volcengine.com/docs/ark/web-search?lang=zh) |
| Grok（xAI）Responses | 在 `tools` 里声明 `web_search`，模型可按需使用 | 读取响应中的 `url_citation` 引用 | 预设 `grok-4.7`。[工具说明](https://docs.grok.com/developers/tools/web-search) · [返回来源](https://docs.grok.com/developers/tools/citations) |
| OpenRouter | Chat Completions 用 `openrouter:web_search`，请求至多返回 6 条结果 | 读取消息中的 `url_citation` 引用 | 默认模型为 `deepseek/deepseek-v4.1-flash`，可以在「模型设置」中改用其他 OpenRouter 模型。[官方说明](https://openrouter.ai/tool/web-search/) |

以下服务也已经接入普通引导。使用这些预设时保持「联网搜索」关闭，必要时可换到支持返回搜索来源的服务。

| 服务 | 默认模型 | 接口 |
| --- | --- | --- |
| 月之暗面 Kimi | `kimi-k3.1-pro` | [Chat Completions](https://platform.kimi.com/docs/api/chat) |
| MiniMax（中国） | `MiniMax-M3.1-Flash` | [OpenAI 兼容接口](https://platform.minimax.cn/docs/api-reference/text-openai-api) |
| 百度千帆·文心 | `ernie-5.5-flash-preview` | [文本生成](https://cloud.baidu.com/doc/qianfan-api/s/wmwbl48n4) |
| 腾讯 TokenHub·混元 | `hy4-flash` | [混元调用指南](https://cloud.tencent.com/document/product/1823/132252) |
| Mistral | `mistral-small-latest` | [Chat Completions](https://docs.mistral.ai/api/endpoint/chat) |
| 硅基流动（中国） | `deepseek-ai/DeepSeek-V4-Flash` | [Chat Completions](https://docs.siliconflow.cn/docs/api/chat-completions-post) |
| Groq | `openai/gpt-oss-20b` | [Chat Completions](https://console.groq.com/docs/api-reference) |

兼容网关的普通调用和搜索能力分别验证。新增接入用模拟响应覆盖请求格式、鉴权和来源提取。同济与 DeepSeek 官方另有真实接口记录。[接口实测](导航Harness-真实站点验证-2026-11-23.md#改用模型服务提供的搜索)

「联网搜索」默认关闭。开启后，设置页会按当前 API 地址说明扩展是否已接入该接口的搜索格式。接入的接口会在新任务的首条模型请求中带上搜索参数，能否联网还取决于服务和账号权限。等待回复时沿用普通引导提示，收到来源后才显示「正在核对搜索结果…」。服务拒绝、搜索报错、接口尚未接入，或用户明确要求联网但服务未返回可用来源时，卡片会显示原因和「关闭联网并继续」。原目标保留。

### 原型模型接入记录

原型先用同济大学人工智能服务平台的 `DeepSeek-V4.1-Flash`，通过 `https://agi.tongji.edu.cn/v1/chat/completions` 调用。2026-11-20 用模拟仓库首页和 Issues 列表验证了真实模型能选中 `Issues` 入口和指定编号，并返回可解析 JSON。试用参数保存在本机的 `apps/api/.env`，该文件由 Git 忽略。[模型详情](https://agi.tongji.edu.cn/models/hub/125)

本机关闭代理虚拟网卡后，直连短请求返回 HTTP 200。开启虚拟网卡且已设同济域名直连规则时，正常解析和用 `curl --resolve` 分别指定两个已解析的地址，模型调用都返回 `403` 和「当前网络环境不支持」。Windows 路由只能看到连接进入虚拟网卡。排查这个 403 时，先在代理客户端的连接日志里确认是否匹配了直连规则。若其他校内服务出现域名解析错误，再比较虚拟网卡开关前后的 DNS 结果。当前可用的办法是调用同济模型时关闭虚拟网卡。

## 7. 旧教程运行限制记录

以下参数用于原固定教程，保留作设计参考。

| 参数 | 设计初值 | 处理方式 |
| --- | --- | --- |
| 同时活动引导 | 1 个 owner | 打开另一界面先展示占用说明；显式暂停后再转移 |
| 同会话保留任务 | 最多 5 个，含活动任务 | 满额要求明确清理旧任务；不静默丢弃 |
| 每任务观察记录 | 最多 100 条；快照总量软上限 1 MiB | 当前证据不被挤出；只可裁剪已失效历史，并提示裁剪；仍超限则停止新检查并提示清理 |
| 单条协议消息 | 64 KiB | 超限拒绝，不截断后假装完整 |
| 观察有效期 | 5 分钟 | 重查相关范围，最新失败撤下旧成功，见运行契约 |
| 页面活动租期／续期 | 6,000 ms／2,000 ms | 仅活动且界面连接有效时续期；失联或文档隐藏先清除；不依赖后台常驻 |
| 本地采集请求超时 | 3,000 ms | 撤销本次资格，标为待确认，不重用旧成功 |
| 问答超时／最长问题 | 30,000 ms／2,000 字符 | 固定引导继续可用，显式重试 |

租期是可调度条件下的失联兜底，冻结页面恢复执行时先核对到期再展示，不能承诺冻结期间精确撤销。恢复／继续必须取得当前上下文的新租期。参数在纯逻辑假时钟测试中固定，真实性能与调度行为在正式实现测量后校准；它们不是本轮已验证的产品指标。

会话快照保持单写者、逐任务单记录；容量按 UTF-8 序列化估算并处理实际存储拒绝，不假定软上限等于浏览器配额。清空任务先发停止并记录 ACK 情况，再删除对应本地会话；不扩大为删除后端记录。

## 8. 首轮切片与团队任务

原协作练习、固定路线和文件核对集中保留在本地 `codex/github-raw-source` 分支。[11 月 18 日实施记录](首轮工程实施计划-2026-11-18.md)

下一轮用两条 GitHub 短路线验证 AI 能否根据当前页面选择要高亮的控件，并跟上用户操作。完整 SC02 协作、提交和 PR 核对、反馈及作者工具按各自场景安排。[当前开发顺序](../requirements/版本交付范围-2026-11-17.md#当前开发顺序)

## 9. 开工前检查与小组接入

### 本机验证记录（2026-11-19）

| 项目 | 结果与覆盖范围 |
| --- | --- |
| 项目运行时 | NVM 已并行安装 Node 24.22.3／npm 11.19.1，在含中文路径的工作区用该 Node 跑既有两个实验的 26 项 Node 检查，全部通过。 |
| 依赖解析 | 预检用 `--package-lock-only --ignore-scripts --engine-strict --strict-peer-deps` 检查版本组合。首轮已通过 `npm ci` 和 `npm run check`，精确版本以根目录 `package-lock.json` 为准。 |
| 浏览器自动化 | 使用宿主 Playwright 1.62.1 与新取得的配套 Chromium 151.0.7922.34（修订 1234），在独立临时配置加载本地 MV3 生命周期实验。实际验证了后台与页面连接、高亮出现、主动暂停撤销、恢复，以及关闭扩展测试页后断连暂停并撤销高亮。 |
| 适用范围 | 预检使用实验的 `panel.html` 与本机模拟页。首轮工程已用 `npm run test:e2e` 加载 WXT 构建并跑通练习。Edge 原生侧栏和真实 GitHub 采集待验证。 |
| 开源复用 | 9 个本地上游副本的 HEAD 均与[来源清单](../../research/sources.json)一致。Driver.js 为渲染依赖候选，具体许可与可移植代码见[源码阅读索引](../../research/notes/源码阅读索引.md)。 |

原版可从 `codex/github-raw-source` 运行首轮协作检查。要单独验证页面生命周期，可按[实验说明](https://github.com/chuzhitairan/webguide-ai/blob/52a1b0ebd678d3b9ff5da7e50d92ad8f0df02bf4/experiments/extension-lifecycle-spike/README.md)运行。

### 开工后的接入顺序

1. Windows 成员可用 NVM 选择项目 Node 版本，确认 `node --version` 和 `npm --version` 后从根目录运行 `npm ci`。本地与 CI 使用同一版本和检查命令，升级通过独立 PR 验证。
2. 仅需要浏览器测试的成员配置项目 Playwright 配套 Chromium。版本以项目锁文件为准，隔离测试配置按每次运行创建；在 Windows 检查带空格和中文的路径。原生 Edge 兼容检查保留本机路径。
3. 共享契约和会话协调由组长统筹。边界确定后，可按实际投入分出模拟页与反例、页面高亮与侧栏、Fastify 健康接口、测试复现与验收记录。每个工作包用 Issue 写清依赖接口、产物与完成条件，沿用[仓库协作约定](../../CONTRIBUTING.md)，当前保留为可选分工。
4. 试用人员直接加载构建好的扩展并自行配置模型。开发使用本机浏览器和独立测试配置。后端需要数据库等配套服务或统一部署时，可以用 Docker Compose 固定服务与版本。
