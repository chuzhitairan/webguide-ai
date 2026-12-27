# WebGuide AI 系统架构与源码导读

> **30 秒定位**：这份文档写给第一次打开本仓库的新协作者与技术评审。读完后你会清楚三件事——**代码为什么这样拆包**、**10 个核心术语在代码里分别长什么样**，以及**五条端到端主链路各自经过哪些文件**。

阅读前建议先扫一眼 [项目首页](../README.md) 了解产品目标和实测数据；想查历史决策细节可对照三篇架构决策记录：[ADR-001（会话与核验）](design/ADR-001-会话协调与现场核验.md) · [ADR-002（经验治理与托管）](design/ADR-002-经验目录与托管边界.md) · [ADR-003（控制台与评测）](design/ADR-003-控制台与可复现评测.md)。

---

## 1. 全景分层与包依赖

整个仓库采用 **npm workspaces** 组织为「3 个应用 + 2 个基础包」的清晰分层结构，依赖方向严格自上而下，不允许反向或跨应用引用：

```mermaid
flowchart TD
    EXT["apps/extension（Chrome / Edge MV3 扩展）"]
    API["apps/api（Fastify API + 独立 Outbox Worker）"]
    CON["apps/console（React + Vite Web 控制台）"]
    MC["packages/model-client（多模型提示词与传输客户端）"]
    SH["packages/shared（零依赖协议、Schema 与纯校验）"]

    EXT --> MC
    EXT --> SH
    API --> MC
    API --> SH
    CON --> SH
    MC --> SH
```

### 为什么要这样拆包？

1. **把纯协议 `packages/shared` 彻底无副作用化**：
   网页引导请求（[guide-protocol.ts](../packages/shared/src/guide-protocol.ts)）、模型决策校验（[decision.ts](../packages/shared/src/decision.ts)）、经验共享条目（[shared-lookup.ts](../packages/shared/src/shared-lookup.ts)）、托管事件流（[hosted.ts](../packages/shared/src/hosted.ts)）、控制台接口（[console.ts](../packages/shared/src/console.ts)）、诊断 Trace（[navigation-trace.ts](../packages/shared/src/navigation-trace.ts)）和 Eval 报表（[harness-eval.ts](../packages/shared/src/harness-eval.ts)）全部集中在零运行时依赖的 `@webguide/shared` 中。无论是浏览器内容脚本、Node 服务端、React 控制台还是 Playwright 评测脚本，都复用同一套类型与运行期结构校验，彻底消灭“端云字段对不上”的隐患。
2. **把模型调用收口到 `packages/model-client`，做到“直连与托管同一套引擎”**：
   [guide.ts](../packages/model-client/src/guide.ts) 负责上下文组装与返回解析，[guide-prompts.ts](../packages/model-client/src/guide-prompts.ts) 负责按轮次按需拼装系统提示词，传输层（[model-openai-transport.ts](../packages/model-client/src/model-openai-transport.ts)、[model-qwen-transport.ts](../packages/model-client/src/model-qwen-transport.ts)、[model-native-transports.ts](../packages/model-client/src/model-native-transports.ts)）适配 17 家模型接口。它只依赖 `@webguide/shared`，不耦合任何 Chrome API 或数据库，所以扩展可以自带 Key 在浏览器里直连，服务端也可以拿同一套代码做托管调度。
3. **用 ESLint 硬门禁守住端云边界**：
   [eslint.config.mjs](../eslint.config.mjs) 对 `apps/extension` 和 `apps/console` 配置了 `no-restricted-imports` 规则（禁止匹配 `**/api/**`），任何前端代码都不能绕过 `packages/*` 直接 import 后端源码。

---

## 2. 新手必懂的 10 个核心术语

第一次读代码最容易被项目专有名词绊住。下表用大白话把 10 个高频概念讲透：

