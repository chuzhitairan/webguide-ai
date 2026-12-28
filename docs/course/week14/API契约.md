# WebGuide AI · 共享经验与端云 API 契约

> 更新于 2026-12-28 · 对应版本：**[v0.1.0](https://github.com/chuzhitairan/webguide-ai/releases/tag/v0.1.0)** · [概要设计总览](README.md) · [治理路由源码](../../../apps/api/src/governance/routes.ts) · [托管路由源码](../../../apps/api/src/hosted/routes.ts) · [控制台路由源码](../../../apps/api/src/console/routes.ts)

本契约定义 WebGuide AI 服务端对外暴露的核心 HTTP JSON 接口。自 `v0.1.0` 起，扩展与服务端已全面收敛至 **`/api/v2/*`** 规范契约（早期过渡用的 `/api/v1/experience/lookups` 兼容接口已在 [PR #93](https://github.com/chuzhitairan/webguide-ai/pull/93) 正式下线，当前仅保留匿名跨页到达线索接口 `/api/v1/experience/arrival-hint`）。所有接口统一使用 JSON 交换数据，业务错误统一返回 `{ "error": "原因说明" }`，调用方结合 HTTP 状态码执行降级或重试。

---

## 一、共享经验公开接口（扩展调用）

### 1. 读取站点已发布目录

- **路径**：`GET /api/v2/experience/catalog?site=docs.python.org`
- **作用**：扩展在目标网站启动引导前拉取该站点当前正式生效的共享经验清单（热读命中 Redis Lua 单调世代缓存，零 MySQL 查询）。

| 参数 | 位置 | 必填 | 格式说明 |
| --- | --- | :---: | --- |
| `site` | Query 参数 | 是 | 浏览器当前页面的主机名（如 `github.com`、`docs.python.org`），需符合合法域名格式 |

**成功响应（`200 OK`）**：返回站点名、单调递增的目录世代号 `generation`、当前发布编号 `releaseId`（尚无发布时为 `null`）以及有效条目数组 `entries`。每条经验携带 `id`、`versionId`、`expiresAt`（Unix 毫秒时间戳）与对应类型的结构化导航字段。

```json
{
  "site": "docs.python.org",
  "generation": 0,
  "releaseId": null,
  "entries": []
}
```

| 状态码 | 含义与客户端处理策略 |
| :---: | --- |
| `400` | `site` 参数缺失或格式不合法，检查参数后修正。 |
| `503` | 治理服务暂不可用；扩展直接静默降级为普通实时模型引导，不阻塞用户任务。 |

---

### 2. 提交经验候选

- **路径**：`POST /api/v2/experience/candidates`
- **请求头**：`Content-Type: application/json`，可选携带匿名安装标识 `X-WebGuide-Install-Id`（供服务端做多源防刷哈希去重，不落明文）。
- **请求体上限**：`8 KiB`。

以下以「入口经验（`entrance`）」为例说明字段含义：`kind` 指定经验类型（支持入口 `entrance`、站内查找 `search`、主标题字号 `fontSize`、同页多步状态路线 `interaction` 及跨页多跳路线 `navigation`），`site` 是站点主机名，`subjectRole` 是目标对象类别，`panel` 与 `control` 分别记录所在区域与目标控件的角色和短标签（不含任何网页正文或用户隐私）。完整校验器见 [shared-lookup.ts](../../../packages/shared/src/shared-lookup.ts)。

```json
{
  "kind": "entrance",
  "site": "github.com",
  "subjectRole": "repository",
  "panel": { "role": "navigation", "label": "Repository" },
  "control": { "role": "link", "label": "Issues" }
}
```

**成功响应（`202 Accepted`）**：返回经验逻辑编号 `id`、候选编号 `candidateId` 与当前状态 `status`（`pending` / `approved` / `rejected` / `expired`）。
- 首次提交返回 `pending`；重复提交完全相同的版本内容会幂等返回已有候选编号与状态；
- 若服务端已开启防刷自动治理（生产 `WG_AUTO_GOVERNANCE_ENABLED=1`），无害条目集齐 3 个独立来源后会自动晋升发布并返回 `approved`；凡命中高危动作规则的条目仍强制保持 `pending` 等待人工审核。

| 状态码 | 含义与客户端处理策略 |
| :---: | --- |
| `400` | 站点、经验类型或必填字段不符合共享 Schema 校验。 |
| `413` | 请求体超过 `8 KiB` 上限，拒绝接收。 |
| `429` | 触发 Redis 双层滑动窗口限流（全局或单来源超频），或该站点待审候选池已达 100 条上限；若返回 `Retry-After` 响应头，客户端按提示秒数延后重试。 |
| `503` | 治理服务或缓存通道暂不可用，稍后重试，不影响前台引导。 |

---

### 3. 版本化分发凭据与核验结果上报

为防止客户端伪造命中或失配统计，采用 **“先领一次性凭据 → 现场核验后再带凭据回传”** 的两步闭环：

| 接口 | 核心入参 | 返回与安全约束 |
| --- | --- | --- |
| `POST /api/v2/experience/distributions` | `site`、采用条目的 `id` / `versionId` 与匿名安装标识 | `201 Created`，颁发绑在当前安装与条目版本上的短期一次性 `token` |
| `POST /api/v2/experience/outcomes` | 上一步领取的 `token`、现场核验结论（`hit` 或 `mismatch`） | `202 Accepted`，经 Transactional Outbox 异步汇总至近 30 天日统计；重复提交同一凭据幂等防重放，高失配触发自动熔断 |

---

## 二、控制台治理、托管网关与诊断接口速查

除上述面向所有扩展实例的共享经验接口外，系统其余两类核心边界接口如下：

| 接口分组 | 典型端点 | 鉴权与安全边界 | 源码入口 |
| --- | --- | --- | --- |
| **Web 控制台治理与评测**<br>（需 `maintainer` / `admin` 角色） | `GET /api/v2/console/experience/sites`<br>`POST /api/v2/console/experience/candidates/:id/review`<br>`POST /api/v2/console/experience/releases/publish`<br>`POST /api/v2/console/experience/releases/rollback`<br>`GET /api/v2/console/eval/runs` | `__Host-wg-console` HttpOnly Cookie + 实时 RBAC 校验 + 写操作强制校验同源 `Origin` 与无状态 `X-WebGuide-CSRF` 令牌；发布/回滚必须携带 `expectedGeneration` 乐观锁（冲突返回 `409`）。 | [console/routes.ts](../../../apps/api/src/console/routes.ts) |
| **邀请制托管 AI 网关与诊断**<br>（白名单 GitHub OAuth） | `POST /api/v2/auth/github/begin` & `exchange`<br>`GET /api/v2/auth/github/callback`<br>`POST /api/v2/guide/stream`（SSE `text/event-stream`）<br>`POST /api/v2/traces/batches` | 双层 PKCE 登录防截胡；单回调配合 3 枚 `__Host-` Cookie 隔离三条登录流；SSE 断连即时级联取消上游模型；Token 账本先预留后退差结算；Trace 按 `(githubId, requestId)` 强校验归属。 | [hosted/routes.ts](../../../apps/api/src/hosted/routes.ts) |

---

## 三、接口契约自动化验证

上述全部接口的正常路径、参数校验、限流 `429`、并发乐观锁 `409`、权限越界 `401/403` 及断连取消行为均已纳入自动化集成测试，可在隔离 MySQL + Redis 环境一键复验：
- [mysql-governance.test.ts](../../../apps/api/tests/mysql-governance.test.ts)（候选、审核、并发发布、回滚与防刷自动晋升）
- [redis-governance.test.ts](../../../apps/api/tests/redis-governance.test.ts)（世代缓存、限流、滞回背压与缓存失效）
- [hosted-gateway.test.ts](../../../apps/api/tests/hosted-gateway.test.ts)（双层 PKCE、SSE 断连取消、并发闸门与熔断降级）
- [console.test.ts](../../../apps/api/tests/console.test.ts)（角色边界、CSRF 防护、Eval 入库与 Trace 归属校验）
