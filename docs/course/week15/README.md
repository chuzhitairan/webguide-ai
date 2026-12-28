# WebGuide AI · 详细设计、部署拓扑与迭代计划（第 15 周）

> 课堂讲解日期：2026-12-25（第 7 课） · 已对齐当前生产版本：**[v0.1.0](https://github.com/chuzhitairan/webguide-ai/releases/tag/v0.1.0)**
>
> **快捷入口**：[概要设计](../week14/README.md) · [API 契约](../week14/API契约.md) · [验收计划（T01–T07）](验收计划.md) · [测试报告与实测结果](../测试报告.md) · [设计与迭代评审记录](../设计与迭代评审记录.md)

**WebGuide AI 是一款帮新手在真实网页上一步步完成操作的浏览器扩展。** 用户只需要用自然语言说出目标，扩展就在当前界面用蓝框标出下一步控件；点击仍然由用户亲自完成，扩展在每次界面变化后重新观察网页，并按确定性规则核对任务是否真正达成。

> **典型场景**：同学第一次用 GitHub 参与小组开发，想给项目提一个问题（Issue）。虽然已经打开仓库首页，但满屏英文按钮不知道从哪一步开始。

| 用户做了什么 | 页面和扩展会如何配合 |
| --- | --- |
| 输入「帮我打开新建 Issue 的页面」 | 扩展识别当前仓库结构，用蓝框标出顶部的 **Issues** 标签 |
| 用户亲自点击 **Issues** 进入列表 | 扩展观察到页面变化，蓝框自动移到右侧的 **New issue** 按钮 |
| 用户点击 **New issue** 进入填写表单 | 扩展确认已经进入真正的问题填写页，随后自动收尾，把标题和正文交给用户填写 |

在这个过程中，**看到按钮**只是中间步骤，**真正进入填写页**才是终点——所以扩展绝不能靠模型凭感觉猜“已完成”，必须在用户每次操作后重新查验真实 DOM。

---

## 一、核心构件详细设计：扩展怎样判断下一步？

为了避免把所有逻辑塞进一个难以维护的大函数（早期 `session.ts` 曾膨胀到 730 行），我们在 Phase 1 把引导核心拆成了四个职责单一、可独立测试的构件，并由统一的**代次令牌（Generation / Revision）**防止异步换页导致的旧回复错画问题：

```mermaid
flowchart LR
    A["1. 读取当前网页<br/>（首读 <= 40 高价值节点）"] --> B{"2. 本地/共享经验<br/>能否直接定位？"}
    B -->|"能（先现场复核）"| D["4. 校验控件归属与唯一性"]
    B -->|"不能 / 页面已改版"| C["3. 调用模型选候选或补看<br/>（受 12次/3次/45秒 预算约束）"]
    C --> D
    D -->|"唯一匹配且合法"| E["5. 屏外自动滚动并画蓝框"]
    D -->|"存在同名歧义或证据不足"| F["局部补看或向用户澄清"]
    E --> G["6. 用户点击后重读核验<br/>成功则沉淀新经验"]
    classDef good fill:#dcfce7,stroke:#15803d,color:#14532d
    class E,G good
```

### 四个核心构件的职责边界与源码入口

| 构件名称 | 源码路径 | 核心输入 | 内部处理与输出边界 |
| --- | --- | --- | --- |
| **会话协调器** | [session.ts](../../../apps/extension/src/guide/session.ts) | 用户目标、DOM 变化事件、暂停/停止信号 | 保有唯一推进权；一旦用户换页、点击或中止，立刻递增代次并触发 `AbortController`，彻底丢弃旧页面迟到的模型回复。 |
| **四层经验召回** | [session-recall.ts](../../../apps/extension/src/guide/session-recall.ts) | 当前站点、目标、可见控件、已发布经验 | 每次调模型前按「跨页接续 → 同页/跨页多步路线 → 字号设置 → 具名入口与查找词」依次检查；只有现场复验通过才直接命中，否则立即回退给模型。 |
| **模型回合控制** | [model-round.ts](../../../apps/extension/src/guide/model-round.ts) | 轻快照、局部补看结果、剩余预算 | 严格执行任务级（12 次）与回合级（3 次 / 45 秒）双层预算；模型返回非法控件编号时自动组装纠错提示并触发本地补看重试一次。 |
| **确定性终点核验** | [completion.ts](../../../apps/extension/src/guide/completion.ts)<br>[completion-proof.ts](../../../apps/extension/src/page/completion-proof.ts) | 目标意图与实时 DOM 证据 | 区分「找到入口 / 到达界面 / 设置生效 / 用户确认」四类终点条件；绝不把列表里的同名标题或刚展开的菜单误判为任务完成。 |

### 为什么必须坚持“在真实网页上复核”？（同名按钮与复用边界案例）

以设计工具模拟页为例：用户选中了名为 **Pricing Card** 的价格卡片，输入「帮我找这张卡片的导出入口」。此时界面上同时存在**两个名字一模一样的 `Export settings` 按钮**：

| 按钮所在区域 | 点击后实际作用 | 扩展应如何处理 |
| --- | --- | --- |
| 顶部页面工具栏 | 导出整张设计稿（范围错误） | **禁止高亮**，即使它排在页面最前面 |
| 右侧 Pricing Card 属性栏 | 仅导出当前选中的价格卡片（目标正确） | 先核对属性栏标题确实是 `Pricing Card`，若按钮在屏外则自动滚动该属性栏并**只高亮这一个按钮** |

当用户下次从 `Draft Cover` 切换到另一张卡片 `Pricing Card` 时，扩展复用的不是死板的屏幕坐标，而是 **“选中图层 → 同名属性栏 → 导出入口”** 的结构化关系：
- **安全复用**：同一对象再次出现且入口唯一，现场复核通过后直接高亮，**省去全部模型请求（0 次调用）**；
- **安全拦截**：如果属性栏里突然多出一个同名按钮，或者属性栏显示的还是旧对象名称，扩展立刻放弃直接复用、拒绝误报完成，并转回模型重新判断。

---

## 二、两轮迭代计划与验收标准（M1 / M2）

围绕上述核心风险，我们将期末验收拆分为两个递进的迭代里程碑（完整执行步骤见 [验收计划](验收计划.md)，最新自动化实测结论见 [测试报告](../测试报告.md)）：

### 里程碑 M1：首次使用，能否在干扰下指对入口？（12 月 25 日 ～ 12 月 31 日）
- **关联故事**：[#13 从当前页开始](https://github.com/chuzhitairan/webguide-ai/issues/13) · [#17 高亮下一步](https://github.com/chuzhitairan/webguide-ai/issues/17) · [#18 核对找到入口](https://github.com/chuzhitairan/webguide-ai/issues/18) · [#22 停止或切换目标](https://github.com/chuzhitairan/webguide-ai/issues/22)
- **验收要点（T01–T03）**：关闭经验，在存在页面级同名干扰按钮的情况下，验证扩展能否精准滚动并高亮右侧属性栏的正确入口；用户点击后蓝框 1 秒内撤下且全程不越权代点；模型等待期间点停止或换页，迟到的旧回复绝不画到新页面上。

### 里程碑 M2：重复与跨端使用，能否省去调用且防坏经验污染？（1 月 1 日 ～ 1 月 7 日）
- **关联故事**：[#25 经验开关](https://github.com/chuzhitairan/webguide-ai/issues/25) · [#27 提炼候选](https://github.com/chuzhitairan/webguide-ai/issues/27) · [#29 对照验证](https://github.com/chuzhitairan/webguide-ai/issues/29) · [#31 审核发布](https://github.com/chuzhitairan/webguide-ai/issues/31) · [#32 停用回滚](https://github.com/chuzhitairan/webguide-ai/issues/32)
- **验收要点（T04–T07）**：开启经验后，同任务重复执行模型调用由 **2 次降至 0 次**；人为制造同名歧义或页面对象变更两类反例时，**误报完成率为 0%**；隔离库验证跨浏览器共享发布权限（发布前另一端不可见、发布后可见、回滚后失效条目不再下发）。

---

## 三、如何证明引导真的有效？（独立 DOM 真值评测）

自动化评测（[eval-evidence.ts](../../../tests/e2e/eval-evidence.ts)）把 **“真实页面上蓝框落在了哪里”** 与 **“扩展自己是否宣称完成”** 彻底分开判定——哪怕扩展自报「已完成」，只要实际蓝框指错了对象就判为严重失败（误收尾）。

以下为 **2026-12-28 在 `v0.1.0`（提交 `853fd35`）上最新复跑的 3 轮固定基准核心配对数据**（完整 30 试次明细见 [测试报告](../测试报告.md#二2026-12-28-v010-harness-eval-基准明细3-轮--10-试次)）：

| 固定模拟页测试场景（每项重复 3 轮） | 每次模型调用数 | 首次高亮耗时中位数 | 独立页面真值核验 |
| --- | :---: | :---: | :---: |
| `design-export`（关闭经验，基线对照） | 2 次 | 361 ms | **3 / 3 指对完成** |
| `design-export`（同一对象复用已学经验） | **0 次** | **283 ms** | **3 / 3 指对完成** |
| `ambiguous-export`（反例：同属性栏双同名按钮） | 1 次 | 未高亮 | **0 / 3 误报完成** |
| `stale-experience`（反例：属性栏已切换其他对象） | 1 次 | 未高亮 | **0 / 3 误报完成** |

> **诚实口径**：离线基准使用固定模型回复来剥离网络抖动，因此 361 ms → 283 ms 主要反映本地扩展执行时间；真实联网环境下省去 2 次大模型请求可节省数秒等待与全部 Token 消耗（线上 Edge 实测单次托管引导耗时 774 ms）。

---

## 四、生产部署拓扑（运行在腾讯云上海节点）

项目已部署至**腾讯云上海轻量应用服务器（Ubuntu 26.04 LTS · 4 vCPU / 4 GiB / 70 GiB SSD）**，以 5 层 Docker Compose 编排运行全栈服务，并通过 GitHub Actions 实现按改动路径自动构建与滚动部署：

```mermaid
flowchart LR
    subgraph PC["用户桌面浏览器（Chrome / Edge）"]
        Ext["WebGuide AI MV3 扩展 v0.1.0"]
        Page["用户正在浏览的真实网页"]
        Ext <-->|"局部 DOM 观察 / 蓝框高亮 / 现场核验"| Page
    end

    subgraph Cloud["腾讯云上海服务器 · Docker 隔离编排（webguide.chuzhitairan.com）"]
        Web["Caddy 反向代理与 TLS 网关<br/>托管官网 /、/privacy、/console/（含严格 CSP）"]
        API["Fastify API 容器<br/>（192 MiB · 0.40 CPU）"]
        Worker["独立后台 Worker<br/>（128 MiB · 0.15 CPU）"]
        DB[("MySQL 8.4<br/>（768 MiB · 仅内网可达）")]
        Redis[("Redis 7.4 noeviction<br/>（192 MiB · 仅内网可达）")]

        Web -->|"Docker 桥接网"| API
        API <-->|"governance 隔离内网"| DB
        API <-->|"governance 隔离内网"| Redis
        Worker <-->|"governance 隔离内网"| DB
        Worker <-->|"governance 隔离内网"| Redis
    end

    Ext -->|"HTTPS：经验目录 / 托管 SSE / 脱敏 Trace"| Web
    Ext -->|"默认：个人 API Key 直连"| AI["17 家第三方模型服务"]
    API -->|"邀请制托管模式"| AI
```

- **安全与资源隔离**：MySQL 与 Redis 全部挂在 `internal: true` 的 `governance` 内网中，宿主机不暴露任何数据库端口；4 个核心容器均设硬内存与 CPU 上限，整机仍保有充沛余量。
- **双渠道静态官网与隐私政策**：主站由腾讯云 Caddy 托管（`https://webguide.chuzhitairan.com/`），同时通过 GitHub Actions 自动同步发布全球可达的 GitHub Pages（`https://chuzhitairan.github.io/webguide-ai/`）以保障浏览器应用商店审核访问。
- 详细部署命令与线上复验记录：[生产部署指南](../../../deploy/trials/README.md) · [上线验收清单](../../../deploy/trials/上线验收清单.md)。