| 术语 | 大白话解释 | 为什么必须要有它 | 核心源码位置 |
| --- | --- | --- | --- |
| **Harness（导航运行层）** | 包在大模型外面的“眼睛、规矩和裁判”：负责采集网页、安排补看、校验回复、驱动高亮并控制预算。 | 单纯把整页 HTML 丢给大模型既贵又爱胡说；有了 Harness，模型只负责思考下一步，扩展负责把每一步落到真实可靠的页面证据上。 | [session.ts](../apps/extension/src/guide/session.ts)、[model-round.ts](../apps/extension/src/guide/model-round.ts) |
| **Observe + 按需补看（Read）** | 首轮先拍一张“轻快照”（最多 40 个高优先级可见节点）；模型如果觉得线索不够，可以点名请求补看某个区域或按关键词搜索（单次最多 20 节点）。 | 既控制单次 Token 成本和延迟，又不会在复杂页面（如 GitHub、Figma）因为漏掉折叠栏或列表深处的元素而卡死。 | [snapshot.ts](../apps/extension/src/page/snapshot.ts)、[round-evidence.ts](../apps/extension/src/guide/round-evidence.ts) |
| **页面代次（Generation / Evidence ID）** | 每轮观察按单调递增编号标记 DOM 元素，同时后台按 `documentId` 和自增 `action` 代次管理任务状态。 | 网页随时会 SPA 局部刷新、整页跳转或虚拟列表复用节点；一旦换页或元素失配，旧编号与过期异步回调立即作废，不会乱指一通。 | [snapshot.ts](../apps/extension/src/page/snapshot.ts)、[browser-link.ts](../apps/extension/src/guide/browser-link.ts)、[controller.ts](../apps/extension/src/guide/controller.ts) |
| **现场核验（Completion Proof）** | 模型声称“任务已完成”时，扩展绝不直接轻信，而是在真实 DOM 里按「找入口 / 到界面 / 改设置 / 展面板」四类规则逐条复验。 | 对抗大模型幻觉的最后一道防线，专门拦截“只看到导航链接就以为到了详情页”或“选项还没真正选中就提前收尾”的误判。 | [completion.ts](../apps/extension/src/guide/completion.ts)、[completion-proof.ts](../apps/extension/src/page/completion-proof.ts) |
| **经验目录与世代（Cache Generation）** | 服务端按站点维护已发布的共享经验清单，每次发布／停用／回滚都会让站点 `generation` 单调加一，Redis 缓存通过 Lua 绑定 `epoch` 与 `generation`。 | 防止并发回源时“较慢的旧查询把刚刚发布的新目录覆盖回老版本”，保证热读走 Redis 零数据库查询的同时不失一致性。 | [catalog.ts](../apps/api/src/governance/catalog.ts)、[directory-cache.ts](../apps/api/src/governance/directory-cache.ts) |
| **候选池与不可变发布** | 扩展上报的新经验先进入 `experience_candidates` 候选池，绝不直接污染线上目录；维护者审核后，发布管理员通过乐观锁生成一份新的不可变快照 `catalog_releases`。 | 支持两段式变更预览、完整审计留痕与一键回滚历史版本，确保任何一条坏经验都不会静默推送给全员。 | [catalog.ts](../apps/api/src/governance/catalog.ts)、[Governance.tsx](../apps/console/src/Governance.tsx) |
| **Transactional Outbox + Streams** | 数据库写发布快照或核验结果时，在同一事务里往 `experience_outbox` 表记一条待办事件；独立 Worker 用 `FOR UPDATE SKIP LOCKED` 搬到 Redis Stream 异步消费。 | 解耦在线请求与缓存刷新／每日统计聚合；即使 Redis 重启或短时不可用，事件仍安稳躺在 MySQL 里，恢复后自动补齐。 | [outbox.ts](../apps/api/src/governance/outbox.ts)、[worker.ts](../apps/api/src/governance/worker.ts) |
| **Hosted SSE 网关** | 面向受邀用户的服务端模型代理：走双层 PKCE GitHub OAuth 登录，通过 `text/event-stream` 逐阶段回传进度，把用户点停止的断连信号即时传给上游模型。 | 让没有个人 API Key 的受邀用户也能开箱试用，同时在服务端集中落实隐私脱敏、故障熔断和每日 Token 预算风控。 | [hosted/routes.ts](../apps/api/src/hosted/routes.ts)、[hosted/gateway.ts](../apps/api/src/hosted/gateway.ts) |
| **Agent Trace** | 扩展经用户显式授权后分批上传的脱敏阶段时间轴（只含枚举阶段、耗时、节点数，不含网页正文），并在服务端按本人 `requestId` 拼接托管账本。 | 方便排查“到底慢在页面观察、经验召回、上游首包还是 DOM 核验”，在控制台呈现一目了然的甘特瀑布图。 | [trace-recorder.ts](../apps/extension/src/guide/trace-recorder.ts)、[trace/store.ts](../apps/api/src/trace/store.ts) |
| **Harness Eval** | 在固定 Chromium 与模拟页面上自动化跑多轮对照任务，把“扩展是否宣告完成”与“独立 DOM 断言是否真正达成”分开记录，生成可复现报表。 | 用工程指标而不是主观感觉评估改版效果，硬性监控完成率、误收尾率、首次高亮延迟与经验复用带来的模型调用降幅。 | [run-eval.mjs](../scripts/run-eval.mjs)、[eval-evidence.ts](../tests/e2e/eval-evidence.ts)、[Eval.tsx](../apps/console/src/Eval.tsx) |

