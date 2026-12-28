# WebGuide AI · 期末答辩材料包

> 更新于 2026-12-28 · 对应软件基线：**[v0.1.0](https://github.com/chuzhitairan/webguide-ai/releases/tag/v0.1.0)**（封存前将升级发布 `v1.0.0`） · 10 页 · 16:9 · 面向 20 分钟期末答辩（12 分钟现场演示 + 8 分钟问答）

## 交付清单

| 文件 | 用途说明 |
| --- | --- |
| **[WebGuideAI-期末答辩.pptx](WebGuideAI-期末答辩.pptx)** | 16:9 原生可编辑 PowerPoint 演示文稿（按 Anthropic PPTX Skill 结构化构建，含产品同源蓝白 Theme、两套 Slide Master 版式、原生形状/流程图、P08 原生可编辑压测柱状图与每页完整讲者备注） |
| **[WebGuideAI-期末答辩.pdf](WebGuideAI-期末答辩.pdf)** | 16:9 只读 PDF（由本机 Microsoft PowerPoint 直接从 `.pptx` 导出，与 PPTX 版面 1:1 一致，可作主放映或保底） |
| **[全页预览.png](全页预览.png)** | 10 页缩略总览图（由 Microsoft PowerPoint 实渲单页图拼装） |
| **[主讲讲稿与实操清单.md](主讲讲稿与实操清单.md)** | 11 分 45 秒逐页口语讲稿、上台前 5 分钟预检清单、终端实操命令与断网应急预案 |
| **[答辩问答与全员小抄.md](答辩问答与全员小抄.md)** | 3 道小组固定必考题答法 + 4 位组员各自 1 页大白话速成卡 + 组长高阶追问弹药库 |
| **[source/build.mjs](source/build.mjs)** | 原生 PPTX 构建源码（搭配 [source/render-assets.mjs](source/render-assets.mjs) 矢量图标渲染器、[source/make-preview.mjs](source/make-preview.mjs) 总览拼接器与素材目录 [source/assets/](source/assets/)） |

## 10 页节奏总览（共 11 分 45 秒）

| 页码 | 主题与作用 | 建议时长 | 对应评分点 |
| :---: | --- | :---: | --- |
| P01 | 封面：WebGuide AI 复杂网页实时引导与端云协同平台 | 15 秒 | 亮明已上线实态 |
| P02 | 第 1 幕 · 开场定位：三种 AI 协助方式对比（网页 HUD 安全副驾驶） | 45 秒 | 项目评价（价值与新意） |
| P03 | 第 2 幕 · 端云全栈架构：腾讯云隔离部署与三阶段演进 | 45 秒 | 项目评价（完成度） |
| P04 | 第 3 幕 · 【现场演示 1 · M1】真实网页首次实时引导与停止清框 | 2 分 30 秒 | **功能演示 M1（5 分）** |
| P05 | 第 4 幕（上）· 同名按钮消歧与四类确定性 DOM 核验 | 45 秒 | 技术深度与防幻觉原理 |
| P06 | 第 4 幕（下）· 核心双闭环：防幻觉引导 × 安全自进化 | 45 秒 | ADR-002 / ADR-004 铺垫 |
| P07 | 第 5 幕 · 【现场演示 2 · M2】线上控制台三视图与经验复用（2→0 调用） | 2 分 25 秒 | **功能演示 M2（5 分）** |
| P08 | 第 6 幕 · 【现场演示 3 · 非功能验证】实跑 Eval + 401 拦截 + 4,000 并发压测 | 2 分 25 秒 | **非功能验证（5 分）** |
| P09 | 第 7 幕 · 工程底盘（248+141 测试）、23 条追溯与 AI 审核实证 | 35 秒 | 衔接小组固定题 |
| P10 | 总结、坦诚的后续方向与致谢（进入 8 分钟问答） | 15 秒 | 体面收束 |

## 说明与核对记录

- **统一视觉与原生清晰度**：整套 10 页幻灯片采用与 `packages/shared/theme.css`、`website/styles.css` 完全同源的蓝白视觉系统（深海蓝墨 `#152139` / 冰白纸面 `#F8FAFF` / 品牌主蓝 `#1949DA`），所有文字、卡片、流程图、箭头及 P08 压测柱状图均为原生可编辑 PowerPoint 矢量元素（零整页 AI 栅格图模糊问题），仅对自定义扁平线稿小插画和图标使用 3× 高分透明矢量渲染 PNG。
- **Microsoft PowerPoint 实机验证**：已通过本机桌面版 Microsoft PowerPoint（Office 16）无报错打开、直接导出 `WebGuideAI-期末答辩.pdf` 及 10 张 1920×1080 单页图，并逐页人工视觉复核与精修，确认无文字溢出、无叠字、无图表错位。
- **复现构建**：如需修改源码后重新生成，依次执行 `node docs/course/final-defense/source/render-assets.mjs`（仅改动图标时）与 `node docs/course/final-defense/source/build.mjs`（需设置 `NODE_PATH` 指向 `pptxgenjs` 所在目录，并通过官方 `apply_theme.js` 写入主题 XML）。
