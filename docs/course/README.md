# WebGuide AI · 软件工程课程设计与期末答辩总览

> 更新于 2026-12-28 · 软件基线：**[v0.1.0](https://github.com/chuzhitairan/webguide-ai/releases/tag/v0.1.0)** · 需求基线：**[SRS v1.0](https://github.com/chuzhitairan/webguide-ai/releases/tag/v1.0)** · 仓库封存截止：**2027-01-08 12:00**
>
> **线上体验**：[产品主页](https://webguide.chuzhitairan.com/) · [在线控制台公开演示](https://webguide.chuzhitairan.com/console/) · [项目技术基线](../README.md) · [系统架构导读](../ARCHITECTURE.md)

本页按课程期末评分标准（完整文档链 25 分 + 现场演示 25 分 + 答辩问答 10 分）集中组织本组全部可核查交付物、历次课堂记录以及答辩现场走查入口。

---

## 一、期末文档链快速核对索引（对应评分标准 8 类资料 + 留痕）

| 评分检查项 | 仓库直达入口 | 当前状态 |
| --- | --- | --- |
| **1. 调研材料** | [需求调研报告](week10/调研报告.md) · [发起人体验记录](week10/发起人体验记录.md) · [9 个开源项目调研](../../research/README.md) | ✅ 已入库 |
| **2. 用户故事 Issue（`story` 标签）** | [23 条用户故事 GitHub Issues](https://github.com/chuzhitairan/webguide-ai/labels/story) · [故事清单文档](week11/用户故事.md) | ✅ 20 功能 + 3 非功能共 23 条 |
| **3. SRS v1.0 Release** | [SRS v1.0 GitHub Release](https://github.com/chuzhitairan/webguide-ai/releases/tag/v1.0) · [SRS v1.0 正文](../requirements/WebGuideAI-SRS-v1.0.md) | ✅ 已发布 Release |
| **4. 分析模型源文件** | [模型总览与 .mmd/.puml/.drawio 源码](../../models/README.md) · [25 张 CRC 职责卡](../../models/CRC职责卡.md) | ✅ 用例/类/状态/顺序/活动图齐全 |
| **5. 全链前后可追溯（23 条全通）** | **[全链追溯矩阵（终版）](追溯矩阵-终版.md)** · [历史矩阵 v1](week12/追溯矩阵-v1.md) | ✅ 23/23 故事贯通需求→模型→代码/PR→测试 |
| **6. 设计文档与 ADR** | [概要设计](week14/README.md) · [API 契约](week14/API契约.md) · [详细设计](week15/README.md) · **[全部 4 篇 ADR 总索引](../adr/README.md)** | ✅ 选型、理由、放弃方案与代码对齐 |
| **7. 部署图与生产运维** | [部署拓扑图（腾讯云）](week15/README.md#四生产部署拓扑运行在腾讯云上海节点) · [生产部署指南](../../deploy/trials/README.md) · [上线验收清单](../../deploy/trials/上线验收清单.md) | ✅ 线上运行中，全链路 HTTPS 200 |
| **8. 测试计划、测试报告与 CI** | [验收测试计划（T01–T07）](week15/验收计划.md) · **[测试报告与覆盖率声明](测试报告.md)** · [CI Actions](https://github.com/chuzhitairan/webguide-ai/actions/workflows/check.yml) | ✅ Vitest 248/248 · E2E 141/141 · Eval 30/30 |
| **9. 评审单、需求变更与迭代回顾** | **[设计与迭代评审记录](设计与迭代评审记录.md)** · [需求变更记录（DC01–DC10）](../requirements/需求变更记录.md) · [全部 13 个版本 Release](https://github.com/chuzhitairan/webguide-ai/releases) | ✅ 含 2 轮完整迭代与基线稳定性声明 |
| **10. 正式《AI 使用报告》与过程台账** | **[《AI 使用报告》（正式版）](AI使用报告.md)** · [团队与过程台账](week10/团队与过程台账.md) | ✅ 工具/比例/人工关卡/4 个真实修改案例 |
| **11. 期末答辩演示包与问答准备** | **[答辩 PPTX](final-defense/WebGuideAI-期末答辩.pptx)** · **[高清 PDF](final-defense/WebGuideAI-期末答辩.pdf)** · [12 分钟主讲脚本](final-defense/主讲讲稿与实操清单.md) · [8 分钟问答与全员小抄](final-defense/答辩问答与全员小抄.md) | ✅ 10 页图文精排 + 5 人分工小抄 |

---

## 二、历次课堂展示与阶段材料

| 周次 | 核心议题 | 课堂展示与讲稿 | 对应阶段产出 |
| --- | --- | --- | --- |
| 第 9 周 · 立项 | 为什么选择复杂网页实时引导与 GitHub 协作场景？ | [选题 Issue #1](https://github.com/chuzhitairan/webguide-ai/issues/1) | [调研计划](week10/调研计划.md) · [仓库配置记录](week10/仓库配置与提交清单.md) |
| 第 10 周 · 调研 | 新手对照文字/截图教程操作时为什么依然卡住？ | [演示 PDF](week10/presentation/WebGuideAI-调研与初步需求-2026-11-20.pdf) · [PPT 与讲稿源码](week10/presentation/README.md) | [调研报告](week10/调研报告.md) · [14 条初稿故事](week10/用户故事.md) |
| 第 11 周 · 需求 | “找到入口”和“真正进入页面”如何分别核对验收？ | [第 11 周需求评审](week11/README.md) · [历史评审 PPT](https://github.com/chuzhitairan/webguide-ai/tree/7601224462a4b6c4a205df63cc101fb7fa786609/docs/course/week10/presentation/week11) | [23 条故事](week11/用户故事.md) · [验收口径](week11/验收与证据.md) · [SRS v1.0](../requirements/WebGuideAI-SRS-v1.0.md) |
| 第 12–13 周 · 分析建模 | 一次引导涉及哪些核心类、状态转换与异常恢复路径？ | [第 12 周分析模型汇总](week12/README.md) · [第 13 周投屏页](https://github.com/chuzhitairan/webguide-ai/blob/cfcfa23d577d80ccaaa2d50ac563b7cb69074017/docs/course/week10/presentation/week13/README.md) | [UML 模型与源码](../../models/README.md) · [追溯矩阵 v1](week12/追溯矩阵-v1.md) |
| 第 14 周 · 概要设计 | 一位用户积累的经验如何安全地分享给全员？ | [概要设计页](week14/README.md) | [API 契约](week14/API契约.md) · [ADR-004](../adr/ADR-004-候选与发布目录分离.md) |
| 第 15 周 · 详细设计 | 如何避免指错同名按钮，重复使用时又如何省去调用？ | [详细设计与部署图](week15/README.md) | [验收计划（T01–T07）](week15/验收计划.md) · [测试报告](测试报告.md) |

---

## 三、答辩「小组一问」与现场演示速查表

期末答辩共 **20 分钟**（12 分钟现场演示 + 8 分钟问答），老师会从以下 3 道固定题中抽 1 题作答：

| 固定必考方向 | 现场打开的文档与代码入口 | 核心要点 |
| --- | --- | --- |
| **1. ADR 架构取舍** | [ADR 总索引](../adr/README.md)（重点讲 [ADR-002](../design/ADR-002-经验目录与托管边界.md) 或 [ADR-004](../adr/ADR-004-候选与发布目录分离.md)） | 清晰答出“选了什么、为什么这么选、放弃了什么方案与代价”，并结合 4,000 并发压测或乐观锁 `409` 测试佐证。 |
| **2. 追溯链现场走查** | [全链追溯矩阵（终版）](追溯矩阵-终版.md#二答辩现场示范走查路径可直接按序点击) | 按预设的 3 条示范路径（`#18` 同名入口、`#19` PR 到达、`#31` 经验发布）直接从 Issue 一路点开 SRS、UML 图、源码 PR 与 E2E 测试。 |
| **3. AI 产出审核证据** | [《AI 使用报告》第四节](AI使用报告.md#四真实修改或拒绝-ai-产出的具体案例) | 现场展示真实修改/拒绝案例：否决统一代调服务（DC03）、拍板清理 SQLite 与废弃 v1 兼容（PR #93/#98）、推动防刷自动治理（PR #103）。 |

---

## 四、2027-01-08 12:00 封存前剩余事项

- [x] 补齐 23 条故事五环终版追溯矩阵、正式《AI 使用报告》、最新 `v0.1.0`《测试报告》、《设计与迭代评审记录》、全量 4 篇 ADR 索引与 `README.md` 首页直链入口。
- [x] 已在 GitHub 关闭旧 W10/W11 里程碑，建立 [M1](https://github.com/chuzhitairan/webguide-ai/milestone/3) / [M2](https://github.com/chuzhitairan/webguide-ai/milestone/4) 迭代里程碑与验收 Issue（`#109`–`#112`），为全部 23 条 Story Issue 补齐真实 PR/源码/测试追溯备注，并完成真实文档行号漂移缺陷 [Issue #113](https://github.com/chuzhitairan/webguide-ai/issues/113) 的 `bug` 跟踪闭环。
- [ ] 完成 5 位成员的真实贡献互评表（D10）、12 分钟现场双里程碑演示 + 非功能验证彩排、应急录屏及每位成员的个人问答准备。

详细课程时间表与教师原始评分要求见 [课程任务与时间节点](课程任务与时间节点.md)。
