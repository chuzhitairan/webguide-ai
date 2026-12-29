# WebGuide AI · 期末答辩材料包

> 更新于 2026-12-29 · 对应软件基线：**[v0.1.0](https://github.com/chuzhitairan/webguide-ai/releases/tag/v0.1.0)**（已备案上线 `鄂ICP备2026079988号-1` · 已上架 [Microsoft Edge 商店](https://microsoftedge.microsoft.com/addons/detail/webguide-ai/ohmechhcinicecapccmlpadlaeodppcc?hl=zh-CN) · 封存前将升级发布 `v1.0.0`） · 10 页 · 16:9 · 面向 20 分钟期末答辩（12 分钟现场演示 + 8 分钟问答）

## 交付清单

| 文件 | 用途说明 |
| --- | --- |
| **[WebGuideAI-期末答辩.html](WebGuideAI-期末答辩.html)** | **主放映版**：基于 `op7418/guizang-ppt-skill` Style A（电子杂志 × 品牌校准温润瓷白靛蓝）构建的单文件互动网页 PPT，支持 `←/→` 翻页、`P` 双屏演讲者模式（内嵌提词卡与计时器）、`ESC` 总览与 `B` 静态模式 |
| **[WebGuideAI-期末答辩.pdf](WebGuideAI-期末答辩.pdf)** | **矢量保底版**：16:9 高清矢量 PDF（Chromium 直出，零字体偏移、零网络依赖，任何电脑全屏即放） |
| **[WebGuideAI-期末答辩.pptx](WebGuideAI-期末答辩.pptx)** | **PowerPoint 同步兼容包**：16:9 同步画面（内嵌 1920×1080 无损帧与逐页讲者备注），供仅装有 PowerPoint 的场景备用 |
| **[全页预览.png](全页预览.png)** | 10 页缩略总览图 |
| **[主讲讲稿与实操清单.md](主讲讲稿与实操清单.md)** | 11 分 45 秒逐页口语讲稿、上台前 5 分钟预检清单、终端实操命令与断网应急预案 |
| **[答辩问答与全员小抄.md](答辩问答与全员小抄.md)** | 3 道小组固定必考题答法 + 4 位组员各自 1 页大白话速成卡 + 组长高阶追问弹药库 |
| **[source/build.mjs](source/build.mjs)** | 幻灯片复现构建源码（搭配 [source/render-assets.mjs](source/render-assets.mjs) 矢量插画渲染器与素材目录 [source/assets/](source/assets/)） |

## 10 页节奏总览（共 11 分 45 秒）

| 页码 | 主题与作用 | 建议时长 | 对应评分点 / 页内交互 |
| :---: | --- | :---: | --- |
| P01 | 封面：WebGuide AI 复杂网页实时引导与端云协同平台 | 15 秒 | 亮明已上线实态 |
| P02 | 第 1 幕 · 二维定位坐标图 × 三模式同屏交互模拟（网页实时导航指引） | 45 秒 | 项目评价 · 点击标签/左图切 3 模式 |
| P03 | 第 2 幕 · 端云全栈架构：公网部署与三阶段演进 | 45 秒 | 项目评价 · 切换「全景 / 默认直连 / 云端治理」 |
| P04 | 第 3 幕 · 【现场演示 1 · M1】居中实景界面 + 3 条 UI 锚点引线 | 2 分 30 秒 | **功能演示 M1（5 分）** · 点击两侧卡片单点聚焦 |
| P05 | 第 4 幕（上）· 同名按钮动态消歧 × 四格视觉真值证明 | 45 秒 | 技术深度 · 切换「无核验 ✕ vs DOM 核验 ✓」 |
| P06 | 第 4 幕（下）· 核心双闭环：防幻觉引导 × 安全自进化 | 45 秒 | ADR-002 / ADR-004 · 1–4 步分步高亮 |
| P07 | 第 5 幕 · 【现场演示 2 · M2】线上控制台三视图因果链（2→0 调用） | 2 分 25 秒 | **功能演示 M2（5 分）** · 点击任意截图放大特写 |
| P08 | 第 6 幕 · 【现场演示 3 · 非功能验证】生长柱图 + 401/0-DB 安全分流图 | 2 分 25 秒 | **非功能验证（5 分）** · 翻页柱图平滑生长 |
| P09 | 第 7 幕 · 4 关串联工程流水 + 3 张“AI 提议 → 人类拍板”决策图 | 35 秒 | 衔接小组固定题 |
| P10 | 总结、坦诚的后续方向与致谢（进入 8 分钟问答） | 15 秒 | 体面收束 |

## 说明与核对记录

- **图解逻辑 + 温和微交互**：基于 `op7418/guizang-ppt-skill` Style A（电子杂志 × 电子墨水）官方模板，通过官方 `gz-theme.mjs brand "#1949DA" --family magazine` 将产品品牌蓝校准为温润低彩度瓷白靛蓝（纸面 `#EDEEF2` / 深靛墨 `#0C1936` / 靛青 `#3B5AA1`），明暗页面交替（`light` / `dark` / `hero dark`）。全套用二维定位坐标、UI 实景引线标注、可切换动态消歧舞台、四格 `✕ → ✓` 微缩证明图、因果连线、安全分流图与人类决策图直接承载逻辑，告别“放张图旁边列文字”；Motion One 动效引擎已内联进单文件 HTML，离线双击 `file://` 打开零 CORS 报错。
- **质量核验**：已通过 `guizang-ppt-skill` 官方 `validate-presenter-mode.mjs` 校验（10 页、10 份提词卡、0 errors、0 warnings），并在 Chromium 中完成 P02–P08 全部交互控件与 `Escape` 防误触自动化实测（0 page errors、0 console errors），逐页核查 1920×1080 渲染帧无溢出、无叠字、无遮挡。
- **复现构建**：如需改动后重新生成全套同步产物，在仓库根目录执行 `node docs/course/final-defense/source/build.mjs`（如修改 P02 矢量插画先执行 `node docs/course/final-defense/source/render-assets.mjs`）。答辩现场推荐直接用 Chrome/Edge 打开 `WebGuideAI-期末答辩.html`（按 `P` 进入双屏演讲模式，或按 `B` 切静态模式），也可直接全屏放映 `WebGuideAI-期末答辩.pdf`。
