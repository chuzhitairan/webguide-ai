# WebGuide AI · 第 14 周概要设计

2026-12-18 · 第 6 课讲解稿 · 对照 v0.0.12 实现

WebGuide AI 在网页上用蓝框提示下一步。用户亲自点击，扩展核对页面结果。已核验的操作可以贡献为经验，经审核和发布后供其他用户复用。

[上周类图、状态图和顺序图](../week12/README.md) · [追溯矩阵 v1](../week12/追溯矩阵-v1.md) · [API 契约](API契约.md) · [架构决策 ADR](../../adr/ADR-004-候选与发布目录分离.md)

## 架构 · 3 分钟

```mermaid
flowchart LR
    EXT["浏览器扩展<br/>观察网页、显示蓝框、核对结果"]
    CON["Web 控制台<br/>审核经验、发布目录、查看评测"]
    API["WebGuide API<br/>经验治理、登录、可选托管引导"]
    MODEL["外部模型服务"]
    DB[("MySQL<br/>经验、版本和发布记录")]
    REDIS[("Redis<br/>目录缓存、限流和消息队列")]
    WORKER["后台消费者<br/>同步目录、汇总核验结果"]
    EXT -->|"默认直连"| MODEL
    EXT -->|"读目录、交候选"| API
    CON -->|"审核、发布"| API
    API -->|"邀请制托管"| MODEL
    API --> DB
    API --> REDIS
    WORKER --> DB
    WORKER --> REDIS
```

采用**浏览器端与服务端分层**。扩展负责页面观察和完成核对，一台 API 服务负责经验、权限和托管，后台消费者独立处理核验统计。团队用同一套数据和协议维护系统，部署在一台服务器上。评估过把治理、登录和托管拆成独立微服务，独立部署的收益有限，跨服务调用、部署和故障排查会增加日常工作。[系统架构与源码](../../ARCHITECTURE.md)

## 数据库 · 2 分钟

图中 `PK` 是本表主键，`FK` 是引用另一张表的外键。连线两端用乌鸦脚标记数量关系。

```mermaid
erDiagram
    direction LR
    experience_sites ||--o{ governed_experiences : "包含"
    governed_experiences ||--o{ governed_versions : "保存版本"

    experience_sites {
        string site PK "站点主机名"
        int generation "目录世代"
        string current_release "当前发布编号"
    }
    governed_experiences {
        string id PK "经验编号"
        string site FK "所属站点"
        string kind "经验类型"
    }
    governed_versions {
        string id PK "版本编号"
        string experience_id FK "所属经验"
        json payload "本版本的经验内容"
    }
```

**站点 → 经验 → 版本**。同一站点可以有多条经验，同一经验可以有多个版本。提交后，`experience_candidates` 记录待审核的版本。发布时，`catalog_releases` 记录本次发布，`catalog_release_entries` 固定本次发布包含的版本。扩展读取当前发布，找到目标后还要在当前网页核对。[数据库建表源码](../../../apps/api/src/governance/schema.ts) · [提交和发布逻辑](../../../apps/api/src/governance/catalog.ts)

## 接口 · 2 分钟

这里展开现行服务提供的两个 v2 API。v0.0.12 扩展仍通过 v1 兼容入口访问同一候选池和发布目录。

| 操作 | 输入 | 成功响应 | 常见错误 |
| --- | --- | --- | --- |
| 提交候选 `POST /api/v2/experience/candidates` | 站点和已核验的经验结构 | `202`，经验编号、候选编号、审核状态 | `400` 格式错误，`429` 限流或站点候选池已满 |
| 读取目录 `GET /api/v2/experience/catalog` | `site`，例如 `docs.python.org` | `200`，站点、世代号、发布编号和有效条目 | `400` 站点格式错误，`503` 服务暂不可用 |

**三类边界** · 用户在扩展和控制台操作。扩展通过 HTTP 贡献、查询经验，服务通过 HTTPS 接入 GitHub OAuth 和托管模型。API 内部通过代码调用目录模块，由目录模块处理数据库事务。[字段、请求示例和错误响应](API契约.md)

## 评审 · 1 分钟

**ADR** · 选了候选池和发布目录分离。提交者可以贡献经验，审核和发布后才进入共享目录。放弃提交后直接覆盖当前目录的办法，保留每次发布使用的版本，给核对和回滚留出依据。[完整决策](../../adr/ADR-004-候选与发布目录分离.md)

<details>
<summary>主讲提示与备答</summary>

开场可以这样说：“我们用一条经验从贡献到复用的流程，讲清浏览器、后台和数据库分别负责什么。”讲架构时先指扩展，再指 API、MySQL 和 Redis。切到数据图后用一句话串起来：“浏览器提交时拿到候选编号，之后读的是站点当前发布的目录。”

- **为什么 Redis 和 MySQL 都要保留？** MySQL 保存可追溯的版本和发布历史。Redis 缓存经常读的目录，也承担限流和消息传递。缓存丢失后，目录可从 MySQL 重建。
- **同一条经验重复提交会怎样？** 相同版本复用已有候选编号，接口返回该候选的当前状态。发布仍由管理员执行。
- **两位管理员同时发布会怎样？** 发布时带上自己刚读到的世代号。先提交的人推进世代，后提交的人收到 `409`，刷新目录后再确认。
- **架构对应哪条需求？** 贡献经验对应 `NAV-FR18 / NAV-UC18`，发布对应 `NAV-FR19 / NAV-UC19`。[追溯矩阵](../week12/追溯矩阵-v1.md)

</details>

<details>
<summary>课前检查与课后定稿</summary>

开场可直接打开上周三类模型、模型源码和追溯矩阵。需求分析规约的教师确认记录待核对，纸质或 Issue 评论均可。概要设计待本课评审，根据课堂反馈定稿，确认后再提交合并。按课程排期，第 7 课复查截止为 12 月 24 日 24:00。[课程时间表](../课程任务与时间节点.md#第-6-课讲解与检查)

</details>
