# 共享经验 API 契约

以下是服务端公开的 v2 HTTP 契约，请求与响应使用 JSON。控制台审核、发布与回滚走独立的管理接口，由登录后的角色决定权限。[概要设计](README.md) · [路由源码](../../../apps/api/src/governance/routes.ts)

v0.0.12 扩展使用 v1 兼容入口。`GET /api/v1/experience/lookups?site=docs.python.org&version=2` 返回 `version`、`site` 和 `entries`，其中 `version` 指协议版本。`POST /api/v1/experience/lookups` 接受相同的经验结构，成功时返回 `200` 和经验 `id`。两条兼容接口复用当前发布目录和候选池。[扩展调用](../../../apps/extension/src/guide/shared-lookups.ts) · [v1 路由](../../../apps/api/src/legacy/experience-routes.ts)

## 读取已发布目录

`GET /api/v2/experience/catalog?site=docs.python.org`

| 输入 | 位置 | 格式 |
| --- | --- | --- |
| `site` | 查询参数，必填 | 浏览器报告的主机名，如 `docs.python.org` |

成功返回 `200 OK`。`site` 是查询站点，`generation` 是当前目录世代号，`releaseId` 是当前发布编号或 `null`，`entries` 是仍有效的已发布条目。每条经验带 `id`、`versionId`、`expiresAt`（Unix 毫秒）以及该类型的业务字段。合法站点尚无发布时，返回世代 `0`、`null` 和空列表。

```json
{
  "site": "docs.python.org",
  "generation": 0,
  "releaseId": null,
  "entries": []
}
```

| 响应 | 原因与调用方处理 |
| --- | --- |
| `400` | 站点格式无效。检查 `site` 参数。 |
| `503` | 治理服务暂不可用。扩展可以继续普通模型引导。 |

## 提交经验候选

`POST /api/v2/experience/candidates`，请求头 `Content-Type: application/json`。请求体上限为 8 KiB。

下面用「入口经验」示例。`kind` 指定经验类型，`site` 是站点主机名，`subjectRole` 描述目标对象类型。`panel` 和 `control` 各提供 `role` 与 `label`，用来缩小面板范围和定位控件；`intents` 是该类型可选的意图词组。其它类型由同一校验器定义，涵盖搜索线索、字号设置、同页操作和跨页导航。[请求类型与校验](../../../packages/shared/src/shared-lookup.ts)

```json
{
  "kind": "entrance",
  "site": "github.com",
  "subjectRole": "repository",
  "panel": { "role": "navigation", "label": "Repository" },
  "control": { "role": "link", "label": "Issues" }
}
```

成功返回 `202 Accepted`。`id` 是经验编号，`candidateId` 是候选编号，`status` 可能为 `pending`、`approved`、`rejected` 或 `expired`。首次提交得到 `pending`。重复提交同一版本时，返回已有候选的编号和状态。管理员发布后，版本才会进入上面的目录接口。

| 响应 | 原因与调用方处理 |
| --- | --- |
| `400` | 站点、经验类型或字段不符合约定。修正请求。 |
| `413` | 超过请求体大小上限。检查提交内容。 |
| `429` | 请求过多，或该站点的待审候选已满。延后提交，响应如有 `Retry-After` 则按其提示等待。 |
| `503` | 治理服务暂不可用。稍后重试，当前引导可以继续。 |

业务错误以 `{ "error": "说明文字" }` 返回，调用方用 HTTP 状态码判断下一步。以上示例用于说明契约，课堂上可通过现有测试验证提交与发布流程。[治理集成测试](../../../apps/api/tests/mysql-governance.test.ts)
