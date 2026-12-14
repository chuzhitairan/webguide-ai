# WebGuide AI 生产部署与运维指南

本目录存放 WebGuide AI `v0.0.12` 的完整服务端编排与网关配置。当前生产环境运行 **Caddy + Fastify API + 独立后台消费者（Worker）+ MySQL 8.4 + Redis 7.4 + 官网与 `/console/` 静态站点**，同时保留 `records` 卷中的旧 SQLite 数据库以兼容早期扩展的到达线索与试用记录。首次上线或整套切换请配合 [线上启用与验收清单](上线验收清单.md) 逐项核对。

## 生产架构与容器资源配额

```mermaid
flowchart LR
  User["浏览器（官网 / 控制台 / MV3 扩展）"]
  Caddy["Caddy（TLS · 静态主页与 /console/ · 路径重写与 SSE 透传）"]
  API["webguide-trials（Fastify 5 API · 端口 43130）"]
  Worker["experience-worker（Outbox 消费者与 TTL 清理）"]
  MySQL[("MySQL 8.4（治理 / 托管 / Trace / Eval）")]
  Redis[("Redis 7.4（缓存 / 限流 / Outbox Stream）")]
  SQLite[("records 卷（v1 线索与旧版兼容）")]

  User -->|"HTTPS"| Caddy
  Caddy -->|"https-gateway_default"| API
  API <-->|"governance 内网"| MySQL
  API <-->|"governance 内网"| Redis
  API <--> SQLite
  Worker <-->|"governance 内网"| MySQL
  Worker <-->|"governance 内网"| Redis
```

数据层与后台消费者全部运行在 `internal: true` 的 `governance` 隔离内网，不对外暴露宿主机端口；4 个核心容器均设置明确 CPU / 内存硬限额，避免单机共享宿主机时发生 OOM 争抢：

| 容器服务 | 镜像 / 入口 | CPU 限额 | 内存限额 | 关键运行参数与网络 |
| --- | --- | --- | --- | --- |
| `mysql` | `mysql:8.4` | `0.50` | `768 MiB` | `--max-connections=24 --innodb-buffer-pool-size=256M`，挂载 `governance_mysql` 卷，仅接 `governance` 内网 |
| `redis` | `redis:7.4-alpine` | `0.20` | `192 MiB` | 关闭落盘（`--save '' --appendonly no`），`--maxmemory 96mb --maxmemory-policy noeviction`，仅接 `governance` 内网 |
| `webguide-trials` | `webguide-api:local`（`server.js`） | `0.40` | `192 MiB` | 同时连接 `https-gateway_default` 与 `governance`，监听容器内 `43130`，`/health` 探针 |
| `experience-worker` | `webguide-api:local`（`governance/worker.js`） | `0.15` | `128 MiB` | 与 API 共用镜像，仅接 `governance` 内网，负责 Outbox 消费与 60 秒周期 TTL 清理 |

## 5 层 Docker Compose 叠加文件速查

本目录采用按能力逐层叠加的 Compose 设计，可在不改动基础文件的前提下启用完整栈或分阶段验证：

| 层级与文件 | 职责说明 |
| --- | --- |
| 1. [`compose.yaml`](compose.yaml) | 基础 Fastify API 容器（`Dockerfile` 多阶段构建）、`records` SQLite 数据卷、`https-gateway_default` 外部网络与健康检查 |
| 2. [`compose.mysql.yaml`](compose.mysql.yaml) | 引入 MySQL 8.4、`governance` 隔离内网、`governance_mysql` 卷、API 容器配额及 `WG_GOVERNANCE_*` 环境变量 |
| 3. [`compose.redis.yaml`](compose.redis.yaml) | 引入 Redis 7.4 与 `experience-worker` 消费者，固定共用镜像 `webguide-api:local`，开启 `WG_GOVERNANCE_TRUST_PROXY=1` |
| 4. [`compose.hosted.yaml`](compose.hosted.yaml) | 注入邀请制托管开关、GitHub OAuth、白名单数字 ID、主备模型配置与每日 Token 配额 |
| 5. [`compose.console.yaml`](compose.console.yaml) | 注入 `WG_CONSOLE_ENABLED`（启用 Web 控制台会话/只读视图，以及 Worker 的 30 天 Trace 过期清理） |

