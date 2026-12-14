# WebGuide AI 开源项目学习资料

已下载 9 个官方公开源码仓库，并完成一轮围绕核心路径的静态阅读。早期调研保留当时的项目背景。

当前产品基线与实施入口见[项目文档](../docs/README.md)。本目录的早期记录保留当时的 Pages 场景与选型背景。

- [调研结论与 WebGuide AI 实现建议](./notes/WebGuideAI-开源项目调研.md)：功能重合、关键设计、范围建议与验证方法。
- [实现难度与复用方案](./notes/WebGuideAI-实现难度与复用方案.md)：按主动复用评估模块难度、三档交付范围和工期。
- [源码阅读索引](./notes/源码阅读索引.md)：每个项目的具体文件、行号和固定提交链接。
- [下载与版本清单](./sources.json)：仓库来源、提交 SHA、分支、文件数量、许可记录及关键文件 SHA-256。
- [公开用户反馈首轮调研](./notes/公开用户反馈-首轮调研.md)：教程与界面不一致、完成状态误判及教程维护的公开证据。
- [GitHub 与 Figma 使用经历及需求线索](./notes/GitHub与Figma-公开使用经历与需求线索.md)：2026-11-16 新增 9 个讨论主题、复核 2 个既有主题，整理任务候选与验证建议。

> **项目规格与设计文档入口**：早期需求调研与固定教程草案均已统一归档并分类导航，请从以下目录查阅，本页仅维护开源调研资料：
> - [项目文档中心（当前基线与阅读路径）](../docs/README.md)
> - [需求文档导航（区分现行 SRS v1.0 与历史草案）](../docs/requirements/README.md)
> - [设计文档导航（区分生效 ADR 与历史归档）](../docs/design/README.md)

## 下载的项目

| 本地目录 | 官方来源 | 学习重点 |
| --- | --- | --- |
| [repos/ontheway](./repos/ontheway) | [jiusanzhou/ontheway](https://github.com/jiusanzhou/ontheway) | 录制、AI 生成、引导 SDK |
| [repos/usertour](./repos/usertour) | [usertour/usertour](https://github.com/usertour/usertour) | 完整引导平台与条件监测 |
| [repos/driver.js](./repos/driver.js) | [kamranahmedse/driver.js](https://github.com/kamranahmedse/driver.js) | 高亮、事件推进、等待和回退 |
| [repos/shepherd](./repos/shepherd) | [shipshapecode/shepherd](https://github.com/shipshapecode/shepherd) | 声明式流程与异步步骤 |
| [repos/rrweb](./repos/rrweb) | [rrweb-io/rrweb](https://github.com/rrweb-io/rrweb) | 页面录制、回放与脱敏配置 |
| [repos/nanobrowser](./repos/nanobrowser) | [nanobrowser/nanobrowser](https://github.com/nanobrowser/nanobrowser) | 扩展、页面感知与元素身份 |
| [repos/browser-use](./repos/browser-use) | [browser-use/browser-use](https://github.com/browser-use/browser-use) | Agent 运行预算与结果契约 |
| [repos/stagehand](./repos/stagehand) | [browserbase/stagehand](https://github.com/browserbase/stagehand) | observe/act/extract 接口 |
| [repos/OpenAdapt](./repos/OpenAdapt) | [OpenAdaptAI/OpenAdapt](https://github.com/OpenAdaptAI/OpenAdapt) | 示范编译、验证与修复候选 |

## 下载和分析范围

各目录是 `git clone --depth 1 --single-branch` 得到的源码工作树，保留仓库元数据和原有许可。未下载完整历史，未额外拉取子模块或 Git LFS 独立资源，未安装依赖、启动服务、加载扩展或运行模型。因此这些目录是可继续研究的源码，不是已经部署的产品。

采用 GitHub 直连完成下载；代理覆盖参数只作用于当次 Git 命令，没有修改全局代理设置。研究阶段只读取第三方代码，不执行其安装脚本。

## 版本与索引核对

从当前工作区根目录运行以下自有脚本，可以重新收集本地提交、检查已跟踪文件是否缺失/修改，并生成版本清单与源码索引：

```powershell
node research/collect-sources.mjs
```

该脚本仅使用 Node.js 自带模块和 Git；不加载下载项目的模块。调研正文中的判断对应清单记录的版本。以后更新第三方源码后，应重新核对正文，再更新索引。
