# WebGuide AI 分析模型

第 12 周组间互查使用。引导主线以已发布的 v0.0.6 为例。经验提炼、验证和共享按 SRS v1.0 的后续阶段建模。[需求基线](../docs/requirements/WebGuideAI-SRS-v1.0.md) · [追溯矩阵](../docs/course/week12/追溯矩阵-v1.md) · [CRC 职责卡](CRC职责卡.md)

[下载分析模型 draw.io 文件](WebGuideAI-分析模型.drawio)。打开 draw.io 的「文件 → 打开来源 → 设备」，即可直接拖动图形、调整连线路径和编辑文字。文件共十二页，前三页按投屏顺序排列。[draw.io 网页版](https://app.diagrams.net/)

两张类图使用 draw.io 自带的 UML 2.5 类图形和关系线。新增类时，在左侧「更多图形 → 软件 → UML 2.5」选择类图形。类的属性和操作可逐行编辑，关系说明和多重性可在连线上编辑。[draw.io 类图说明](https://www.drawio.com/docs/diagram-types/uml/class-diagrams/)

| 图 | 用途 | 图与源码 |
| --- | --- | --- |
| 用例图 | 按定位与进入目标、结果与会话、本机与共享经验查看参与者及 20 个用例 | [预览](WebGuideAI-用例图.svg) · [PlantUML 源码](WebGuideAI-用例图.puml) |
| 网页导航 UML 分析类图 | 投屏看 8 个核心类，完整图可查 16 个类及其关系 | [投屏](rendered/class-navigation-core.svg) · [完整图](rendered/class-navigation.svg) · [Mermaid 源码](class-navigation.mmd) |
| 经验管理 UML 分析类图 | 解释试用同意、候选修订、对照验证和发布之间的关系 | [预览](rendered/class-experience.svg) · [Mermaid 源码](class-experience.mmd) |
| 引导会话状态图 | 核对超时、暂停、继续、澄清和停止的出路 | [预览](rendered/state-guide-session.svg) · [Mermaid 源码](state-guide-session.mmd) |
| 终点条件状态图 | 核对证据失效、用户确认和完成的条件 | [预览](rendered/state-completion-condition.svg) · [Mermaid 源码](state-completion-condition.mmd) |
| NAV-UC06 找到指定入口 | Figma 选中图层，核对实际入口后高亮 | [顺序图](rendered/sequence-uc06.svg) · [源码](sequence-uc06.mmd) · [活动图](rendered/activity-uc06.svg) · [源码](activity-uc06.mmd) |
| NAV-UC07 进入指定界面 | 打开 GitHub PR 后核对详情编号而非列表标题 | [顺序图](rendered/sequence-uc07.svg) · [源码](sequence-uc07.mmd) · [活动图](rendered/activity-uc07.svg) · [源码](activity-uc07.mmd) |
| NAV-UC11 暂停后继续原目标 | 模型请求失败，重试仍失败后暂停，继续时重读当前页 | [顺序图](rendered/sequence-uc11.svg) · [源码](sequence-uc11.mmd) · [活动图](rendered/activity-uc11.svg) · [源码](activity-uc11.mmd) |

类框由类名、属性、操作三栏组成。关联两端的数字表示多重性，实心菱形放在组成关系的整体一端，虚线开放箭头指向所依赖的类。比如引导会话端标 `1`、引导轮次端标 `0..*`，表示每轮归属于一个会话，一个会话可以包含零轮到多轮。

图中类描述业务职责，属性和操作保留在分析层。具体类型、接口参数和函数位置留给设计阶段。图的排版用 `.drawio` 编辑，`.mmd` 记录类关系、消息和状态转换。投屏类图选取完整类图中的核心关系。功能用例及参与者关系的文字源码在 `.puml`。

更新布局后，在 draw.io 选中对应页面，通过「文件 → 导出为 → SVG」覆盖预览。用例图对应 `WebGuideAI-用例图.svg`，其余预览位于 `rendered/`。导出选浅色并保留页面尺寸。涉及类关系、消息或状态时，同步更新文字源码和相关追溯条目，通过 PR 一起提交。
