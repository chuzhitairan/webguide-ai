# WebGuide AI 导航 Harness 设计

> 更新于 2026-12-14 · 对应现行 `v0.0.12` 运行层实现。
> 本文解释 WebGuide AI 的核心导航引擎（Harness）：浏览器怎样把杂乱网页压缩成结构化证据、大模型怎样分步提出补看与决策、扩展又怎样用现场 DOM 真值守住“零误报收尾”底线。

## 1. 用户会怎样使用它

打开一个陌生网站时，用户往往知道自己想完成什么（例如在 Figma 里「带我找到首页图层的导出设置」），却不知道按钮藏在哪个面板。使用 WebGuide AI 时，体验是一条由**人操作、AI 指路、浏览器把关**的实时闭环：

1. 用户在网页浮窗卡片或侧栏输入自然语言目标；
2. 扩展观察当前网页，先查零模型本地终点与经验目录，缺线索时再请大模型给出下一步，并在网页上画出蓝框高亮与一句简短提示（有可执行指引时，卡片自动收起成悬浮球以免挡住界面）；
3. 如果目标控件已定位但在视口外，扩展自动只滚动裁住它的那个面板并复查位置后高亮；
4. **所有点击、输入、提交和下载都由用户亲自完成**；用户操作后页面发生变化，扩展自动重读并核对状态，直到目标全部达成后自动收起提示并宣告完成。

在这里，**Harness 就是夹在“网页”与“大模型”之间的确定性运行层**：模型只负责理解意图和做结构化推理，扩展负责页面观察、按需补看、权限隔离、高亮绘制和真值核验——模型给出的只是一份“建议”，必须通过当前真实 DOM 的复查才会被画到屏幕上。

| 设计原则 | 现行实现边界 |
| --- | --- |
| 自然语言驱动、用户亲自操作 | 适用于桌面 Chrome / Edge 普通 HTTP/HTTPS 网页（浏览器内部页自动禁用入口）；模型可提议高亮、补看、追问、在获授权时直接开页，但不代点击或填表 |
| 一套通用机制跨站点工作 | 不在产品逻辑里写死站点特例；不同网站的交互差异抽象为通用观察与核验能力，具体站点只进入测试样本与可复验经验目录 |
| 经验优先、现场兜底 | 已核验的本机与共享经验可在模型请求前直接完成高亮或零模型收尾，但每一步仍须通过当前页面的实时 DOM 核对 |

## 2. 方案比较

| 候选方案 | 优势 | 本项目的工程取舍 |
| --- | --- | --- |
| 一次性发送整页超大 DOM 摘要，让模型一步到位 | 实现链路最短 | 复杂网页（如 Figma、GitHub）节点动辄数千，全量塞入既浪费 Token 又容易淹没目标；截断后模型缺局部上下文只能瞎猜 |
| **精简页面地图 + 按需只读补看（采用）** | **首读轻量（≤ 40 节点），缺线索时再定向查区域/搜关键词/检属性，每一步证据都可追踪、可回放** | 需要设计观察编号协议与补看循环，但能精准分清“漏读证据”还是“模型误判” |
| 每次直接传整页截图做纯视觉定位 | 能看见无语义图标与纯 Canvas 画面 | 图像传输慢且成本高、坐标易随滚动过期，难以稳定绑定真实可点击控件；暂保留为后续局部视觉辅助实验（见 4.3 节） |