---

## 3. 五条核心端到端链路

下面按业务主线拆解全系统的 5 条关键调用链。排查问题或添加新功能时，顺着对应链路就能快速找到要改的文件。

### 链路 A：扩展直连引导闭环

这是 WebGuide AI 最核心的日常运行路径：用户输入一句目标，扩展在不接管点击的前提下，持续循环“观察 → 经验召回 → 模型判断 → 现场核验 → 高亮”。

```mermaid
flowchart LR
    U["App.tsx 提交目标"] --> BG["background.ts 按 windowId 分发"]
    BG --> CTL["controller.ts 管理检查点与代次"]
    CTL --> BL["browser-link.ts 按 documentId 注入建联"]
    BL --> CS["guide-page.ts + snapshot.ts 采集快照与补看"]
    CS --> SES["session.ts 主循环"]
    SES --> REC["session-recall.ts 四层经验召回"]
    REC -->|"未直接命中"| RND["model-round.ts 预算与重试"]
    RND --> MC["packages/model-client 调用模型"]
    MC --> PROOF["completion-proof.ts 实时 DOM 核验"]
    REC -->|"直接命中"| PROOF
    PROOF --> REN["renderer.ts（Driver.js 高亮）"]
```

**逐段源码导读**：

1. **交互入口与窗口分发**：[App.tsx](../apps/extension/src/sidepanel/App.tsx) 同时服务于网页浮窗卡片、原生浏览器侧栏和降级小窗口，它本身不跑推理逻辑，只把用户指令通过 `controlMessage` 发往后台 [background.ts](../apps/extension/entrypoints/background.ts)。后台按浏览器 `windowId` 隔离每个窗口的控制器与浮窗状态。
2. **生命周期与页面建联**：[controller.ts](../apps/extension/src/guide/controller.ts) 维护任务检查点（写入 `storage.session` 以对抗 MV3 Service Worker 休眠）和单调递增的 `action` 代次计数器，然后委托 [browser-link.ts](../apps/extension/src/guide/browser-link.ts) 以浏览器颁发的 `documentId` 为锚点注入内容脚本 [guide-page.ts](../apps/extension/entrypoints/guide-page.ts)，并在长连接 `Port` 上建立带递增序号的 RPC 通道。
3. **结构化观察与按需补看**：[snapshot.ts](../apps/extension/src/page/snapshot.ts) 穿透开放 Shadow DOM 与 `<slot>`，遍历最多 6,000 个节点，提取最多 40 个高优先级可见控件及语义上下文；模型发出 `read` 指令时再针对特定区域或关键词返回最多 20 个补充节点，整轮共用同一套 Evidence ID。
4. **经验优先召回**：[session.ts](../apps/extension/src/guide/session.ts) 在每次调模型之前，先调用 [session-recall.ts](../apps/extension/src/guide/session-recall.ts) 依次尝试 4 层本地／共享经验（跨页多跳接续 → 同页／跨页多步状态路线 → 标题字号经验 → 具名入口与查找词）。如果现场核对通过，直接零模型请求高亮或收尾。
5. **双层预算模型推理**：未直接命中时进入 [model-round.ts](../apps/extension/src/guide/model-round.ts)，施加**任务级 12 次请求 + 单回合 3 次判断 / 45 秒总等待**的双层硬约束，通过 [packages/model-client/src/guide.ts](../packages/model-client/src/guide.ts) 与 [guide-prompts.ts](../packages/model-client/src/guide-prompts.ts) 请求模型；若回复被结构校验拒绝，自动拼装纠错反馈并触发局部补看重试。
6. **真值核验与非侵入式高亮**：准备收尾前，[completion.ts](../apps/extension/src/guide/completion.ts) 与内容脚本侧的 [completion-proof.ts](../apps/extension/src/page/completion-proof.ts) 逐条核对真实 DOM 的可见性、同名归属、可编辑状态、选中态或字号变化；确认需要继续引导则交由 [renderer.ts](../apps/extension/src/page/renderer.ts) 驱动 Driver.js 绘制蓝框与纯文本气泡，并显式放行整页正常点击与滚动。

