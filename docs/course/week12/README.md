# 第 12 周 · 项目分析建模

2026-12-04 · 第 4 课 · 组间互查。四组轮转时每组投屏讲 6 分钟，邻组检查 4 分钟。五组时每组总计约 8 分钟。按[六分钟讲稿](讲稿.md)依次打开下列三张图。

| 顺序 | 投屏内容 | 讲清楚什么 |
| --- | --- | --- |
| 1 | [网页导航 UML 类图 · 投屏](../../../models/rendered/class-navigation-core.svg) | 沿着 8 个核心类讲清目标怎样保留、网页怎样重读、结果怎样核对。 |
| 2 | [引导会话状态图](../../../models/rendered/state-guide-session.svg) | 超时可重试，仍失败可暂停。继续时带着原目标重读当前页。 |
| 3 | [进入指定 PR 详情的顺序图](../../../models/rendered/sequence-uc07.svg) | NAV-UC07 的成功条件是详情编号和同区内容匹配。用户亲自点击链接。 |

[模型总览与文本源码](../../../models/README.md) · [完整类图](../../../models/rendered/class-navigation.svg) · [SRS v1.0 用例图](../../../models/WebGuideAI-用例图.svg) · [draw.io 可编辑文件](../../../models/WebGuideAI-分析模型.drawio) · [25 张类职责卡](../../../models/CRC职责卡.md) · [23 条需求的追溯矩阵](追溯矩阵-v1.md) · [互查记录页](互查记录.md)

## 开场核对

- [SRS v1.0 组内基线](../../requirements/WebGuideAI-SRS-v1.0.md) · [需求基线 Release](https://github.com/chuzhitairan/webguide-ai/releases/tag/v1.0)
- [第 11 周初版追溯草稿](https://github.com/chuzhitairan/webguide-ai/blob/7601224/docs/course/week11/追溯矩阵-v0.md) · [本次已带模型元素的追溯矩阵](追溯矩阵-v1.md)
- [需求变更记录](../../requirements/需求变更记录.md) · [发起需求变更 Issue](https://github.com/chuzhitairan/webguide-ai/issues/new?template=requirement-change.md) · [Issue 和 PR 的协作方式](../../../CONTRIBUTING.md)

SRS v1.0 是 12 月 3 日由组长确认的需求基线。教师课堂意见记入 [Issue #36](https://github.com/chuzhitairan/webguide-ai/issues/36)。插件对照版本为 [v0.0.6](https://github.com/chuzhitairan/webguide-ai/releases/tag/v0.0.6)。

## 邻组互查

1. 拿[用例清单](../../requirements/WebGuideAI-SRS-v1.0.md#3-功能范围与用例)抽查中间的业务对象和类。组内预览看引导类图，后续经验看经验类图。
2. 给出一个具体的异常起点，例如模型超时、打开了错误 PR 或切到无关标签页，指出状态图上应该走到哪里。
3. 要求主讲人从顺序图报出用例编号，说明最后怎样判断任务完成。实际意见写进[互查记录](互查记录.md)或关联 Issue。

课后按互查意见完善三类图，更新 `models/` 里的源码和追溯矩阵。第 5 课讲解完整分析模型。依据为教师《第04课-教师与学生的对话》第 1–3 页与《第04课-项目分析建模讨论》第 1 页。
