# WebGuide AI · 课堂展示与期末答辩

从第一次在 GitHub 上参与协作，到让扩展在陌生网页上指出下一步，再到验证重复任务能否少调用模型，历次展示记录了项目如何从选题走到上线。

[产品主页](https://webguide.chuzhitairan.com/) · [在线控制台](https://webguide.chuzhitairan.com/console/) · [当前工程基线](../README.md) · [课程安排与评分依据](课程任务与时间节点.md)

## 历次课堂材料

| 周次 | 这次要回答的问题 | 演示与讲稿 | 对应成果 |
| --- | --- | --- | --- |
| 第 9 周 · 立项 | 为什么从 GitHub 小组协作入手？ | [选题记录](https://github.com/chuzhitairan/webguide-ai/issues/1) | [调研计划](week10/调研计划.md) · [组队与建仓](第09周到第10周-任务清单.md) |
| 第 10 周 · 调研 | 新手跟着教程操作，为什么仍会卡住？ | [PDF](week10/presentation/WebGuideAI-调研与初步需求-2026-11-20.pdf) · [PPT、讲稿与源码](week10/presentation/README.md) | [调研报告](week10/调研报告.md) · [14 条初稿](week10/用户故事.md) |
| 第 11 周 · 需求 | 用户说“找到”和“打开”，怎样分别验收？ | [评审 PPT 与源码](https://github.com/chuzhitairan/webguide-ai/tree/7601224462a4b6c4a205df63cc101fb7fa786609/docs/course/week10/presentation/week11) · [代讲稿](https://github.com/chuzhitairan/webguide-ai/blob/7601224462a4b6c4a205df63cc101fb7fa786609/docs/course/week10/presentation/week11/代讲讲稿.md) | [评审记录](week11/README.md) · [23 条故事](week11/用户故事.md) · [SRS v1.0](../requirements/WebGuideAI-SRS-v1.0.md) |
| 第 12 周 · 建模准备 | 引导包含哪些对象和状态？ | [原讲稿](https://github.com/chuzhitairan/webguide-ai/blob/f34400cd0b5654bdc947a79c89a38a56b85a2163/docs/course/week12/讲稿.md) | [类图、状态图和顺序图](week12/README.md) |
| 第 13 周 · 模型讲解 | 如何证明用户进入了指定的 PR？ | [课堂投屏页](https://github.com/chuzhitairan/webguide-ai/blob/cfcfa23d577d80ccaaa2d50ac563b7cb69074017/docs/course/week10/presentation/week13/README.md) | [模型源码](../../models/README.md) · [追溯矩阵](week12/追溯矩阵-v1.md) |
| 第 14 周 · 概要设计 | 一个人积累的经验怎样分享给其他人？ | [系统架构、数据库与接口](week14/README.md) | [API 契约](week14/API契约.md) · [候选与发布分离](../adr/ADR-004-候选与发布目录分离.md) |
| 第 15 周 · 详细设计 | 如何指对按钮，复用时又能省下什么？ | [导航流程、测试结果与部署图](week15/README.md) | [两轮验收计划与七项测试](week15/验收计划.md) |

第 12 周准备的分析模型于第 13 周讲解。第 11 至 13 周原稿链接固定到当时的版本，便于查看旧图和讲者备注。当前行为以正式需求、代码和实测记录为准。

## 期末汇报可复用的证据

| 答辩问题 | 从哪里开始 | 现场可以核对什么 |
| --- | --- | --- |
| 用户真的到了目标页面吗？ | [故事 #19](https://github.com/chuzhitairan/webguide-ai/issues/19) → [追溯矩阵](week12/追溯矩阵-v1.md) → [顺序图](../../models/rendered/sequence-uc07.svg) | [完成核验](../../apps/extension/src/guide/completion.ts)和[到达测试](../../tests/e2e/guide-arrival.spec.ts)如何区分入口与结果 |
| 经验是否有用？ | [模拟页测试](../../tests/e2e/task-matrix.spec.ts) → [评测数据](../../apps/console/public/demo/eval.json) | 比较开关经验后的模型调用数，检查同名按钮和失效经验有没有造成误报。模拟结果不能代替在线耗时 |
| 为什么要审核再发布？ | [决策记录](../adr/ADR-004-候选与发布目录分离.md) → [治理测试](../../apps/api/tests/mysql-governance.test.ts) | 对比发布前后的目录，说明冲突与回滚如何处理 |
| 系统实际运行在哪？ | [部署说明](../../deploy/trials/README.md) → [上线记录](../../deploy/trials/上线验收清单.md) | 区分浏览器、服务器与外部模型的职责。公开控制台展示的是脱敏快照 |

## 封存前核对

**2027 年 1 月 8 日中午 12:00** 封存评分仓库。期末演示 12 分钟、问答 8 分钟。以下项目需要实际记录才能确认。

- 对照[里程碑](https://github.com/chuzhitairan/webguide-ai/milestones?state=all)与[验收计划](week15/验收计划.md)，核实实际分工、Issue、提交、[CI](https://github.com/chuzhitairan/webguide-ai/actions/workflows/check.yml) 与测试报告。课堂计划不代表已经验收。
- 核实评审签字与[需求变更](../requirements/需求变更记录.md)，逐条补查故事对应的代码提交和测试证据。
- 从[团队与 AI 使用台账](week10/团队与过程台账.md)整理正式 AI 使用报告，写明工具、环节、人工审核和实际修改。
- 排练两个可运行的功能演示、至少一项现场非功能验证和每位成员的个人问答。准备应急录屏。