---

### 链路 B：邀请制托管 AI 网关

针对受邀用户，扩展不再在本地持有第三方 API Key，而是把脱敏后的引导请求发往 WebGuide 生产网关，由服务端完成鉴权、防注入、路由、熔断、SSE 推流与计量结算。

```mermaid
sequenceDiagram
    participant Ext as 扩展（hosted-client.ts）
    participant API as Fastify 网关（hosted/routes.ts）
    participant GH as GitHub OAuth
    participant GW as 调度与账本（gateway.ts / metering.ts）
    participant LLM as 上游模型服务

    Ext->>API: 1. begin(challenge) → 浏览器打开 /authorize
    API->>GH: 2. 服务端独立 state + PKCE 跳转授权
    GH-->>API: 3. 回调 /api/v2/auth/github/callback
    Ext->>API: 4. exchange(loginId, verifier) 一次性换取令牌
    Ext->>API: 5. POST /api/v2/guide/stream（SSE）
    API->>GW: 6. 脱敏清洗 + 占并发槽 + 原子预留 Token 预算
    GW->>LLM: 7. 复杂度路由 / 三态熔断请求上游
    LLM-->>GW: 8. 返回结构化决策与实测用量
    GW-->>API: 9. finally 退差结算账本
    API-->>Ext: 10. SSE 推送 progress → decision → done
```

**关键工程机制**：

