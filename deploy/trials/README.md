# 组内试用记录

试用记录帮助小组看出引导经常卡在哪一步，以及用户实际有没有完成任务。扩展在每次提交前展示可分享的内容。试用者可以改写任务和反馈，删掉项目名、账号等私人信息，也可以将站点域名留空。

## 组员怎么提交

1. 加载带试用记录功能的开发版扩展，用自己的模型 API 密钥完成一次引导。
2. 点「记录本次试用」，核对任务和起始站点，选择实际结果。卡住时可以写一句出现问题的界面或操作。
3. 填写组长发的组内试用码，点「提交试用记录」。看到记录编号就表示服务器已保存。

每条记录包含任务、起始站点域名、引导停留的状态、模型调用次数、是否曾启用经验、用户选择的结果和反馈。模型报告完成与用户确认完成分开保存。扩展仅在点击提交后发送表单中的字段，密钥、页面内容、完整网址和对话留在各自原有的流程内。

## 怎么部署

服务在 `https-gateway_default` 网络内运行。将仓库放在 `/opt/webguide-trials/`，从 `deploy/trials/` 执行以下操作。

```bash
umask 077
printf 'WG_TRIAL_TOKEN=%s\n' "$(openssl rand -hex 24)" > .env
docker compose up -d --build --wait
```

首次部署生成试用码。更新时保留同一个 `.env` 和 `webguide-trials_records` 数据卷。试用码由组长私下发给组员。

在 `/opt/https-gateway/caddy/sites/webguide.caddy` 的站点块中加入以下路由，保留已有的 `/healthz`。

```caddyfile
@trialRecord {
    path /api/v1/trial-records
    method POST
}
handle @trialRecord {
    reverse_proxy webguide-trials:43130
}
```

在 `/opt/https-gateway/` 执行验证和热加载。

```bash
docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
```

## 怎么查数据

在服务器的 `deploy/trials/` 目录执行以下命令，查看最近的 20 条记录。结果里的 `payload` 包含用户核对过的字段。

```bash
docker compose exec -T webguide-trials node --input-type=module - <<'JS'
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(process.env.WG_TRIAL_DATABASE, { readOnly: true });
const rows = db.prepare('SELECT received_at, payload FROM trial_records ORDER BY received_at DESC LIMIT 20').all();
for (const row of rows) console.log({ receivedAt: row.received_at, ...JSON.parse(row.payload) });
db.close();
JS
```

重复提交同一编号和内容只存一条。服务器通过 HTTPS 接收记录，读取数据用服务器上的 SQLite。复盘时先对照同类目标的成功和卡住记录，找出需要独立复验的候选经验。
