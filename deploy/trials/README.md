# 共享导航经验服务

扩展直接调用用户选择的模型。共享经验由 WebGuide 的服务保存、去重和分发。

## 怎么用共享经验

[安装扩展](../../README.md#安装与使用)后，开发版首次打开会询问是否开启「共享导航经验」。以后可在「经验共享」中修改，旧版的共享选择会沿用。

扩展可以收发页面入口、查找词和经过核验的操作路线。按站点从目录取出候选后，扩展在当前网页重新核对。共享内容包括站点、控件短名称、查找词、状态和匹配页面用的摘要。[共享状态路线](../../docs/design/WebGuideAI-经验模块设计.md#107-自动共享同页操作路线) · [共享跨页路线](../../docs/design/WebGuideAI-经验模块设计.md#109-自动共享跨页路线)

扩展会直接提交经验核验结果。已采用的路线核对成功或明确失配时，提交站点、路线编号和结果。同一轮引导对同一路线只计一次。服务器参考最近 30 天的命中和失配排序。暂停或停止没有结果时不会提交。[实际采用结果](../../docs/design/WebGuideAI-经验模块设计.md#108-用实际采用结果给共享路线排序)

已核验的同站跳转也可独立贡献查找线索。扩展提交起点与目标的联合摘要、目的页摘要和区域类别。下次在相同起点做同类任务，扩展可在默认区域优先查找。开发版不再自动上传完整任务经过，也不需要手工填写试用记录。

## 怎么部署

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