1. **双层 PKCE + 单回调三流隔离**：[hosted/identity.ts](../apps/api/src/hosted/identity.ts) 对扩展实现了“扩展 ↔ API”和“API ↔ GitHub”两层独立 PKCE，配合 `pending → authorizing → callback → approved | denied → redeemed` 七态行锁状态机确保一次授权只兑出一个令牌。由于 GitHub OAuth App 仅允许单一回调地址，[hosted/routes.ts](../apps/api/src/hosted/routes.ts) 通过 3 个独立的 `__Host-` 短效 Cookie 和恒定时间 `state` 比对，精准分流 Web 控制台、扩展托管和扩展诊断三条登录流。
2. **隐私脱敏与断连即时取消**：请求进入 `POST /api/v2/guide/stream` 后，先由 [hosted/privacy.ts](../apps/api/src/hosted/privacy.ts) 全树擦除邮箱／API Key／Bearer Token，并仅针对网页来源子树清洗提示注入；接着通过 [hosted/concurrency.ts](../apps/api/src/hosted/concurrency.ts) 申请并发槽，用 `reply.hijack()` 接管底层 socket 推送 SSE 阶段事件，并监听 `socket.once('close')` 把浏览器中止或断网信号即时传给上游 `AbortController`（避免空烧 Token），收尾用 `Promise.allSettled` 并行释放槽位与更新账本。
3. **复杂度路由与三态半开熔断**：[hosted/gateway.ts](../apps/api/src/hosted/gateway.ts) 对复杂页面（节点数 `≥ 120`、补看次数 `≥ 2` 或含纠错反馈）优先调度配置中的强／备用模型，主模型退居兜底；每个模型维护独立熔断器——连续 3 次上游故障后打开冷却 30 秒，到期后进入半开状态且只允许 **1 个 `probing` 请求**探活，避免惊群压垮刚恢复的上游。
4. **防死锁“先预留、后退差结算”账本**：[hosted/metering.ts](../apps/api/src/hosted/metering.ts) 拦截发往上游的序列化 Body 精确字节数作为输入上界，在事务内严格按照 **`total → user:<id> → provider:<id>`** 的全局固定顺序直接用 `INSERT ... ON DUPLICATE KEY UPDATE` 拿排他锁（彻底杜绝交叉锁死锁与 InnoDB S→X 升级死锁）；无论成功、超时还是用户取消，都在 `finally` 中以 `CAST(allocated AS SIGNED)` 安全退还多预留的差额。

---

### 链路 C：经验共享与治理闭环

共享经验体系把“高频读目录”与“低频审发布、异步算统计”彻底拆开，在单机小内存约束下同时保证高吞吐和强一致性。

```mermaid
flowchart LR
    EXT["扩展贡献候选 / 上报核验"] --> RL["rate-limit.ts（Redis ZSET 防洪水限流）"]
    RL --> CAT["catalog.ts（MySQL 锁站点写候选 / 不可变发布）"]
    CAT -->|"同事务写入"| OB["experience_outbox 表"]
    OB -->|"FOR UPDATE SKIP LOCKED"| WRK["worker.ts + outbox.ts（独立容器进程）"]
    WRK -->|"XADD / XREADGROUP / XACK+XDEL"| STR["Redis Stream"]
    WRK -->|"更新每日统计 / 推进缓存失效"| DB[("MySQL 8.4")]
    WRK -->|"advance() 推进世代"| CACHE["directory-cache.ts（Redis Lua 世代缓存）"]
    READ["扩展读取站点目录"] --> CACHE
    CACHE -->|"未命中 + Single-Flight 回源"| CAT
```

**关键工程机制**：