这套设计综合了业界多项成熟思路，并按浏览器扩展边界做了改造：借鉴 [Stagehand Observe](https://docs.stagehand.dev/v3/basics/observe) 与 [BrowserGym](https://github.com/ServiceNow/BrowserGym/blob/main/browsergym/core/src/browsergym/core/observation.py) 把页面定位抽象成带临时编号的观察接口；借鉴 [Playwright 可操作性检查](https://playwright.dev/docs/actionability) 把“可见、稳定、能接到点击”分开核验；借鉴 [Browser Use](https://github.com/browser-use/browser-use/blob/main/browser_use/agent/service.py) 为模型循环设置硬性预算上限；高亮绘制则交由 Driver.js 独立承担。

## 3. 组件与数据走向

在 `v0.0.12` 中，导航 Harness 已经从早期的“单扩展直连”演进为“扩展端核心闭环 + 可选端云协同（共享经验、托管 SSE 网关、诊断 Trace 与控制台）”的完整架构：

```mermaid
flowchart LR
    U["用户"] -->|"输入目标 / 回答追问 / 亲自操作网页"| UI["浮窗卡片 / 悬浮球 / 原生侧栏"]
    UI <-->|"经 window-dock 鉴权消息"| SW["后台会话协调器（controller.ts + session.ts）"]
    SW <-->|"按 documentId 绑定长连接 Port"| Page["内容脚本（guide-page.ts：观察 / 补看 / 核验 / Driver.js）"]
    Page -->|"蓝框高亮与气泡"| U
    U -->|"真实点击与输入"| Web["当前网页 DOM"]
    Web -->|"结构与状态变化"| Page

    SW <-->|"4 层经验召回与核验上报"| Exp["本机存储 + 共享经验目录（/api/v2/experience/*）"]
    SW <-->|"默认：自带 Key 直连（model-client.ts）"| Direct["17 家模型服务商 / 自定义接口"]
    SW <-->|"可选邀请制：SSE 流（hosted-client.ts）"| Hosted["托管 BFF 网关（/api/v2/guide/stream）"]
    Hosted <-->|"复杂度路由 + 熔断 + Token 账本"| Direct
    SW -.->|"用户开启诊断后可选上报脱敏 Span"| Trace["Trace 与 Web 控制台（/console/）"]
```

| 组件 | 所在位置与职责 |
| --- | --- |
| 交互界面 | 默认以网页内浮窗卡片打开（受限页面可退到独立小窗口，也可使用浏览器原生侧栏）；进入执行态后收起为悬浮球，保持当前窗口单一任务状态同步。 |
| 后台会话协调器 | 运行在 MV3 Service Worker（`controller.ts` / `session.ts` / `browser-link.ts`），按浏览器窗口管理任务生命周期、预算、取消信号、经验召回与跨页恢复。 |
| 网页内容脚本 | 按 `documentId` 动态注入（`guide-page.ts` / `snapshot.ts` / `completion-proof.ts` / `renderer.ts`），负责 DOM 语义采集、局部补看、真值复查和高亮避让绘制。 |
| 模型接入层 | 全部位于扩展后台：`model-client.ts` 负责自带 Key 直连（调用 `@webguide/model-client`），`hosted-client.ts` 负责白名单托管 SSE 流；两路输出都经过 `@webguide/shared/decision` 统一核验。 |
| 端云协同层 | 共享经验目录（MySQL 8 + Redis 7）为重复场景提供零模型或少模型加速；可选诊断 Trace 与 Web 控制台用于排查卡点和评测回归。 |

## 4. 让模型看到什么

### 4.1 先发一份精简页面地图

为了既不撑爆上下文窗口、又不错过关键结构，[snapshot.ts](../../apps/extension/src/page/snapshot.ts) 每次首读最多遍历 `6,000` 个 DOM 节点，按优先级输出最多 **`40` 个核心节点**（区域容器、对话框/菜单、选中对象、视口内可操作控件、可见正文段落），超过上限时显式标记 `truncated: true`，告诉模型“还有未展开区域可供补看”。

每次发给模型的 `GuideRequest`（定义见 [guide-protocol.ts](../../packages/shared/src/guide-protocol.ts)）只包含四组脱敏后的结构化信息：
1. **用户目标与终点条件**：保留用户原始目标句 `goal`、用户回答 `userAnswer`，以及按原句连续切分出来的终点条件表 `requirements`（避免模型私自把「找到按钮」改写成「帮我执行」）。
2. **当前页面地图（`page`）**：仅带站点域名 `site`（不含完整 URL 查询参数和片段）、页面标题 `title` 与带临时整数编号 `id` 的节点列表 `nodes`；每个节点记录角色 `role`、脱敏标签 `label`、所属区域 `region`、所属条目 `object`，以及 `viewport` / `available` / `expanded` / `selected` / `checked` / `editable` / `canScrollUp` / `canScrollDown` 等实时属性。
3. **本轮局部补看记录（`reads`）**：当前观察代次内通过 `region` / `search` / `inspect` 追加读回来的局部节点，单轮最多保留 `guideReadLimit = 9` 条，重读页面后重新从 1 编号。
4. **近期进展与防误导线索**：当前高亮指引 `previous`、跨页保留的最近点击线索 `recentClick`（仅含站点、角色与脱敏短标签，网址与邮箱替换为占位符），以及上一轮校验失败时的纠错提示 `feedback`（上限 500 字符）。

首读覆盖主文档与可遍历的开放式 Shadow DOM；独立跨域 iframe、纯 Canvas 画布与关闭的 Shadow DOM 则通过可读范围与用户提示处理。对于虚拟滚动长列表，扩展通过 `canScrollUp` / `canScrollDown` 如实表明仍有未渲染条目，并在用户滚动后重读并校验五元组身份，防止复用的 DOM 节点冒名顶替。[虚拟列表原理](https://web.dev/articles/virtualize-long-lists-react-window)

### 4.2 缺信息时，模型能请求三种只读补看

模型发现首读地图里缺细节时，可在一次回复中批量提出 **1 到 3 项**互不依赖的只读补看（单次补看最多返回 `20` 个节点），扩展在保持当前页面滚动位置不变的前提下合并执行并一次性返回：

| 补看类型（`ReadQuery`） | 参数与用途 | 典型场景 |
| --- | --- | --- |
| `region`（查看区域） | `{ type: 'region', id, includeOffscreen? }`，读取指定区域的更多控件与状态 | 查看右侧属性面板下部，确认视口外是否有「Export」按钮 |
| `search`（查找控件） | `{ type: 'search', query, region? }`，按短关键词检索可用控件、表格/列表行及其内嵌链接，或命中的标题与紧邻选项 | 在图层栏搜「首页」，或在仓库列表按 `#1` 编号定位指定 PR |
| `inspect`（检查控件） | `{ type: 'inspect', id, property?: 'fontSize' \| 'scope' \| 'content' }`，深入检查单个节点的邻近线索、字号、同名归属或主标题后的正文段落 | 检查「字号设置」读出「小/标准/大」，或对比多个同名「导出」按钮各自属于哪个区域 |

### 4.3 何时试带编号的局部截图（预留视觉实验）

只有在至少完成一次有针对性的结构补看后，仍无法区分无名图标或纯视觉排布，且所选模型支持图像输入时，才考虑借鉴 [Set-of-Mark](https://arxiv.org/abs/2310.11441) 在本地裁剪图上叠加已有编号进行实验；截图前后必须核对绑定标签页仍在前景、文档与视口未变化，选定编号后仍由扩展在 DOM 上二次复核（当前生产主线以结构化观察为主，局部截图暂缓常态启用）。

## 5. 一次引导循环

### 核心循环状态流

```mermaid
flowchart TD
    Trigger["用户提交 / 操作网页 / 换页 / DOM 变化"] --> Gen["递增代次并防抖合并（200ms，最长 650ms）"]
    Gen --> Snap["内容脚本采集页面快照（snapshot）"]
    Snap --> Local{"本地终点或 4 层经验命中?"}
    Local -->|"命中且 DOM 核验通过"| FastOut["0-LLM 直接高亮或直接完成"]
    Local -->|"未命中 / 需推理"| Judge["model-round.ts 预算内调用模型（直连或托管 SSE）"]
    Judge --> Validate["两阶段校验：guide-protocol.ts 语法 + decision.ts 语义"]
    Validate -->|"被拒（未达上限）"| Retry["单次自动重试 + 纠错提示/本地补看"]
    Retry --> Judge
    Validate -->|"kind = observe"| Read["执行 1–3 项只读补看，追加到 reads"]
    Read --> Judge
    Validate -->|"kind = openPage"| Open["核验授权目标地址并在当前标签打开"]
    Validate -->|"kind = highlight / message"| Draw["页面复查身份与同名归属，必要时滚入视口后高亮"]
    Validate -->|"kind = point 或 proofs 齐备"| Proof["completion-proof.ts 现场复验 DOM 真值"]
    Proof -->|"核验通过"| Done["收尾完成（或请用户确认外部结果）并沉淀经验"]
    Proof -->|"核验失败"| Reread["重读快照 + scope/content 自动补看，继续本轮"]
    Reread --> Judge
    Validate -->|"kind = ask / wait / blocked"| Pause["暂停等待用户回复或介入"]
```

### 5.1 模型回复协议与 JSON 样例

每次模型只能输出一种决策（`kind`），所有结构与校验规则统一定义在 [packages/shared/src/guide-protocol.ts](../../packages/shared/src/guide-protocol.ts) 和 [packages/shared/src/decision.ts](../../packages/shared/src/decision.ts)：

| 决策 `kind` | 模型提供的核心字段 | 扩展校验与执行动作 |
| --- | --- | --- |
| `observe` | `queries`（1–3 项只读补看） | 去重并在 `guideReadLimit = 9` 预算内执行，合并结果后继续请模型判断 |
| `highlight` | `targetId`、`instruction`，可选 `scopeId` / `routeId` | 校验编号存在且非过期；页面复查可见性、同名归属并在用户推进时自动滚入视口后高亮 |
| `point` | `targetId`、可选 `scopeId` / `index` | 专门用于「找到入口」类条件的一步定位并宣告完成；若目标只是待展开开关或缺失显式大写词，安全降级为普通 `highlight` |
| `openPage` | `destinationId`（搜索/经验/用户 URL）或 `targetId`（页内链接）、`index` | 仅限用户驱动回合且条件为 `arrival`/`page` 时生效；开页前核对链接未被篡改，跳后在新文档继续核对 |
| `message` | `instruction`，可选 `scrollRegion` | 仅在目标尚无法精确定位时给出方向提示（如建议滚动某个区域），同时监听该区滚动出新项 |
| `keep` | 无必填提示词（可附新 `proofs`） | 复核已显示高亮时确认原指引仍然有效；若附带部分通过的证明，会话会追问一次补齐剩余项 |
| `wait` / `ask` / `blocked` | `instruction` | 分别表示等待界面展开、向用户提一个影响下一步的问题、或解释当前缺失前置条件并暂停 |
| `proofs` + `requirements` | 附着在决策上的终点条件表与证据检查清单 `checks` | `requirements` 通过每段开头 `start` 从目标原句无损切分；全部网页条件经 `completion-proof.ts` 现场复验通过后触发收尾 |

下面是一份**精简后的真实协议交互样例**（以「在 Figma 找到首页图层的导出设置」为例，字段完全对应 `GuideRequest` 与 `ModelDecision`）：

```json
// 1. 扩展发给模型的精简 GuideRequest（首读仅看到图层行，属性栏底部被截断）
{
  "goal": "带我找到首页图层的导出设置",
  "page": {
    "title": "Design Practice - Figma",
    "site": "www.figma.com",
    "truncated": true,
    "nodes": [
      { "id": 1, "role": "region", "label": "Layers", "viewport": true, "available": true },
      { "id": 2, "role": "treeitem", "label": "首页", "region": 1, "viewport": true, "available": true, "selected": true },
      { "id": 3, "role": "region", "label": "Design", "viewport": true, "available": true, "canScrollDown": true }
    ]
  },
  "reads": [],
  "finishOnly": false,
  "requirements": []
}
```

```json
// 2a. 模型首轮决定：区域 3 可向下滚，先发起局部补看（observe）
{
  "kind": "observe",
  "queries": [
    { "type": "region", "id": 3, "includeOffscreen": true },
    { "type": "search", "query": "Export", "region": 3 }
  ],
  "requirements": [
    { "start": null, "result": "指出首页图层的导出设置入口", "source": "point" }
  ]
}
```

```json
// 2b. 若需先引导中间步骤（如未选中「首页」图层），返回普通高亮（highlight）
{
  "kind": "highlight",
  "targetId": 2,
  "scopeId": 1,
  "instruction": "先点击左侧图层栏里的「首页」图层。"
}
```

```json
// 2c. 补看找到区域 3 下的「Export」面板（id: 18）和按钮（id: 21）后，直接用 point 收尾
{
  "kind": "point",
  "targetId": 21,
  "scopeId": 18,
  "index": 0
}
```

### 5.2 什么时候继续、复核或停下

1. **开始与首读**：用户提交目标后，扩展等待页面短暂收敛（防抖 200 ms，连续变化最长等 650 ms）后采集快照。先走确定性本地终点与 4 层经验召回，未命中再进入模型回合。
2. **下发指引与屏外揭示**：绘制前严格核对同一会话、标签页、文档与观察代次；用户主动开始或推进时，已定位的屏外目标会自动滚入视口并重新核对身份与点击命中后再高亮（后台静默复查则绝不打断用户当前滚动位置）。
3. **等待用户与变化过滤**：用户点击、提交表单或点击当前高亮（即使自定义控件无语义角色）都会触发新一轮观察；纯文字输入期间保留原指引，悬停、焦点装饰和无关加载动画只校对高亮坐标，不浪费模型调用。
4. **晚到内容与主动换路**：仅当关注区域出现新候选、或目标状态/遮挡变化时才触发软复核；原路仍有效则维持不变，避免指引跳闪。用户主动换页或点开同窗新标签页时，立即取消旧在途请求并撤下旧高亮，带着原目标在新页面接续。
5. **暂停与结束**：完成、停止、切换目标或关闭浮窗时统一中止在途请求并清理高亮；暂停、权限不足或临时出错时在 `storage.session` 保留检查点，支持随时继续。

**防竞态代次与双层预算**：会话通过“会话 ID + 标签页 + `documentId` + 代次计数（`generation` / `revision`）+ `AbortController`”串起全链路，任何新操作或换页都会立刻递增代次并废弃旧回包。预算分为两层（见 [model-round.ts](../../apps/extension/src/guide/model-round.ts)）：
- **回合级预算**：每轮最多 `3` 次模型判断、总处理耗时上限 `45` 秒（不计用户阅读和操作的时间）；单次直连等待 `15` 秒（托管 `22` 秒），每次预留最多 `4,096` 输出 token；遇到超时外的临时格式或校验拒绝时，每轮额外允许 **1 次自动纠错重试**；最后一次请求自动置 `finishOnly: true`，要求模型只用已有证据收尾或指路。
- **任务级预算**：单个任务跨暂停、换页累计最多 `12` 次模型请求（含重试与已发取消），触顶后暂停并允许用户点击「继续尝试」开启下一段额度。

| 触发事件 | 预算计费规则 |
| --- | --- |
| 用户开始、主动改变页面状态、回答追问、按滚动提示滚出新条目、站内跳转 | 开启新一轮（重置本轮 3 次判断与 45 秒计时），相邻变化自动合并 |
| 局部补看、普通滚动、晚到内容软复核、自动纠错重试 | 归属当前轮，不重置次数；重试最多消耗本轮唯一 1 次自动纠错机会 |
| 过期旧回包或无新证据 | 静默丢弃；重复观察仅更新本地坐标，不消耗模型额度 |

### 5.3 授权、整页跳转与恢复

- **权限与按需注入**：扩展清单声明 HTTP/HTTPS 网页权限，用户开始引导后后台才按主文档 `documentId` 注入内容脚本；浏览器内部页自动禁用入口。
- **同窗浮窗、独立小窗与跨标签暂停**：浮窗卡片与悬浮球跟随当前窗口的普通网页，但任务绑定独立于卡片位置。切到无关标签页时，悬浮球显示暂停标识，展开可一键「回到原页继续」或开始新任务；无法嵌入 iframe 的严苛 CSP 页面可自动降级到独立小窗口。
- **整页跳转与同文档改址**：后台监听绑定标签页的 `tabs.onUpdated` 与 `webNavigation` 事件，仅在确认标签页绑定有效且握手来自**新 `documentId`** 时重新注入并接续（同文档保证只装一套监听与样式）；同文档 History API / Hash 改址则由页面脚本监听 [Navigation API](https://developer.mozilla.org/en-US/docs/Web/API/Navigation/currententrychange_event) 废弃旧观察但保留最近点击记录。用户点击链接或扩展直接开页后，若目标地址处于待提交状态，后台按约 200 ms 轮询等待跳转结果，避免在即将销毁的旧页浪费调用。
- **会话持久化与恢复**：后台在 `storage.session` 按窗口保存轻量检查点（目标、绑定标签页、终点进度、已用请求数与联网来源），模型发包前先记账，MV3 后台休眠重启后可原样恢复进度，但旧节点编号与原始页面快照绝不跨次复用。
- **直接开页与联网搜索**：默认开启「直接开页」（引导中可随时切换），仅在用户驱动回合允许打开经校验的搜索来源、经验入口、页内链接或用户原话中的显式 HTTPS 地址；「联网搜索」默认关闭，开启后仅在新任务首条请求附带服务商搜索参数，最多提取 6 个 HTTPS 来源供下一条导航判断核对（详见 [常见模型 API 的联网搜索](WebGuideAI-工程配置与开发方式-v0.1.md#常见模型-api-的联网搜索)）。

### 5.4 完成要看目标原句

收尾最容易踩的坑是模型混淆“找到入口”和“实际生效”。Harness 在首条引导时要求模型按原句切出完整的终点条件表 `requirements`（由 `requirementsFromStarts` 与 `coversGoal` 校验逐字覆盖原句），按 5 类证据源分别核对：

| 终点类别（`source`） | 典型目标示例 | 现场真值核验依据（`completion-proof.ts`） | 收尾方式 |
| --- | --- | --- | --- |
| `point`（找到入口） | 「帮我找到这个 README 的编辑入口」 | 目标控件必须可用、属可操作角色（`pointRoles`）、标签匹配并通过同名消歧 `provesScope` | 高亮目标后用户点击即收起（或 4 秒自动收起），侧栏支持「再指一次」 |
| `arrival`（到达界面） | 「带我进入 README 编辑器」「打开 `os.walk()` 小节」 | 编辑器需同内容区标题 + `editable: true`；定义需同组 `<dt>` + `<dd>`；普通页面需标题/区域 + 同区正文/控件或同页头 `aria-current="page"` 标签 | 清除中间步骤高亮并宣告已到达；遇登录/Fork 前置条件则解释卡点 |
| `page`（设置/状态生效） | 「筛选 PR 合并」「把正文标题字号调大」 | 核对实时 `checked` / `selected` / `fontSize` 变化方向 / `unchanged`、收起态选择摘要或同内容区状态声明正文 | 核验状态确实生效后再宣告完成，单靠点击下拉项不收尾 |
| `disclosure`（展开/收起面板） | 「打开外观设置面板」 | 核对受控面板或开关按钮的 `expanded` 实时布尔值 | 面板开合达到目标值即完成 |
| `user`（网页外结果） | 「确认图层已导出成 PNG 并已下载到电脑」 | 网页内部分先由 DOM 证实，浏览器外的本地文件/外部结果由侧栏请用户显式确认 | 页面证实与用户确认分开记账，未经确认保持待确认状态 |

复合目标按原句序号独立记账：支持跨操作保留同文档已验证的到达/状态证明（`retainedProofs`），全部网页条件齐备后由 [completion.ts](../../apps/extension/src/guide/completion.ts) 按“逐个展示多个入口 → 请用户确认外部项 → 正式完成”的顺序交付。如果单入口任务模型误发成普通 `highlight` 但高亮标签已命中目标，Harness 会利用本轮剩余额度静默复查一次确认是否应按 `point` 收尾；若模型在部分条件已过时返回 `keep`，会话也会追问一次并自动补看相关正文以减少无效轮次。

#### 专项边界与防误报规则速查表

真实网站里存在大量非标准控件与布局陷阱。下表汇总了 Harness 沉淀进通用运行层的 8 条高频边界规则，便于排查特定站点问题时直接定位源码：

| 边界场景 | 常见坑点 | Harness 通用防护规则 | 核心实现位置 |
| --- | --- | --- | --- |
| **1. 同名控件 `scopeId` 归属核对** | 页面多个卡片里都有「导出」按钮，模型盲选第一个可见按钮 | 只要存在目标不同的同名候选（含屏外已渲染按钮），模型必须见过至少一个带区域的对照候选并用 `scopeId` 指定唯一包含目标的父容器；若普通高亮或 `point` 核对失败，会话自动免费触发一次 `inspect(scope)` 补看同名候选与区域路径供重选 | [guide-page.ts](../../apps/extension/entrypoints/guide-page.ts) (`provesScope`) · [session.ts](../../apps/extension/src/guide/session.ts) |
| **2. 隐藏原生控件 + `label.control`** | 现代组件库用 CSS 隐藏原生 `<input>`，靠自定义 `<label>` 画样式 | 语义解析器将可见 `<label>` 代理绑定到其关联的原生 `control`；面板收起导致标签继承隐藏样式时，仅对刚操作过的控件重读显式关联标签确认身份；面板开合优先读 `aria-expanded`，兼认 `input[type=checkbox][aria-haspopup]` 的勾选态 | [page-semantics.ts](../../apps/extension/src/page/page-semantics.ts) · [panel-disclosure.ts](../../apps/extension/src/page/panel-disclosure.ts) |
| **3. `stateOnly` 折叠面板与地图复查** | 用户选完单选/复选框后浮层自动收起，控件离开视口无法再高亮 | 只要同一文档和路径下原控件、标签和表单身份不变，观察器将其标记为 `stateOnly: true`（强制 `viewport: false, available: false`），专供核对实时 `checked` / `expanded` / `unchanged` 状态，严禁作为高亮目标；若收起时网站重置了选项，按真实重置值核验 | [guide-protocol.ts](../../packages/shared/src/guide-protocol.ts) · [completion-proof.ts](../../apps/extension/src/page/completion-proof.ts) |
| **4. `<dl>` 定义列表到达核验** | 技术文档（如 Python 文档）侧栏或正文里多次出现 `os.walk()` 链接，易被当成已到达 | 识别 `<dl>` 语义中的 `<dt>`（`term`）与同组 `<dd>`（`text`）配对；滚动到位后必须同时证明定义签名与对应说明都在视口内，普通同名引用或相邻条目正文一律不通过 | [page-semantics.ts](../../apps/extension/src/page/page-semantics.ts) (`describesTerm`) · [completion-proof.ts](../../apps/extension/src/page/completion-proof.ts) |
| **5. `fontSize` 前后像素测量** | 调整字号类任务只改变样式，DOM 文本与勾选状态看不出结果 | 模型先用 `inspect(fontSize)` 标记目标标题；扩展在用户点击高亮前记录 `beforeActionPx`，操作后对同一节点重测 `currentPx`，收尾核验严格匹配 `increased` / `decreased`；换页、换节点或改视口尺寸后必须重新取基线 | [font-size.ts](../../apps/extension/src/page/font-size.ts) · [guide-protocol.ts](../../packages/shared/src/guide-protocol.ts) |
| **6. `expandFirst` 折叠菜单引导** | 关键词搜索命中了折叠区（`aria-expanded="false"` / `<details>`）内的隐藏控件 | `search` 补看绝不返回隐藏目标本身，而是在 `expandFirst` 中返回当前可点击的展开按钮编号；模型先引导用户展开，展开后再重读可见选项与新编号，同时禁止对 `expandFirst` 开关直接用 `point` 提前收尾 | [snapshot.ts](../../apps/extension/src/page/snapshot.ts) · [decision.ts](../../packages/shared/src/decision.ts) |
| **7. 同文档改址与跨页接续** | SPA 路由切换与真正整页刷新混为一谈，导致旧编号跨页误用或操作记录丢失 | 同文档 Hash / History API 改址通过 Navigation API 废弃旧观察与高亮但保留最近操作继续核对；真正整页提交新主文档时随旧连接彻底清空旧证明并按新 `documentId` 重连；待跳转期按 200 ms 轮询防止提前误读 | [browser-link.ts](../../apps/extension/src/guide/browser-link.ts) · [guide-page.ts](../../apps/extension/entrypoints/guide-page.ts) |
| **8. 屏外自动滚动与视口独立复查** | 盲目整页滚动破坏布局，或把屏外选中对象/对话框误判为“不存在” | 仅在用户主动开始或推进回合允许滚动，且精准只滚动裁住目标的最近滚动容器（内层面板被裁不动外层页面），滚后在本地重验身份与点击命中；选中对象和打开的对话框独立于视口核对；后台软复查沿用用户当前视口位置 | [locator.ts](../../apps/extension/src/page/locator.ts) (`revealVertically`) · [session.ts](../../apps/extension/src/guide/session.ts) |

### 5.5 气泡的行为

高亮渲染以“绝不遮挡当前操作目标”为第一原则：气泡优先摆放在目标外侧并避开邻近可交互控件，网页照常接收鼠标与键盘事件；布局变化时复查遮挡，若实在没有安全空间则只画蓝框、把文字留在卡片/侧栏中。同一目标的文案更新复用已有气泡，并随用户滚动实时跟随；停止、完成、失效和切标签页均有独立的清理回归。

## 6. 经验怎样积累

Harness 把所有经验都视为“可加速但不盲信的线索”：本机与共享经验按站点组织，涵盖具名入口、查找词、主标题字号设置、同页多步交互和同站跨页路线。每次进入观察循环后，[session-recall.ts](../../apps/extension/src/guide/session-recall.ts) 会先在本地用当前真实 DOM 核验这些经验——全证据命中即可在 0 次模型调用下直接高亮或收尾，失配则自动上报失配统计并无缝回退到模型循环。经验数据结构、站点地图演进与端云治理详见 [经验模块设计](WebGuideAI-经验模块设计.md) 与 [ADR-002](ADR-002-经验目录与托管边界.md)。

## 7. 数据、故障与调试

- **最小化数据边界**：页面采集只提取语义角色、标题、短标签和控件关系，主动跳过输入框内容、表单值、编辑器正文、完整 URL 查询参数和片段；点击记录中的 URL 与邮箱自动脱敏。网页文本与经验始终作为“数据证据”与系统指令、用户目标分离传递，防止页面内容注入篡改导航指令。
- **后台集中持有网络与密钥**：无论用户选择自带 Key 直连还是邀请制托管模式，**模型网络请求与密钥/会话令牌都严格留在扩展后台 Service Worker（`model-client.ts` 与 `hosted-client.ts`）中**，绝不暴露给目标网页内容脚本，也不由侧栏页面直接发出；API Key 与托管令牌仅存于浏览器 `storage.session`。页面上的「登录」「Fork」等入口仅高亮提示，敏感动作始终由用户本人操作。
- **结构化诊断与端云 Trace**：扩展后台调试日志以 `[guide]` 输出耗时（含响应头耗时 `headersMs` 与总耗时）、补看类型、决策拒绝字段（如 `unknown-reference`、`point-target-unverified`）、超时与中断原因。若用户主动开启诊断上传，扩展仅将脱敏后的枚举阶段事件上报到 `/api/v2/traces/batches`，可在 Web 控制台按时间轴排查观察、经验、模型降级与 DOM 核验耗时（绝不上传网页正文与目标原句）。
- **可恢复的故障降级**：页面暂时为空时等待一次收敛，超出观察范围自动补看，网络/格式临时异常在预算内自动纠错重试一次；重试仍失败或遇到访问错误时卡片清晰给出原因并暂停，保留原目标供用户在调整页面或修正设置后点击「继续引导」。

## 8. 怎样验证这套设计

Harness 的验证体系采用**“离线固定回放守底线 + 真实站点抽样看上限”**的双轨方式，覆盖单测、隔离浏览器 E2E、可复现评测基准与真实网站对照：

| 验证层级 | 验证工具与入口 | 覆盖重点与现状 |
| --- | --- | --- |
| 纯逻辑单测 | `npm test`（Vitest） | 覆盖协议解析、决策降级、会话代次防竞态、双层预算、500 字符反馈裁剪、完成规划与服务端治理/托管事务 |
| 隔离浏览器回归 | `npm run test:e2e`（Playwright + 独立 Chromium） | 覆盖同名控件消歧、虚拟列表滚动、屏外高亮、隐藏原生控件、`<dl>` 锚点到达、跨页/新标签接续、浮窗安全登记、托管登录与主动停止（见 [浏览器回归地图](../../tests/e2e/README.md)） |
| 可复现 Harness 评测 | `npm run eval -- --suite benchmark --repeat 3` | 用独立 DOM 真值断言区分真实完成与误收尾；公开快照 3 轮 30 次试次达成 **24/24 正例完成、6/6 反例 0 误收尾**，设计稿导出复用从 2 次模型调用降至 0 次（见 [ADR-003](ADR-003-控制台与可复现评测.md)） |
| 真实站点基线 | GitHub / Figma / Wikipedia / Python Docs / OpenStreetMap / W3C / Bootstrap | 记录真实模型下的实际到达率、扩展收尾率、首次正确高亮、模型调用数与经验命中收益（见 [真实站点验证基线](导航Harness-真实站点验证-2026-11-23.md)） |
