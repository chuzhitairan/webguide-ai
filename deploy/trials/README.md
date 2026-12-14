# 共享导航经验服务

扩展直接调用用户选择的模型。共享经验由 WebGuide 的服务保存、去重和分发。

## 怎么用共享经验

[安装扩展](../../README.md#安装与使用)后，开发版首次打开会询问是否开启「共享导航经验」。以后可在「经验共享」中修改，旧版的共享选择会沿用。

扩展可以收发页面入口、查找词和经过核验的操作路线。按站点从目录取出候选后，扩展在当前网页重新核对。共享内容包括站点、控件短名称、查找词、状态和匹配页面用的摘要。[共享状态路线](../../docs/design/WebGuideAI-经验模块设计.md#107-自动共享同页操作路线) · [共享跨页路线](../../docs/design/WebGuideAI-经验模块设计.md#109-自动共享跨页路线)

扩展会直接提交经验核验结果。已采用的路线核对成功或明确失配时，提交站点、路线编号和结果。同一轮引导对同一路线只计一次。服务器参考最近 30 天的命中和失配排序。暂停或停止没有结果时不会提交。[实际采用结果](../../docs/design/WebGuideAI-经验模块设计.md#108-用实际采用结果给共享路线排序)

已核验的同站跳转也可独立贡献查找线索。扩展提交起点与目标的联合摘要、目的页摘要和区域类别。下次在相同起点做同类任务，扩展可在默认区域优先查找。开发版不再自动上传完整任务经过，也不需要手工填写试用记录。

## 怎么部署

统一启用 Phase 2 与 Phase 3 时，从[线上启用清单](上线验收清单.md)开始，依次核对备份、目录迁移、OAuth、公开演示和同机资源。

### 验证 MySQL 经验治理

2A 的 MySQL 存储使用额外的 Compose 文件，现有发布版继续由当前配置运行。先在测试环境配置 `WG_GOVERNANCE_DB_PASSWORD` 并运行 `docker compose -f compose.yaml -f compose.mysql.yaml up -d mysql`。MySQL 使用独立的数据卷、网络和容器限额。

在执行迁移的容器内配置 `WG_GOVERNANCE_DB_URL`，其中密码按 URL 编码。用 SQLite 备份快照导入，恢复和正式切换先按 [Phase 2 迁移方案](../../docs/design/WebGuideAI-Phase2-端云与经验治理提案.md#5-部署迁移与回退)核对。

```shell
node apps/api/dist/governance/migrate.js schema
node apps/api/dist/governance/migrate.js import-sqlite /data/experience-snapshot.sqlite
```

目录导入保留编号、有效期和停用状态。重复导入相同快照保留同一个发布编号。旧文字线索、使用统计和试用记录继续从原 `trials.sqlite` 兼容存储读取。切换到 MySQL 后，旧扩展仍按原格式读取目录、提交经验和核验。贡献会进入候选池，发布审核决定哪些条目可用。旧格式的统计可供维护者查阅，在线目录采用已发布的顺序。

环境中的 `WG_GOVERNANCE_ADMIN_ACTOR` 和 `WG_GOVERNANCE_ADMIN_TOKEN` 启用维护接口。用 `docker compose exec webguide-trials node apps/api/dist/governance/admin.js --help` 查看候选、审核、发布、停用和回滚的命令，管理接口只走容器内部。并发发布返回 409 时，重新查当前世代和变更内容。

专项 MySQL 测试使用独立的 `webguide_test` 库，设置 `WG_TEST_MYSQL_URL` 后运行 `npm test -- apps/api/tests/mysql-governance.test.ts`。普通单测沿用 SQLite 和内存；遇到 MySQL 未配置时，该文件会跳过。

### 验证 Redis 和事件消费者

运行上面的 MySQL 迁移，创建每日核验统计表。按 `.env.example` 配置 Redis 密码及连接地址。随后用三层 Compose 配置构建和启动。API 与消费者共用镜像，消费者只连接数据库私网。只有确认 API 的外部流量经过 Caddy 时，才启用这一层设置的单跳代理信任。

```shell
docker compose -f compose.yaml -f compose.mysql.yaml -f compose.redis.yaml up -d --build
docker compose -f compose.yaml -f compose.mysql.yaml -f compose.redis.yaml logs experience-worker
```

Redis 故障时，目录回源 MySQL，新贡献和版本核验暂缓接收，已接受的事件留在 MySQL。排查长期积压时，检查 `experience_outbox` 的 `ready_at`、`attempts` 和 `failed_at`。故障解除后，对要恢复的事件清除 `failed_at`，将 `attempts` 置零、`lease_until` 置空，并把 `ready_at` 设为当前时间。缓存和流都可由 MySQL 恢复。

Redis 集成测试需要上面的 MySQL 测试库及独立 Redis 的 15 号测试库，例如 `WG_TEST_REDIS_URL=redis://127.0.0.1:6379/15`。运行 `npm test -- apps/api/tests/redis-governance.test.ts`。该测试会清空测试用 Redis 库。

目录基准使用同一类本机测试库，Redis 切到独立实例的 13 号库。构建 API 并执行迁移后，配置两个服务地址并运行 `node scripts/phase2-catalog-benchmark.mjs`。脚本用合成数据写入 MySQL 测试库，并清空所选 Redis 测试库。[本机结果](../../docs/design/ADR-002-经验目录与托管边界.md#目录基准)

### 验证邀请制托管

托管默认关闭。使用独立的 GitHub OAuth App，回调地址填 `https://webguide.chuzhitairan.com/api/v2/auth/github/callback`。将 OAuth App 的 Client ID、Secret 和获邀账号的数字 ID 配到 `.env`。使用测试账号检查登录、退出和权限，日额度按模型控制台的实际费率设定。[GitHub 回调与 PKCE](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)

`WG_HOSTED_MODELS` 是一或两个对象的 JSON 数组。先填常用模型，需要降级时再填另一接口来源的备用模型。每项填 `id`、`address`、`name`、`key`、`dailyTokens`、`priceVersion`、`inputMicrousdPerMillion`、`outputMicrousdPerMillion`，需要时可加 `reasoningEffort`。费率用每百万 Token 的百万分之一美元，例如每百万 Token 收 1 美元时填写 `1000000`。

执行 MySQL 迁移后，把 `compose.hosted.yaml` 加在 MySQL、Redis 配置后面，再设置 `WG_HOSTED_ENABLED=1`。API 继续沿用 Redis 层设定的容器配额。构建和小规模联调完成后，再决定是否启用线上配置。

```shell
docker compose -f compose.yaml -f compose.mysql.yaml -f compose.redis.yaml -f compose.hosted.yaml up -d --build
```

专项回归在本机使用同一类 MySQL 与 Redis 测试库，通过模拟的 GitHub 和模型上游核对授权与费用，通过真实 HTTP 连接核对浏览器停止后的取消。运行 `npm test -- apps/api/tests/hosted-gateway.test.ts`。

联测反向代理时，将本机 Caddy 的测试路由转发到测试进程的 `45117` 端口，设置 `WG_TEST_CADDY_URL=http://127.0.0.1:<代理端口>` 再运行同一专项。保持 `text/event-stream` 默认刷新行为，客户端断开时 Caddy 会把取消传给服务。[Caddy 流式代理](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#streaming)

### 更新当前线上服务

部署目录是 `/opt/webguide-trials/`。服务容器和 Caddy 在同一个 Docker 网络 `https-gateway_default` 中，Caddy 按域名把 HTTPS 请求转给服务。更新代码后进入服务器的 `deploy/trials/` 目录运行。

```bash
docker compose up -d --build --wait
docker compose ps
```

更新时保留 `webguide-trials_records` 数据卷。共享目录在 `experience.sqlite`。文字线索、使用结果和旧版试用记录沿用 `trials.sqlite`。`.env.example` 里的 `WG_TRIAL_NODE_IMAGE` 用于选择构建镜像。

发布开发版前，先上线服务并同步 [Caddy 站点配置](webguide.caddy)。网关需将 `GET /api/v1/experience/arrival-hint` 和 `POST /api/v1/experience/evidence` 都转到经验服务。旧版通过 `/api/v1/trial-records` 继续兼容，历史数据沿用原表。

2026-12-11 更新前的 SQLite 快照和服务源码保存在服务器的 `/opt/webguide-trials/.rollouts/state-routes-20261211/backup/`，旧镜像标记为 `webguide-trials:before-state-routes-20261211`。这次数据库变更新增了结果表和索引。需要回退应用时恢复旧镜像和源码，继续挂载现有数据卷，保留更新后的记录。

### 发布产品主页

主页源码在[网站目录](../../website/)，包含 HTML、CSS 和两个 JavaScript 模块。先确认页面写的版本和 GitHub Release 的 ZIP 一致，再把这四个文件放入服务器的 `/opt/https-gateway/caddy/public/webguide/`。浏览器可以通过 [WebGuide AI 主页](https://webguide.chuzhitairan.com/)访问。

把[站点配置](webguide.caddy)放到 `/opt/https-gateway/caddy/sites/webguide.caddy`。Caddy 直接提供主页和静态文件，将经验接口和旧版兼容接口转给后端。`/healthz` 用于健康检查。

在 `/opt/https-gateway/` 执行验证和热加载。

```bash
docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
```

更新后打开主页，滚过三个演示案例，再点下载确认 ZIP 版本。用 `/healthz` 和共享经验接口确认网关仍能处理访问。

### 构建并验证控制台

在仓库根目录执行 `npm run build:console`。将 `apps/console/dist/` 的内容放进 Caddy 静态目录下的 `webguide/console/`。先验证 `/console/`、`/console/trace`、`/console/eval` 可直达，缺失的 `/console/assets/missing.js` 返回 404。公开目录快照可用服务容器中的 `node apps/api/dist/console/publish-directory.js /data/directory.json <公开站点>` 生成。核对快照后才复制到 `webguide/console/demo/directory.json`。

Web 登录沿用托管 OAuth 的 Client ID 和 Secret。执行 MySQL 迁移，在已有 MySQL、Redis 配置后追加 `compose.console.yaml` 并设置 `WG_CONSOLE_ENABLED=1`。用容器内的 `node apps/api/dist/console/roles.js <GitHub 数字 ID> <user|maintainer|admin> <操作者> <原因>` 登记账号和角色。审核使用 `maintainer`，发布、停用与回滚使用 `admin`。同一人可通过维护命令授予所需角色，每次变更会留痕。

扩展设置中的「导航诊断」由用户通过独立 GitHub 会话开启。下一次引导才上传阶段，控制台只显示当前账号的记录。关闭上传立即在本机生效，已上传的阶段按 30 天保留。想重新制作公开样例，运行 `npm run test:e2e -- tests/e2e/trace.spec.ts --output=tmp/trace-sample`。将该试次的 `trace-batches.json` 交给 `node scripts/publish-trace-demo.mjs <批次文件> <输出 JSON>`。脚本只复制时间轴的枚举与数值字段，生成后核对再发布到 `demo/trace.json`。

### 保存和发布评测

在开发机或 CI 上运行基准。产物包含用例结果、版本、环境与策略。最近的 25 份内部档案可从控制台的 Harness Eval 打开。先执行 MySQL 迁移，再在配置了 `WG_GOVERNANCE_DB_URL` 的容器里运行导入命令。相同报告重复执行得到同一编号。

```shell
# 开发机
npm run eval -- --suite benchmark --output tmp/eval/report.json --repeat 3
# API 容器，报告已放到 /data/eval-report.json
node apps/api/dist/eval/import.js /data/eval-report.json
```

选择通过的报告后，在开发机运行 `node scripts/publish-eval-demo.mjs tmp/eval/report.json tmp/eval/public.json`。复核来源、标识和指标后，把输出复制到 `apps/console/public/demo/eval.json` 再构建。手工抽样需用 `real-site` 标记并保留实际运行条件。模拟基准无需模型 Key。[评测口径](../../docs/design/ADR-003-控制台与可复现评测.md)

## 怎么查数据

### 查看和调整共享经验

在经验服务的 `deploy/trials/` 目录运行。列表会同时显示目录经验和文字线索，并把近期失配较多的条目放在前面。

```bash
docker compose exec -T webguide-trials node apps/api/dist/experience-admin.js list www.openstreetmap.org
```

替换上面这条命令中 `experience-admin.js` 后面的部分即可执行其他操作。

| 子命令 | 用途 |
| --- | --- |
| `list <站点>` | 查看该站点条目、当前状态和最近 30 天的命中与失配。不同目的页共用同一查找摘要时，相关的可用线索显示为「冲突」。 |
| `show <编号>` | 按完整编号查看控件标签、操作步骤或查找线索。 |
| `pause <编号> "控件已改版，待复验"` | 停止分发该条目，保留内容、编号和原因。重复贡献不会解除停用。 |
| `resume <编号>` | 复验后解除停用，并重新计算有效期。恢复的文字线索仍须通过同组线索的冲突检查。 |

服务端立即更新分发结果。扩展在下一次成功同步时更新目录缓存，离线时已有缓存最多使用 24 小时。停用条目保留供维护者复验，不占每站 30 条可分发经验的名额。服务器收到新的核验结果时，按天清理超过 30 天的使用统计。此清理只涉及 `trial_experience_outcomes`。

命令通过容器内的 `WG_EXPERIENCE_DATABASE` 和 `WG_TRIAL_DATABASE` 读取现有数据库。用本地开发环境测试时，先构建服务，再用同一命令打开本地测试库。

### 查阅早期试用记录

排查旧版时，可在服务器的 `deploy/trials/` 目录执行以下命令，查看最近的 20 条旧记录。`progress` 是自动更新的进度，`feedback` 是用户主动填写的实际结果。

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

重复提交同一编号和内容只存一条。服务器通过 HTTPS 接收记录，读取数据用服务器上的 SQLite。复盘时先对照同类目标的成功和卡住记录，找出需要独立复验的候选经验。
