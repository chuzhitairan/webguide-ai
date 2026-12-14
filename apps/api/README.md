# `@webguide/api`（经验治理、托管网关与控制台后端）

WebGuide AI 的服务端应用，基于 **Fastify 5 + TypeScript + MySQL 8.4 + Redis 7.4** 构建，同时保留旧版 SQLite 兼容能力。

## 三个运行入口与职责分离

为了兼顾单元测试速度、在线请求低延迟与后台任务隔离，服务端拆成三个入口：

- **应用工厂（`src/app.ts`）**：只负责按配置装配 Fastify 路由与钩子，不绑定端口，便于测试通过 `app.inject()` 直接回归。
- **HTTP 服务入口（`src/server.ts`）**：按环境变量自动选择运行模式——未配置 `WG_GOVERNANCE_DB_URL` 时运行轻量 SQLite 兼容模式；配置 MySQL / Redis / OAuth 后自动切换为 Phase 2/3 生产模式，并监听 `SIGINT`/`SIGTERM` 优雅关闭连接。
- **独立后台消费者（`src/governance/worker.ts`）**：与在线 API 共用镜像，在独立低配额容器中常驻运行，负责 Redis Stream Outbox 异步回刷、缓存失效与每 60 秒旁路清理过期托管账本及 30 天前的诊断 Trace。

```mermaid
flowchart LR
  Caddy["Caddy 反向代理"] --> API["server.ts + app.ts（Fastify 5 HTTP API）"]
  API -->|"读写 / 事务"| MySQL[("MySQL 8.4（治理 / 托管 / Trace / Eval）")]
  API -->|"目录缓存 / 限流 / 并发槽"| Redis[("Redis 7.4")]
  API -->|"v1 线索与旧版兼容"| SQLite[("SQLite 数据卷")]
  Worker["governance/worker.ts（独立后台消费者）"] <-->|"Outbox 派发与旁路清理"| MySQL
  Worker <-->|"Stream 消费与缓存刷新"| Redis
```

## 目录与子域职责

| 目录 / 模块 | 职责定位 |
| --- | --- |
| 根目录核心（`app.ts`、`server.ts`、`config.ts`、`http-utils.ts`、`experience.ts`、`experience-identity.ts`） | Fastify 应用工厂、启动入口、端口与本机代理配置校验、共用 HTTP 工具（`asRecord` / 恒定时间 `matchBearerToken` / 进程内兜底限流 / 治理错误响应）、内置静态经验加载与 SHA-256 稳定经验编号；`experience-admin.ts` 为 1 行兼容入口，转发至 `legacy/experience-admin.ts` |
| `src/governance/` | **Phase 2 经验治理**：MySQL 8.4 候选池/审核/世代发布与回滚、Redis 7.4 目录缓存与滑动窗口限流、Outbox 事件派发与后台消费者 `worker.ts`，以及迁移与内网管理 CLI |
| `src/hosted/` | **Phase 2 邀请制托管网关**：GitHub OAuth 双层 PKCE + 七态登录机、SSE 流式引导（`reply.hijack()` 实时传导断连取消）、主备复杂度路由与三态半开熔断器、InnoDB 固定加锁顺序 Token 预留结算账本与入站观察脱敏 |
| `src/console/` | **Phase 3 Web 控制台后端**：同源 HttpOnly Cookie + `X-WebGuide-CSRF` + RBAC（`user` / `maintainer` / `admin`）、站点趋势与用量只读聚合视图、角色授权与公开目录快照导出 CLI |
| `src/trace/` | **端云诊断存储**：`navigation_traces` / `navigation_trace_spans` 持久化，按 `(run_id, sequence)` 幂等去重并强校验 `runId` 与托管 `requestId` 的账号归属，数据保留 30 天 |
| `src/eval/` | **Harness Eval 档案库**：按规范化 JSON 的 SHA-256 幂等事务入库评测报告与试次明细，向维护者/管理员提供最近 25 份内部报告 |
| `src/legacy/` | **v1 兼容层**：承载旧扩展 SQLite 存储（`experience.sqlite`、`trials.sqlite`）与旧版路由；启用 MySQL 治理后，v1 目录读写透明桥接到治理目录，v1 到达线索与早期试用记录继续挂载原 SQLite 卷 |

## 核心 HTTP 接口总览

| 分组 | 关键端点 | 说明与鉴权 |
| --- | --- | --- |
| 健康与 v1 兼容 / 本机代理 | `GET /health`、`POST /api/v1/guide`、`GET/POST /api/v1/experience/lookups`、`GET /api/v1/experience/arrival-hint`、`POST /api/v1/experience/evidence`、`POST /api/v1/trial-records` | `/health` 供容器探针；`/api/v1/guide` 仅限本机回环 + 扩展来源 + `WG_CLIENT_TOKEN`；其余兼容旧版扩展共享、线索与试用记录 |
| v2 经验目录与治理 | `GET /api/v2/experience/catalog`、`POST /api/v2/experience/{candidates,distributions,outcomes}`、`GET/POST /api/v2/admin/experience/{candidates,releases,review}`、`GET/POST /api/v2/console/experience/{sites,site,candidates,releases,review,preview}` | 公开读优先走 Redis 缓存；`/admin/experience/*` 仅认内网 CLI 静态 Bearer 令牌；公网经 Caddy 重写至 `/console/experience/*` 强制走 Cookie + CSRF + 职责分离（`maintainer` 审核、`admin` 预览与发布/回滚） |
| v2 托管网关与 OAuth | `GET /api/v2/auth/github/callback`、`POST/GET /api/v2/auth/github/{begin,authorize,exchange,cancel,logout}`、`POST /api/v2/guide/stream` | 单回调通过 3 个独立 `__Host-` Cookie 分流托管/诊断/控制台登录；`/guide/stream` 输出 SSE 流并校验邀请白名单与日配额 |
| v2 控制台、Trace 与 Eval | `POST/GET /api/v2/console/{login,session,logout,usage}`、`GET /api/v2/console/{traces,trace,evaluations,evaluation}`、`POST/GET /api/v2/auth/github/trace/*`、`POST /api/v2/traces/batches` | 控制台路由走 Web 会话 + RBAC（Trace 仅限本人，Eval 需 `maintainer`/`admin`）；诊断上传使用独立扩展 OAuth 会话 |