在 `deploy/trials/` 目录下配置好 `.env`（参考 [`.env.example`](.env.example)）后，生产全栈统一使用这条 5 层叠加命令构建与启动：

```bash
docker compose \
  -f compose.yaml \
  -f compose.mysql.yaml \
  -f compose.redis.yaml \
  -f compose.hosted.yaml \
  -f compose.console.yaml \
  up -d --build --wait
```

> 仅在确认外部流量经由单层 Caddy 反代进入 API 时启用 `compose.redis.yaml` 里的 `WG_GOVERNANCE_TRUST_PROXY=1`，避免伪造 `X-Forwarded-For` 绕过限流。

## 怎么部署

统一启用或整套迁移请先对照 [线上启用清单](上线验收清单.md) 核对回退点与宿主机余量，再按下面三步执行。

### 验证 MySQL 经验治理

#### 1. 配置环境变量并初始化 MySQL

参考 [`.env.example`](.env.example) 准备部署环境 `.env`（生产凭据不入库）：

- **数据库与缓存**：设置 `WG_GOVERNANCE_DB_PASSWORD`、`WG_GOVERNANCE_REDIS_PASSWORD`，将密码按 URL 编码后填入 `WG_GOVERNANCE_DB_URL` 与 `WG_GOVERNANCE_REDIS_URL`。
- **容器内维护凭据**：设置 `WG_GOVERNANCE_ADMIN_ACTOR` 与 32–128 字符的 `WG_GOVERNANCE_ADMIN_TOKEN`，用于容器内调用 `governance/admin.js`。
- **邀请制托管与控制台（按需开启）**：使用独立 GitHub OAuth App，回调地址设为 `https://webguide.chuzhitairan.com/api/v2/auth/github/callback`（[GitHub OAuth 与 PKCE](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)）。填入 `WG_HOSTED_GITHUB_ID`、`WG_HOSTED_GITHUB_SECRET`、`WG_HOSTED_GITHUB_USERS`（逗号分隔数字 ID）、`WG_HOSTED_ENABLED=1`、`WG_CONSOLE_ENABLED=1` 与 `WG_HOSTED_MODELS`。
  - `WG_HOSTED_MODELS` 为 1 或 2 个对象的 JSON 数组（主模型 + 可选不同来源的备用模型）。每项包含 `id`、`address`、`name`、`key`、`dailyTokens`、`priceVersion`、`inputMicrousdPerMillion`、`outputMicrousdPerMillion`（单位为每百万 Token 的百万分之一美元，例如 1 美元填 `1000000`），按需附 `reasoningEffort`。