1. **拒绝前置的滑动窗口限流**：写入请求先经过 [governance/routes.ts](../apps/api/src/governance/routes.ts) 与 [governance/rate-limit.ts](../apps/api/src/governance/rate-limit.ts) 的 Redis Lua ZSET 双维度限流（全局总配额 + SHA-256 哈希后的单来源配额）。脚本严格遵循 **Reject-Before-Insert**——超限时直接返回精确 `Retry-After` 秒数而不写入任何键，防止恶意刷接口反向撑爆 `noeviction` Redis。
2. **串行化站点锁与不可变发布**：[governance/catalog.ts](../apps/api/src/governance/catalog.ts) 对 `experience_sites` 加 `FOR UPDATE` 行锁，把同一站点的候选提交、审核、发布、停用和回滚串行化；发布／回滚必须核对 `expectedGeneration` 乐观锁防止多人覆盖，并在同一事务内写入不可变快照 `catalog_releases`、递增世代号、写审计表并投递 `experience_outbox` 事件。
3. **单调世代热读缓存与防击穿**：[governance/directory-cache.ts](../apps/api/src/governance/directory-cache.ts) 用 Redis Lua 实现 `probe()` + `fill()`／`advance()` 双模式原子脚本，并以进程内 `inFlight` Map 做 Single-Flight 合并。一旦发生新发布或 Redis 重启，`epoch` 或站点 `generation` 单调前进，迟到的旧回源查询会被 Lua 拒绝写回，且全库受全局内存滞回水位与单模块预算约束。
4. **独立进程 Outbox 消费与自愈**：[governance/worker.ts](../apps/api/src/governance/worker.ts) 作为独立 Docker 容器运行 [governance/outbox.ts](../apps/api/src/governance/outbox.ts)，以 `SKIP LOCKED` 认领待办事件入 Redis Stream，消费时在行锁下幂等累加每日命中／失配统计或失效目录缓存，完成后通过 Lua 原子执行 `XACK + XDEL` 回收流内存；每处理一批主动让出 100 ms CPU 时间片，每 60 秒旁路小批清理过期会话与 30 天前 Trace，并在 Redis 重启丢组后自动复位 `ready = false` 重建消费者组。
5. **自动治理闭环与公共工具收敛**：扩展与服务端已统一采用 `/api/v2/experience/*` 治理协议（含分发凭据、版本化核验及多源防刷自动晋升／高失配自动熔断 [governance/auto-governance.ts](../apps/api/src/governance/auto-governance.ts)）；匿名跨页到达线索同步持久化在 MySQL [governance/arrival-hints.ts](../apps/api/src/governance/arrival-hints.ts)，路由层共用的请求收敛、恒定时间令牌比对与错误响应收口在 [apps/api/src/http-utils.ts](../apps/api/src/http-utils.ts)。

---

### 链路 D：端云导航 Trace 瀑布流

1. **端侧脱敏采集**：用户在扩展设置里通过独立 GitHub 会话开启「导航诊断」后，[trace-recorder.ts](../apps/extension/src/guide/trace-recorder.ts) 仅为之后新开始的引导分配 `runId`，只收集符合 [navigation-trace.ts](../packages/shared/src/navigation-trace.ts) 协议的枚举阶段（`observe` / `read` / `cache` / `experience` / `model` / `fallback` / `retry` / `verify` / `result`）、相对时间戳、耗时、节点数和响应头耗时，不上传任何网页文本或目标原句，凑批或结束时 `POST /api/v2/traces/batches`。
2. **云端归属核验与账本拼接**：[hosted/routes.ts](../apps/api/src/hosted/routes.ts) 鉴权限流后交由 [trace/store.ts](../apps/api/src/trace/store.ts) 落库。写入事务会锁行校验 `(runId, githubId, mode)`，并逐一核实事件引用的托管 `requestId` 全部属于本人 `hosted_requests` 记录（杜绝跨账号冒领或拼接他人 Token 账单）；每个 Span 以 `(run_id, sequence)` 幂等去重，查询详情时自动联表拼出托管模型尝试与 Token 结算明细。
3. **控制台甘特视图**：[apps/console/src/Trace.tsx](../apps/console/src/Trace.tsx) 未登录时展示脱敏构建样例 `demo/trace.json`，登录后分页拉取本人最近 30 天记录并按总耗时比例渲染阶段瀑布条。

---

### 链路 E：可复现 Eval 评测流水线

