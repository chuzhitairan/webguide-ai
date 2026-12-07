# 组内试用记录

试用记录帮助小组看出引导经常停在哪个阶段，以及模型调用了几次。组员开启一次自动记录就可以照常试用，遇到特别有价值的卡点再补充说明。

## 组员怎么开启

1. 按[组内试用说明](../../README.md#试用新引导)安装扩展。首次打开 WebGuide 卡片会弹出记录说明。勾选「我同意自动分享上述试用记录」并点击「同意并开启」。浏览器会记住选择。也可以选「暂不开启」，以后在「组内试用」重新选择。
2. 照常用自己的模型 API 密钥开始引导。扩展会自动记录进度，包括暂停、完成和手动停止。
3. 有具体反馈时，点「补充结果或卡点」，核对能分享的任务描述，选择实际结果，再提交。要停止自动收集，点「关闭自动记录」。

自动记录包含任务原文、起始域名、模型看到的页面标题和部分控件名称、模型判断、实际引导提示、用户点击的控件及相对用时。每条试次最多保留最近 48 个事件。同一个编号只保留最新进度。试用记录不包含模型 API 密钥、网站 Cookie、表单输入值或网页截图。补充表单可记录实际结果，使用同一个记录编号。

排查时，用同一试次里的 `call` 把模型请求和高亮结果对上。模型事件里的 `request` 记录耗时，以及成功、超时、格式不符或取消等结果。取消时还能看出是点击、换页、切换标签页还是停止引导。`highlight` 事件记录高亮是否画出，以及控件找不到、不可用、被遮挡、所属区域未核实或页面已变化等原因。之前的记录仍可读取，新字段从新版扩展产生的记录开始出现。

## 怎么用共享搜索经验

v0.0.9 默认开启本机和共享经验。普通网站可以自动积累和共享入口、查找词和标题字号设置。共享条目包括主机名和重新定位所需的短标签、短词或字号，不包含网页完整地址、同页定位摘要或试用日志。扩展按当前主机名拉取目录，再用页面证据核对。可在「模型设置」关闭「共享导航经验（试验）」。开启试用记录分享时，查找词的 `experience` 事件仍记录 `received`、`used`、`matched`。[服务器经验存储设计](../../docs/design/WebGuideAI-经验模块设计.md#10-组内共享的服务器存储)

v0.0.8 仍可用原来的开关共享 Python 官网发布页的查找词。第 55 至 66 号试用 Issue 使用各自正文指定的版本。

## 怎么部署

服务在 `https-gateway_default` 网络内运行。将仓库放在 `/opt/webguide-trials/`，从 `deploy/trials/` 执行以下操作。

```bash
docker compose up -d --build --wait
```

更新时保留 `webguide-trials_records` 数据卷。试用记录和共享经验分别存在 `trials.sqlite` 和 `experience.sqlite`。服务器对写入请求限制大小和频率。可通过 `.env` 选择 Node 镜像来源。

在 `/opt/https-gateway/caddy/sites/webguide.caddy` 的站点块中加入以下路由，保留已有的 `/healthz`。

```caddyfile
@trialRecord {
    path /api/v1/trial-records
    method POST
}
handle @trialRecord {
    reverse_proxy webguide-trials:43130
}

@sharedLookup {
    path /api/v1/experience/lookups
    method GET POST
}
handle @sharedLookup {
    reverse_proxy webguide-trials:43130
}
```

在 `/opt/https-gateway/` 执行验证和热加载。

```bash
docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
```

## 怎么查数据

在服务器的 `deploy/trials/` 目录执行以下命令，查看最近的 20 条记录。`progress` 是自动更新的进度，`feedback` 是组员主动填写的实际结果。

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
