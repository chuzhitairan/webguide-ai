# 第 12 周 · 项目分析建模

2026-12-04 第 4 课，本组未上台讲解。这里汇总已完成的分析模型和需求追溯。第 5 课投屏请从[第 13 周需求分析模型展示页](../week10/presentation/week13/README.md)进入。

| 成果 | 内容 |
| --- | --- |
| [网页导航 UML 类图](../../../models/rendered/class-navigation.svg) | 完整记录引导会话、页面观察、模型判断和完成证据等对象及其关系。 |
| [引导会话状态图](../../../models/rendered/state-guide-session.svg) | 说明超时重试、暂停与恢复时怎样保留原目标。 |
| [进入指定 PR 详情的顺序图](../../../models/rendered/sequence-uc07.svg) | 说明用户点击后，扩展怎样核对详情编号和同区内容。 |
| [追溯矩阵 v1](追溯矩阵-v1.md) | 把 23 项需求关联到用例、模型元素和故事 Issue。 |

[完整模型与文本源码](../../../models/README.md) · [draw.io 可编辑文件](../../../models/WebGuideAI-分析模型.drawio) · [25 张类职责卡](../../../models/CRC职责卡.md)

## 需求基线与变更

- [SRS v1.0 组内基线](../../requirements/WebGuideAI-SRS-v1.0.md) · [需求基线 Release](https://github.com/chuzhitairan/webguide-ai/releases/tag/v1.0)
- [第 11 周初版追溯草稿](https://github.com/chuzhitairan/webguide-ai/blob/7601224/docs/course/week11/追溯矩阵-v0.md)
- [需求变更记录](../../requirements/需求变更记录.md) · [发起需求变更 Issue](https://github.com/chuzhitairan/webguide-ai/issues/new?template=requirement-change.md) · [Issue 和 PR 的协作方式](../../../CONTRIBUTING.md)

SRS v1.0 是 12 月 3 日由组长确认的需求基线。分析模型以扩展 [v0.0.6](https://github.com/chuzhitairan/webguide-ai/releases/tag/v0.0.6) 为例。课程要求及出处见[课程时间表](../课程任务与时间节点.md#2-八次课的时间表)。