1. **固定环境批量执行**：[scripts/run-eval.mjs](../scripts/run-eval.mjs) 启动固定版本 Chromium，携带 `WG_EVAL_CAPTURE=1` 反复运行 `task-matrix.spec.ts`、`guide-targets.spec.ts`、`guide-arrival.spec.ts` 中标记 `@harness-eval` 的 6 组用例（每轮稳定产出 10 个试次，涵盖同名消歧、屏外高亮、同页设置、新标签接续、经验学习与复用配对，以及同名歧义和过时经验两条反例）。
2. **宣告与真值双轨分离**：[tests/e2e/eval-evidence.ts](../tests/e2e/eval-evidence.ts) 分别采集“扩展侧栏是否宣告完成（`announced`）”与“Playwright 独立 DOM 断言是否真正达成（`truth`）”，作为结构化 `eval-trial` 附件输出，由脚本汇总并按 [harness-eval.ts](../packages/shared/src/harness-eval.ts) 校验为带 Git Commit、浏览器版本和随机种子的 `EvalReport`。
3. **幂等入库与配对对比**：运维可用 [apps/api/src/eval/import.ts](../apps/api/src/eval/import.ts)（编译入口 `apps/api/dist/eval/import.js`）经 [apps/api/src/eval/store.ts](../apps/api/src/eval/store.ts) 将报告幂等入库供维护者查阅，或运行 [scripts/publish-eval-demo.mjs](../scripts/publish-eval-demo.mjs) 生成静态公开快照；[apps/console/src/Eval.tsx](../apps/console/src/Eval.tsx) 展示完成率、误收尾率与 P50/P95 首次高亮延迟，并在严格校验同套件、同来源、同浏览器、同环境及同随机种子后才允许跨报告配对检验。

---

## 4. 关键安全与隐私边界清单

改动任何交互、网络或权限相关代码前，请先对照以下四道红线：

| 防线 | 防什么风险 | 实现机制与关键源码 |
| --- | --- | --- |
| **1. 浮窗身份登记防伪造** | 恶意网页通过 iframe 内嵌扩展公开的 `dock.html`，冒充用户浮窗发控制指令。 | 公开 URL 只负责加载界面；[window-dock.ts](../apps/extension/src/guide/window-dock.ts) 与 [background.ts](../apps/extension/entrypoints/background.ts) 要求扩展内部交接一次性 `registration` 凭据，并强校验浏览器颁发的 `sender.id`、`windowId`、`tabId`、`frameId` 与 `documentId`，换页或文档替换后立即重签。 |
| **2. 端云双层隐私脱敏** | 表单密码、草稿内容或页面中埋藏的提示注入语句随页面快照发往第三方模型。 | 浏览器端 [locator.ts](../apps/extension/src/page/locator.ts) 的 `publicText()` 默认跳过隐私控件、密码框与 `<select>` 选项值，表单当前输入绝不进入 `Evidence.label`；托管网关在 [hosted/privacy.ts](../apps/api/src/hosted/privacy.ts) 出网前二次全树擦除邮箱／API Key／Bearer Token，且仅对网页来源子树拦截提示注入，不误伤用户目标。 |
| **3. Web 控制台纵深防护** | 跨站请求伪造（CSRF）、越权发布经验、内网管理令牌外泄或 XSS 嵌套点击劫持。 | [console/routes.ts](../apps/api/src/console/routes.ts) 的 `consoleAccess()` 强制实施三层检查：HttpOnly `__Host-` 会话 + 实时 RBAC 角色（`user / maintainer / admin`）+ 写操作同源 `Origin` 与恒定时间 `X-WebGuide-CSRF`；[webguide.caddy](../deploy/trials/webguide.caddy) 附加严格 CSP（`frame-ancestors 'none'`、`base-uri 'none'`）并将公网 `/api/v2/admin/experience/*` 透明重写到 `/api/v2/console/experience/*`，把 CLI Bearer 管理入口封锁在内网容器中。 |
| **4. 公开演示物理零 DB 隔离** | 公网访客浏览演示页或突发爬虫流量拖垮线上 MySQL / Redis，或意外暴露内部真实用户数据。 | [console/main.tsx](../apps/console/src/main.tsx) 在未登录或 `?mode=demo` 下仅读取随前端部署在 Caddy 静态目录的 `demo/{directory,trace,eval}.json`（由 [publish-directory.ts](../apps/api/src/console/publish-directory.ts)、[publish-trace-demo.mjs](../scripts/publish-trace-demo.mjs) 与 [publish-eval-demo.mjs](../scripts/publish-eval-demo.mjs) 脱敏导出校验），全程零后端接口、零数据库查询。 |
