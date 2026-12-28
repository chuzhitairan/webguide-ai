# WebGuide AI 项目文档中心

> 更新于 2026-12-27 · 当前发布基线：**v0.1.0**（Phase 1–3 全栈能力、自动治理闭环与商店上架合规均已落地）。
>
> **快捷入口**　[项目首页](../README.md) · [系统架构与源码导读](ARCHITECTURE.md) · [安装与使用](../README.md#安装与使用) · [产品主页](https://webguide.chuzhitairan.com/) · [隐私政策](https://webguide.chuzhitairan.com/privacy) · [控制台公开演示](https://webguide.chuzhitairan.com/console/)

WebGuide AI 让用户用自然语言在真实网页上获得实时高亮引导，全程由用户自己点击操作，再由扩展重新观察 DOM 并用确定性规则核验终点。本页汇总 **v0.1.0 当前基线**、**按角色的阅读路径**、**完整文档导航**以及**真正待完成的后续工作**。

---

## 1. 当前系统基线（v0.1.0）

Phase 1（引导可靠性）、Phase 2（MySQL/Redis 经验治理与邀请制托管）与 Phase 3（控制台与可复现评测）均已落地并上线，各核心模块现状如下：

| 模块 | 当前已交付与验证的能力 | 核心依据与入口 |
| --- | --- | --- |
| **引导 Harness 与现场核验** | 自然语言目标理解、首读快照（≤40 节点）+ 批量按需补看、屏外自动滚动定位、双层请求预算（任务 12 次 / 单轮 3 次 & 45 秒）、17 个模型预设与可选联网开页；收尾前在浏览器内按入口／到达／设置生效／展开四类条件做确定性 DOM 核验；公开浮窗经内部一次性凭据与 `documentId` 登记防伪造。 | [ADR-001](design/ADR-001-会话协调与现场核验.md) · [导航 Harness 设计](design/WebGuideAI-导航-Harness-设计.md) |
| **本机与共享经验学习** | 自动从已核验操作沉淀入口、查找词、标题字号设置、同页多步状态路线（已在 OpenStreetMap 实测零模型请求复现三步切换底图）与同站跨页多跳路线（已在 W3C 与独立试用库复验）；支持目标改述复用，复用失败时自动回退普通模型引导。 | [经验模块设计](design/WebGuideAI-经验模块设计.md) · [真实站点验证](design/导航Harness-真实站点验证-2026-11-23.md) |
| **MySQL / Redis 经验治理** | 扩展贡献统一进入候选池，支持维护者审核、发布管理员带 `expectedGeneration` 乐观锁发布／回滚，以及多源防刷自动晋升与 7 天高失配自动熔断（生产已启用 `WG_AUTO_GOVERNANCE_ENABLED=1`）；热读走 Redis Lua 单调世代缓存 + Single-Flight（100/1,000 站点 4,000 并发读将 MySQL 查询降至 75 / 516 次，P95 降至 10.76 / 40.12 ms）；写入口前置 Redis ZSET 滑动窗口限流；独立 Worker 经 Transactional Outbox + Redis Streams 异步汇总 30 天命中／失配统计并自愈。 | [ADR-002](design/ADR-002-经验目录与托管边界.md) · [Phase 2 提案](design/WebGuideAI-Phase2-端云与经验治理提案.md) |
| **邀请制托管 AI 网关** | 默认保留自带 Key 直连（密钥仅存当前浏览器会话）；获邀账号可通过双层 PKCE GitHub OAuth 登录托管模式，经服务端脱敏与防提示注入、复杂度路由、三态半开熔断、原子预留结算账本与 SSE 推流。线上 Edge 实测 **774 ms** 完成引导，返回响应头后主动中止 **568 ms** 即时取消上游。 | [ADR-002](design/ADR-002-经验目录与托管边界.md) · [上线验收清单](../deploy/trials/上线验收清单.md) |
| **控制台与可复现评测** | `/console/` 提供经验治理工作台、Agent Trace 阶段甘特图与 Harness Eval 配对对比；公网演示读取构建校验过的静态快照，物理零数据库查询。30 次固定基准试次达成 **24/24 正例完成、6/6 反例 0 误收尾**，导出任务复用经验将模型调用从 2 次降至 0 次。 | [ADR-003](design/ADR-003-控制台与可复现评测.md) · [Phase 3 提案](design/WebGuideAI-Phase3-控制台与评测提案.md) |
| **生产部署与隔离运维** | 单机分层 Docker Compose 部署（MySQL 768 MiB + Redis 192 MiB `noeviction` + API 192 MiB + Worker 128 MiB），生产存储已全面收敛至 MySQL + Redis（无 SQLite）；前置 Caddy 负责 TLS、官网 `/`、隐私政策 `/privacy`、控制台 `/console/` + CSP；上线验收全链路 200，主机仍余约 2 GiB 内存，配合 GitHub Actions 按路径自动部署与 N/N-1 滚动回退。 | [部署与运维指南](../deploy/trials/README.md) · [上线验收清单](../deploy/trials/上线验收清单.md) |

---

## 2. 按角色推荐阅读路径

不同读者进入仓库的目的不同，按以下路线可最快获取所需信息：

- **新手／新协作者（约 15 分钟上手）**：
  1. [项目首页](../README.md) —— 30 秒看清产品定位、全栈架构图与 5 分钟本机跑通命令；
  2. [系统架构与源码导读](ARCHITECTURE.md) —— 理解包依赖、10 个核心术语、5 条端到端源码链路与 4 道安全边界；
  3. [浏览器回归地图](../tests/e2e/README.md) —— 了解如何用 Playwright 隔离浏览器定位和复现问题；
  4. [项目经验索引](experience/README.md) —— 避开前人踩过的坑，遵守既定协作与扩展约定。
- **面试官／技术评审（约 5 分钟看全栈亮点）**：
  1. [项目首页核心亮点与实测数据](../README.md#核心亮点与实测数据) —— 速览压测、Eval 与生产实测数字；
  2. [系统架构与源码导读](ARCHITECTURE.md) —— 查看 Monorepo 边界、防幻觉核验、Redis Lua 世代缓存、防死锁账本与 SSE 断连取消设计；
  3. 三篇架构决策记录：[ADR-001](design/ADR-001-会话协调与现场核验.md) · [ADR-002](design/ADR-002-经验目录与托管边界.md) · [ADR-003](design/ADR-003-控制台与可复现评测.md)；
  4. 直接打开 [线上控制台公开演示](https://webguide.chuzhitairan.com/console/) 查看治理目录、Trace 瀑布流与 Eval 配对报表。
- **运维／部署人员**：
  1. [部署与运维指南](../deploy/trials/README.md) —— 分层 Compose、MySQL 迁移、Redis/Outbox 排障、控制台发布与 Eval 导入命令；
  2. [Phase 2/3 线上验收清单](../deploy/trials/上线验收清单.md) —— 生产切换实录、容器配额、凭据与回退点核对；
  3. [Caddy 站点配置](../deploy/trials/webguide.caddy) —— 查看公网路由、路径重写、SSE 代理与 CSP 策略。
- **课程教师／助教检查**：
  1. [课程展示与期末答辩总览](course/README.md) —— 速览 8 类核心交付物、历次课堂展示与现场演示准备；
  2. [现行需求基线 SRS v1.0](requirements/WebGuideAI-SRS-v1.0.md)、[需求变更记录（DC01–DC10）](requirements/需求变更记录.md) 与 **[23 条故事全链追溯矩阵（终版）](course/追溯矩阵-终版.md)**；
  3. [分析模型索引](../models/README.md)、[全部 4 篇 ADR 总索引](adr/README.md)、[测试报告](course/测试报告.md)、[设计与迭代评审记录](course/设计与迭代评审记录.md) 与 [《AI 使用报告》（正式版）](course/AI使用报告.md)。

---

## 3. 文档目录导航

| 目录 / 文档 | 里面有什么 |
| --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | **推荐首读**：Monorepo 分层、10 个术语大白话、5 条端到端源码链路、4 道安全与隐私防线 |
| [design/README.md](design/README.md) | 全部 21 份设计文档与 3 篇 ADR 的分类清单（明确区分“当前生效 / 阶段提案 / 实测记录 / 历史归档”） |
| [requirements/README.md](requirements/README.md) | 全部 18 份需求文档的分类清单（明确区分现行 SRS v1.0 与早期固定教程归档） |
| [experience/README.md](experience/README.md) | 沉淀的长期协作偏好、浏览器扩展踩坑结论与演示制作经验（助手每次开工必读） |
| [course/README.md](course/README.md) | 软件工程课程设计按周检查表、时间表、课堂演示材料与团队／AI 使用台账 |
| [../deploy/trials/README.md](../deploy/trials/README.md) | 服务器部署、数据库迁移、共享经验维护与数据查询命令手册 |
| [../tests/e2e/README.md](../tests/e2e/README.md) | Playwright 隔离浏览器回归测试地图与单文件运行方式 |
| [../research/README.md](../research/README.md) | 项目初期对 9 个开源网页引导／浏览器 Agent 仓库的源码调研笔记与版本清单 |

---

## 接下来的计划

Phase 1–3 核心架构与上线已全部收官，当前剩余事项聚焦于**生产抽查**与**常规维护**：

1. **扩大真实 OAuth 账号抽查（唯一未勾验收项）**：使用普通用户（`user`）和经验维护者（`maintainer`）账号在生产环境复查控制台权限边界，并在桌面 Chrome 上再完整验证一次托管授权闭环（见 [上线验收清单](../deploy/trials/上线验收清单.md)）。
2. **持续维护预览版与共享经验目录**：收集实际使用中的引导失配与站点改版反馈；维护者借助控制台或服务端工具定期复验高失配／冲突条目，决定停用、恢复或将共性规则固化进 Harness。涉及共享经验协议变更时，严格遵守「先更新经验服务与网关 → 再发布扩展包并同步官网」的发布顺序。
3. **沿用统一口径维护对照与评测基线**：暂停无序新增真实站点任务，后续改动以 `npm run check`、`npm run test:e2e` 与 `npm run eval` 为常规门禁，并保持“实际到达、扩展收尾、首次高亮耗时、模型请求数、经验命中”一致口径。罕见目标改述、个别同名状态分歧与局部截图引导继续按需评估，暂不急于合入主线。