先拉起 MySQL 并执行表结构迁移（若需从旧 SQLite 经验目录导入历史数据，请先按 [Phase 2 迁移方案](../../docs/design/WebGuideAI-Phase2-端云与经验治理提案.md#5-部署迁移与回退) 备份快照再导入）：

```bash
# 启动 MySQL 8.4（等待健康）
docker compose -f compose.yaml -f compose.mysql.yaml up -d mysql

# 在执行迁移的容器内初始化全部 Phase 2 / 3 表结构
docker compose -f compose.yaml -f compose.mysql.yaml run --rm --no-deps webguide-trials \
  node apps/api/dist/governance/migrate.js schema

# （可选）导入旧 SQLite 经验目录快照：保留原编号、有效期与停用状态，重复导入幂等
docker compose -f compose.yaml -f compose.mysql.yaml run --rm --no-deps webguide-trials \
  node apps/api/dist/governance/migrate.js import-sqlite /data/experience-snapshot.sqlite
```

随后运行上一节的 **5 层 Compose 叠加命令** 启动全栈，并检查服务与消费者日志：

```bash
docker compose -f compose.yaml -f compose.mysql.yaml -f compose.redis.yaml -f compose.hosted.yaml -f compose.console.yaml ps
docker compose -f compose.yaml -f compose.mysql.yaml -f compose.redis.yaml -f compose.hosted.yaml -f compose.console.yaml logs --tail=50 experience-worker
```

- 切换到 MySQL 后，旧版扩展仍可按原格式读写 `/api/v1/experience/lookups`（读走已发布治理目录，写进入候选池等待审核）；到达线索与早期试用记录继续由 `records` 卷的 `trials.sqlite` 兼容提供。
- **Redis 故障与积压自愈**：Redis 宕机期间，目录读自动回源 MySQL，新写入暂缓接收，已受理事件保留在 MySQL `experience_outbox`。排查积压时检查 `ready_at`、`attempts` 与 `failed_at`；故障解除后，清除需重试行的 `failed_at`，将 `attempts` 置 `0`、`lease_until` 置 `NULL`、`ready_at` 设为当前时间即可由 `experience-worker` 自动恢复消费（缓存与 Stream 均可从 MySQL 重建）。
- **本机自动化集成验证**：准备独立的 MySQL `webguide_test` 库与 Redis 15 号库（测试会清空 15 号库），按需运行：
  - `WG_TEST_MYSQL_URL=... npm test -- apps/api/tests/mysql-governance.test.ts`
  - `WG_TEST_MYSQL_URL=... WG_TEST_REDIS_URL=redis://127.0.0.1:6379/15 npm test -- apps/api/tests/redis-governance.test.ts apps/api/tests/hosted-gateway.test.ts apps/api/tests/console.test.ts`
  - 联测 Caddy 流式取消传导时，把本机 Caddy 转发到测试进程 `45117` 端口并设 `WG_TEST_CADDY_URL`，保持 `text/event-stream` 默认流式刷新（[Caddy 流式代理](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#streaming)）。
  - 目录压测脚本：切到独立 Redis 13 号库，运行 `node scripts/phase2-catalog-benchmark.mjs`（[本机基准结果](../../docs/design/ADR-002-经验目录与托管边界.md#目录基准)）。

### 发布产品主页、控制台静态站点与 Caddy 网关

1. **构建控制台静态产物（通用）**：在仓库根目录执行 `npm run build:console`，产出位于 `apps/console/dist/`。如需更新三份公开只读快照（`demo/{directory,trace,eval}.json`），请先按下方命令生成并人工核对，再重新构建。
2. **核对产品主页（通用）**：检查 [website/](../../website/) 中的 `index.html`、`styles.css`、`motion.js`、`demo.js`，确认页面展示的扩展版本与 GitHub Release ZIP 一致。
3. **同步至当前线上服务器目录**：
   - API 编排与代码位于 `/opt/webguide-trials/`；
   - 主页 4 个文件放入 `/opt/https-gateway/caddy/public/webguide/`；
   - `apps/console/dist/` 的内容放入 `/opt/https-gateway/caddy/public/webguide/console/`（部署时建议先上传指纹化 `assets/*`，再替换入口文件）；
   - 将本目录 [`webguide.caddy`](webguide.caddy) 同步到 `/opt/https-gateway/caddy/sites/webguide.caddy`。
4. **验证并热加载 Caddy**（在服务器 `/opt/https-gateway/` 执行）：

```bash
docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
```

5. **上线后抽查**：确认 `/`、`/console/`、`/console/trace`、`/console/eval`、`/healthz` 返回 `200`，响应头含控制台 CSP，缺失的 `/console/assets/missing.js` 返回 `404`，旧版 v1 与新版 v2 目录接口均正常可读。

### 升级服务与回滚

- **常规升级**：拉取目标提交进入 `deploy/trials/`，执行 5 层 Compose `up -d --build --wait`；若涉及数据库表增量变更，先执行 `migrate.js schema` 再重启应用。`webguide-trials_records` 与 `governance_mysql` 数据卷默认保留。
- **经验目录回滚**：若某次目录发布异常，无需重启容器，直接在控制台或用 `governance/admin.js rollback` 回滚到上一稳定发布编号。
- **静态站点与镜像回滚**：主页与 `/console/` 可独立恢复旧静态文件；若需回退 API 镜像甚至回到旧 SQLite，请先冻结写入、导出切换后的变更记录，再按 [Phase 2 迁移方案](../../docs/design/WebGuideAI-Phase2-端云与经验治理提案.md#5-部署迁移与回退) 与 [线上验收清单](上线验收清单.md) 中的回退点恢复。

## 怎么查数据

### 查看和调整共享经验

生产环境所有治理与维护 CLI 均编译在 `apps/api/dist/` 下，建议在服务器 `deploy/trials/` 目录通过 `docker compose exec` 执行（以下示例省略 5 层 `-f` 参数，实际执行时请带上对应 Compose 文件或在已运行的 `webguide-trials` 容器上执行）：

| 运维场景 | 容器内 / 本机命令 | 说明 |
| --- | --- | --- |
| 初始化或迁移 MySQL | `node apps/api/dist/governance/migrate.js schema` | 创建或升级全部 Phase 2 / 3 数据表（幂等） |
| 导入旧 SQLite 目录 | `node apps/api/dist/governance/migrate.js import-sqlite /data/experience-snapshot.sqlite` | 保留原编号、有效期与停用状态 |
| 查看候选与发布历史 | `node apps/api/dist/governance/admin.js candidates <站点>` 与 `... releases <站点>` | 仅走容器内 `127.0.0.1` 与 `WG_GOVERNANCE_ADMIN_TOKEN`，不暴露到公网 |
| 审核候选条目 | `node apps/api/dist/governance/admin.js review <站点> <候选ID> <approved\|rejected> "<原因>"` | 记录审核人与审计原因 |
| 发布 / 停用 / 恢复 / 回滚 | `node apps/api/dist/governance/admin.js <publish\|pause\|restore\|rollback> <站点> <目标ID> <当前世代> "<原因>"` | 乐观锁校验世代；并发冲突返回 `409` 时重查最新世代后再提交 |
| 授权 Web 控制台角色 | `node apps/api/dist/console/roles.js <GitHub数字ID> <user\|maintainer\|admin> <操作者> "<原因>"` | `maintainer` 负责审核，`admin` 负责发布/停用/回滚，每次变更留痕 |
| 导出公开目录快照 | `node apps/api/dist/console/publish-directory.js /data/directory.json <公开站点...>` | 核对脱敏字段后复制到控制台 `demo/directory.json` |
| 导入 Eval 评测报告 | `node apps/api/dist/eval/import.js /data/eval-report.json` | 校验 ≤ 512 KiB 并按内容摘要幂等入库，最近 25 份可在控制台查看 |
| 生成公开 Trace 样例 | 先跑 `npm run test:e2e -- tests/e2e/trace.spec.ts --output=tmp/trace-sample`，再执行 `node scripts/publish-trace-demo.mjs <trace-batches.json> <输出.json>` | 开发机执行；仅抽取时间轴枚举与数值字段，核对后发布到 `demo/trace.json` |

常用容器内组合示例：

```bash
# 查看某站点待审候选与当前世代
docker compose exec -T webguide-trials node apps/api/dist/governance/admin.js candidates www.openstreetmap.org
docker compose exec -T webguide-trials node apps/api/dist/governance/admin.js releases www.openstreetmap.org

# 审核通过并按当前世代发布
docker compose exec -T webguide-trials node apps/api/dist/governance/admin.js review www.openstreetmap.org <候选ID> approved "现场复验有效"
docker compose exec -T webguide-trials node apps/api/dist/governance/admin.js publish www.openstreetmap.org <候选ID> 3 "发布至在线目录"

# 登记或调整控制台角色（示例：授予维护者权限）
docker compose exec -T webguide-trials node apps/api/dist/console/roles.js 197551309 maintainer ops "开通经验审核权限"
```

> 扩展设置中的「导航诊断」使用独立 GitHub 会话开启，开启后的下一次引导才会上传阶段数据；控制台只展示当前登录账号的记录，关闭上传立即在本机生效，服务端记录保留 30 天。旧版单容器 SQLite 环境的 `experience-admin.js` 命令见文末附录。

### 保存和发布评测

在开发机或 CI 运行可复现基准（模拟基准无需模型 Key），产物包含试次结果、Git 提交版本、环境与策略：

```bash
# 1. 开发机运行基准评测（示例重复 3 轮）
npm run eval -- --suite benchmark --output tmp/eval/report.json --repeat 3

# 2. 将报告传入 API 容器后幂等入库（相同报告重复执行返回同一编号）
docker compose exec -T webguide-trials node apps/api/dist/eval/import.js /data/eval-report.json

# 3. 选取通过验收的报告生成控制台公开快照（开发机执行）
node scripts/publish-eval-demo.mjs tmp/eval/report.json tmp/eval/public.json
```

复核来源、标识与指标后，将 `tmp/eval/public.json` 复制到 `apps/console/public/demo/eval.json`，重新执行 `npm run build:console` 并同步静态站点。手工真机抽样需标注 `real-site` 并保留真实运行条件，完整口径见 [ADR-003 控制台与可复现评测](../../docs/design/ADR-003-控制台与可复现评测.md)。

## 怎么用共享经验

[安装扩展](../../README.md#安装与使用)后，首次打开会询问是否开启「共享导航经验」，之后可随时在「经验共享」中修改，旧版升级会沿用原选择。

- **经验内容与现场复核**：扩展可收发站点入口、查找词、主标题字号、同页状态路线与同站跨页路线。按站点拉取候选后，扩展都会在当前真实网页重新核对，共享数据仅含站点主机名、控件短标签、查找词、状态与页面匹配摘要。[共享状态路线](../../docs/design/WebGuideAI-经验模块设计.md#107-自动共享同页操作路线) · [共享跨页路线](../../docs/design/WebGuideAI-经验模块设计.md#109-自动共享跨页路线)
- **采用结果回报**：已采用路线核对成功或明确失配时，扩展只提交站点、路线编号与结果（同一轮引导同一路线只计一次），服务端参考最近 30 天命中/失配排序；暂停或停止未出结果时不上报。[实际采用结果](../../docs/design/WebGuideAI-经验模块设计.md#108-用实际采用结果给共享路线排序)
- **到达线索独立贡献**：已核验的同站跳转会提交起点与目标的联合摘要、目的页摘要和区域类别，下次在相同起点做同类任务时优先搜索默认区域；不再自动上传完整任务经过，也不需要手工填写试用记录。

## 附录：兼容旧版 SQLite 与早期试用记录

> 以下内容仅适用于尚未切换到 MySQL 治理的旧单容器部署（只跑 `compose.yaml`），或排查历史 `trials.sqlite` 兼容数据。生产环境已切换到 MySQL 治理目录后，日常经验维护请使用上文 `governance/admin.js` 或 `/console/` 控制台。

### 旧版单容器 SQLite 维护命令（`experience-admin.js`）

`apps/api/dist/experience-admin.js` 为兼容转发入口（实际代码位于 `apps/api/src/legacy/experience-admin.ts`），直接读取容器内 `WG_EXPERIENCE_DATABASE`（`experience.sqlite`）与 `WG_TRIAL_DATABASE`（`trials.sqlite`）：

```bash
docker compose exec -T webguide-trials node apps/api/dist/experience-admin.js list www.openstreetmap.org
```

| 子命令 | 用途 |
| --- | --- |
| `list <站点>` | 查看该站点 SQLite 条目、状态与近 30 天命中/失配（按失配数降序，同查找摘要多目的页显示「冲突」） |
| `show <编号>` | 按完整编号查看控件标签、操作步骤或到达线索 |
| `pause <编号> "<原因>"` | 停止分发该条目，保留内容和原因，重复贡献不会解除停用 |
| `resume <编号>` | 复验后恢复分发并重算有效期（文字线索仍需通过冲突检查） |

- 早期单容器更新采用 `docker compose up -d --build --wait` 并保留 `webguide-trials_records` 卷；`2026-12-11` 历史更新前快照保留于 `/opt/webguide-trials/.rollouts/state-routes-20261211/backup/`，旧镜像标记为 `webguide-trials:before-state-routes-20261211`。

### 查阅早期试用记录（`node:sqlite`）

排查旧版 `/api/v1/trial-records` 历史数据时，可在 `deploy/trials/` 目录执行以下只读查询，查看最近 20 条记录（`progress` 为自动进度，`feedback` 为手工反馈）：

```bash
docker compose exec -T webguide-trials node --input-type=module - <<'JS'
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(process.env.WG_TRIAL_DATABASE, { readOnly: true });
const rows = db.prepare(`
  SELECT COALESCE(p.id, r.id) AS id, MAX(COALESCE(p.updated_at, ''), COALESCE(r.received_at, '')) AS updated_at,
    p.payload AS progress, r.payload AS feedback
  FROM trial_progress p FULL OUTER JOIN trial_records r ON p.id = r.id
  ORDER BY updated_at DESC LIMIT 20
`).all();
for (const row of rows) console.log({ id: row.id, updatedAt: row.updated_at,
  progress: row.progress && JSON.parse(row.progress), feedback: row.feedback && JSON.parse(row.feedback) });
db.close();
JS
```
