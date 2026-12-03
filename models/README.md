# WebGuide AI 分析模型

第 12 周组间互查使用。引导主线以已发布的 v0.0.6 为例。经验提炼、验证和共享按 SRS v1.0 的后续阶段建模。[需求基线](../docs/requirements/WebGuideAI-SRS-v1.0.md) · [追溯矩阵](../docs/course/week12/追溯矩阵-v1.md) · [CRC 职责卡](CRC职责卡.md)

| 图 | 用途 | 图与源码 |
| --- | --- | --- |
| 用例图 | 查看使用引导、管理经验的参与者和 20 个功能用例 | [预览](WebGuideAI-用例图.svg) · [PlantUML 源码](WebGuideAI-用例图.puml) |
| 引导类图 | 解释任务、页面证据、模型判断和完成条件怎样关联 | [预览](rendered/class-navigation.svg) · [Mermaid 源码](class-navigation.mmd) |
| 经验类图 | 解释试用同意、候选修订、对照验证和发布之间的关系 | [预览](rendered/class-experience.svg) · [Mermaid 源码](class-experience.mmd) |
| 引导会话状态图 | 核对超时、暂停、继续、澄清和停止的出路 | [预览](rendered/state-guide-session.svg) · [Mermaid 源码](state-guide-session.mmd) |
| 终点条件状态图 | 核对证据失效、用户确认和完成的条件 | [预览](rendered/state-completion-condition.svg) · [Mermaid 源码](state-completion-condition.mmd) |
| NAV-UC06 找到指定入口 | Figma 选中图层，核对实际入口后高亮 | [顺序图](rendered/sequence-uc06.svg) · [源码](sequence-uc06.mmd) · [活动图](rendered/activity-uc06.svg) · [源码](activity-uc06.mmd) |
| NAV-UC07 进入指定界面 | 打开 GitHub PR 后核对详情编号而非列表标题 | [顺序图](rendered/sequence-uc07.svg) · [源码](sequence-uc07.mmd) · [活动图](rendered/activity-uc07.svg) · [源码](activity-uc07.mmd) |
| NAV-UC11 暂停后继续原目标 | 模型请求失败，重试仍失败后暂停，继续时重读当前页 | [顺序图](rendered/sequence-uc11.svg) · [源码](sequence-uc11.mmd) · [活动图](rendered/activity-uc11.svg) · [源码](activity-uc11.mmd) |

多重性示例。一个用户先后可以启动多个引导会话。一个会话同一时刻关联一个当前任务文档，跳转后更新该绑定。一个会话含若干轮次，一轮可多次补看。模型判断可能只要求补看或澄清，因此一次判断最多产生一条引导提示。

图中类描述业务对象的职责，名称可直接用来对照需求。模型所需的字段、具体接口和函数位置留给设计阶段。调整图时从同名 `.mmd` 或 `.puml` 修改，重新导出配套 SVG，通过 PR 一起更新。

`rendered/` 中的 Mermaid 图可用 Mermaid CLI 重新导出，例如 `mmdc -i sequence-uc07.mmd -o rendered/sequence-uc07.svg`。