## 常用环境变量速查

| 分组 | 关键环境变量 | 用途 |
| --- | --- | --- |
| 基础与 SQLite | `WG_HOST`（默认 `127.0.0.1`）、`WG_PORT`（默认 `43130`）、`WG_TRIAL_DATABASE`、`WG_EXPERIENCE_DATABASE` | 监听地址与旧版线索/目录 SQLite 路径 |
| 本机代理（可选） | `WG_MODEL_BASE_URL`、`WG_MODEL_NAME`、`WG_MODEL_API_KEY`、`WG_MODEL_REASONING_EFFORT`、`WG_CLIENT_TOKEN`、`WG_ALLOWED_EXTENSION_ORIGINS`、`WG_EXPERIENCE_ENABLED` | 仅本地调试 `/api/v1/guide` 时配置，示例见 [`.env.example`](.env.example) |
| 治理与 Redis | `WG_GOVERNANCE_DB_URL`、`WG_GOVERNANCE_REDIS_URL`、`WG_GOVERNANCE_TRUST_PROXY`、`WG_GOVERNANCE_ADMIN_ACTOR`、`WG_GOVERNANCE_ADMIN_TOKEN` | 启用 MySQL 治理、Redis 缓存/限流、单跳 Caddy 代理信任与容器内维护凭据（令牌 32–128 字符） |
| 托管与控制台 | `WG_HOSTED_ENABLED`、`WG_CONSOLE_ENABLED`、`WG_HOSTED_GITHUB_ID`、`WG_HOSTED_GITHUB_SECRET`、`WG_HOSTED_GITHUB_USERS`、`WG_HOSTED_MODELS`、`WG_HOSTED_DAILY_TOKENS`、`WG_HOSTED_USER_DAILY_TOKENS` | 启用邀请制托管与 Web 控制台；生产模板见 [`deploy/trials/.env.example`](../../deploy/trials/.env.example) |

## 内置 CLI 维护命令

编译后（`npm run build:api`）位于 `apps/api/dist/`，线上可在 API 容器内通过 `docker compose exec` 执行：

| 命令入口 | 用法与用途 |
| --- | --- |
| `node apps/api/dist/governance/migrate.js` | `schema` 初始化/迁移全部 MySQL 表；`import-sqlite <快照>` 迁移旧 SQLite 经验目录 |
| `node apps/api/dist/governance/admin.js` | 容器内治理 CLI：`candidates\|releases <站点>`、`review`、`publish`、`rollback`、`pause`、`restore`（`--help` 查看完整参数） |
| `node apps/api/dist/console/roles.js` | `<GitHub数字ID> <user\|maintainer\|admin> <操作者> <原因>` 登记或调整控制台角色并留审计记录 |
| `node apps/api/dist/console/publish-directory.js` | `<输出.json> <公开站点...>` 从 MySQL 导出经契约校验的脱敏公开目录快照 |
| `node apps/api/dist/eval/import.js` | `<报告.json>` 校验（≤ 512 KiB）并幂等导入 Harness Eval 报告到 MySQL |
| `node apps/api/dist/experience-admin.js` | 兼容旧 SQLite 维护命令：`list\|show\|pause\|resume`（转发至 `legacy/experience-admin.js`） |

## 本地运行与测试

以下命令在**仓库根目录**执行：

```sh
# 1. 构建并启动 API（自动读取 apps/api/.env，文件不存在则跳过）
npm run dev:api

# 2. 如需在本地同时运行后台 Outbox 消费者（需设置 MySQL 与 Redis 地址）
node apps/api/dist/governance/worker.js

# 3. 运行本包单元测试（未配置 MySQL/Redis 时自动跳过 4 组数据库集成用例）
npx vitest run apps/api/tests/
```

运行 MySQL / Redis 集成测试（`mysql-governance.test.ts`、`redis-governance.test.ts`、`hosted-gateway.test.ts`、`console.test.ts`）时，请务必指向**独立测试库**（测试会强制校验库名，且 Redis 15 号库会被清空）：

```sh
# Linux / macOS 示例（PowerShell 可先用 $env:WG_TEST_MYSQL_URL=... 设置环境变量）
WG_TEST_MYSQL_URL="mysql://webguide:<密码>@127.0.0.1:3306/webguide_test" \
WG_TEST_REDIS_URL="redis://:<密码>@127.0.0.1:6379/15" \
npx vitest run apps/api/tests/mysql-governance.test.ts apps/api/tests/redis-governance.test.ts apps/api/tests/hosted-gateway.test.ts apps/api/tests/console.test.ts
```

如需一并验证 Caddy 反代的 SSE 取消传导，可额外设置 `WG_TEST_CADDY_URL` 后重跑 `hosted-gateway.test.ts`。完整生产编排与上线步骤见 [服务器部署指南](../../deploy/trials/README.md)。
