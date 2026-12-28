# WebGuide AI 架构决策记录（ADR 总索引）

> 更新于 2026-12-28 · 对应版本：**v0.1.0**

本目录汇总 WebGuide AI 从 Phase 1 到 `v0.1.0` 全部 **4 篇架构决策记录（ADR）**。每篇 ADR 均明确记录**“选了什么、为什么这么选、放弃了什么备选方案与代价”**，并附带真实落地源码与测试证据。

| 编号与主题 | 选了什么 | 为什么这么选 | 放弃了什么（与代价） | 全文与验证证据 |
| --- | --- | --- | --- | --- |
| **ADR-001**<br>会话协调与现场核验 | ① Monorepo 拆为纯协议包 `@webguide/shared` + 模型包 `@webguide/model-client` + 3 个应用；<br>② 扩展端采用单一会话协调器 + 四层代次令牌防竞态；<br>③ 浮窗 URL 不带密钥，改用扩展内部登记 + `MessageSender` 校验；<br>④ 对证据封闭的终点启用零模型确定性核验。 | 防止异步换页导致旧回复错画到新页面；堵死恶意网页读取 iframe URL 窃取浮窗控制权的漏洞；避免用户明明已到达目标却在最后一步被大模型误判。 | 放弃“把全部复用代码混进一个包”与“URL 拼 Token”的省事方案；代价是构建前需先编译共享包，且本地零模型收尾只接管结构封闭场景，模糊任务仍交由模型推理。 | [阅读 ADR-001](../design/ADR-001-会话协调与现场核验.md)<br>[session.ts](../../apps/extension/src/guide/session.ts) · [window-dock.ts](../../apps/extension/src/guide/window-dock.ts)<br>[session.test.ts](../../apps/extension/src/guide/__tests__/session.test.ts) |
| **ADR-002**<br>经验目录与托管边界 | ① 后端存储升级为 MySQL 8.4 规范化表；<br>② 单机 `noeviction` Redis 7.4 同时承担单调世代目录缓存、先检后写滑动窗口限流与 Outbox 事件流；<br>③ 保留默认自带 Key 直连，补充基于双层 PKCE GitHub OAuth、三态熔断与固定锁序防死锁账本的邀请制 SSE 托管网关。 | 单台小内存云主机既要抗高并发目录读取，又要保证事务一致性与防刷；同时解决无 Key 试用门槛与解压扩展 ID 不固定的 OAuth 难题。实测 4,000 并发读将 MySQL 查询从 4,000 次降至 75 次（P95 10.76 ms）。 | 放弃继续沿用单文件 SQLite（不利于多进程并发写入与审计）和 `chrome.identity`（依赖固定商店 ID）；代价是应用层需显式维护 Redis 字节预算与 64/56 MiB 滞回背压。 | [阅读 ADR-002](../design/ADR-002-经验目录与托管边界.md)<br>[catalog.ts](../../apps/api/src/governance/catalog.ts) · [directory-cache.ts](../../apps/api/src/governance/directory-cache.ts) · [metering.ts](../../apps/api/src/hosted/metering.ts)<br>[redis-governance.test.ts](../../apps/api/tests/redis-governance.test.ts) |
| **ADR-003**<br>控制台与可复现评测 | ① `/console/` 公开演示读取构建校验过的静态 JSON 快照（物理零 DB 查询）；<br>② 控制台采用 HttpOnly Cookie + 实时 RBAC + 同源 Origin + 无状态 CSRF 三层防护，Caddy 边缘重写隔离内网 CLI；<br>③ 端云 Trace 仅传脱敏枚举；<br>④ Harness Eval 将“扩展自报完成”与“独立 DOM 真值”解耦。 | 公开展示绝不拖垮单机数据库或泄露隐私；打破大模型评测“自己给自己判满分”的自证陷阱，30 次固定基准达成 24/24 完成、6/6 反例 0 误收尾。 | 放弃匿名访客直连 MySQL 只读视图与用模型自判当评测真值；代价是公开演示快照需显式导出发布，且离线基准不能替代真实网站抽样。 | [阅读 ADR-003](../design/ADR-003-控制台与可复现评测.md)<br>[console/routes.ts](../../apps/api/src/console/routes.ts) · [run-eval.mjs](../../scripts/run-eval.mjs)<br>[console.test.ts](../../apps/api/tests/console.test.ts) |
| **ADR-004**<br>候选与发布目录分离（含自动治理演进） | 扩展提交的经验先进入候选池，经人工审核或满足多源防刷条件的自动晋升后，由发布流程按 `expectedGeneration` 乐观锁写入不可变发布快照；失效时可按高失配阈值自动熔断或人工一键回滚。 | 网页随时会改版，未经核验或单来源刷票的经验不能直接推送给全体用户；每次发布留痕到具体版本，出问题可精准追责并安全回滚。 | 放弃“用户一提交立即全员可见”的即时共享方案（传播未经核验线索风险过高）；也放弃“100% 依赖人工逐条审核”（后续在 `v0.1.0` 补齐防刷自动晋升，同时对高危破坏性操作强制拦截回归人工）。 | [阅读 ADR-004](ADR-004-候选与发布目录分离.md)<br>[catalog.ts](../../apps/api/src/governance/catalog.ts) · [auto-governance.ts](../../apps/api/src/governance/auto-governance.ts)<br>[mysql-governance.test.ts](../../apps/api/tests/mysql-governance.test.ts) |

---

> **目录说明**：`ADR-001`–`ADR-003` 原文随 Phase 1–3 设计提案存放在 `docs/design/` 以保持历史引用不断链；`ADR-004` 存放在本目录，本页作为全仓库统一的 ADR 总入口。
