# `@webguide/shared`（跨端共享契约与校验层）

WebGuide AI 的**零运行时依赖**（`package.json` 无第三方 `dependencies`）跨端基础包。它把所有协议数据结构、接口路径常量与运行时边界校验器集中在同一处维护，避免扩展端、服务端、控制台和评测脚本各自复制一份校验逻辑而产生口径漂移。

```mermaid
flowchart LR
  Shared["@webguide/shared（纯 TypeScript 契约与校验 · 零运行时依赖）"]
  MC["@webguide/model-client"]
  Ext["@webguide/extension"]
  API["@webguide/api"]
  Con["@webguide/console"]
  Eval["scripts/ & tests/e2e/"]

  Shared --> MC
  Shared --> Ext
  Shared --> API
  Shared --> Con
  Shared --> Eval
```

## 全部 12 个子路径导出

`package.json` 通过 `exports` 精确暴露以下 12 个入口（外部包应按子路径导入，不要直接引用 `src/`）：

| 子路径导出 | 定义的核心类型 / 常量 / 校验器 | 主要使用方 |
| --- | --- | --- |
| `@webguide/shared/guide-protocol` | 页面证据（`Evidence`/`Observation`）、补看查询（`ReadQuery`/`ReadResult`）、终点条件（`Requirement`）、模型决策（`Decision`）及语法校验 `isGuideRequest`/`parseModelDecision` | `extension`、`api`、`model-client`、`e2e` |
| `@webguide/shared/decision` | 决策语义落地校验器 `checkDecision` / `validateDecision`（核验引用编号、终点证明并在不满足前提时做安全降级） | `extension`、`api` |
| `@webguide/shared/experience-catalog` | 静态人工核验经验类型（`ExperienceEntry`/`ExperienceHint`/`VerifiedDestination`）与按站点筛选辅助 `experienceForSite`/`destinationsForSite` | `extension`、`api`、`model-client`、`e2e` |
| `@webguide/shared/experience-catalog.json` | 仓库内置的静态站点经验目录 JSON 数据 | `extension`、`api` |
| `@webguide/shared/shared-lookup` | 5 类共享经验结构（查找词、入口、标题字号、同页状态路线、跨页路线）、v2 治理端点常量、站点格式校验 `isExperienceSite` 及 `parseSharedExperience`/`parseGovernedExperienceCatalog` | `extension`、`api`、`console`、`e2e` |
| `@webguide/shared/arrival-hint` | 同站跳转到达区域线索（`ArrivalEvidence`/`ArrivalHint`）及 64 位十六进制经验键校验 `isExperienceKey` | `extension`、`api`、`e2e` |
| `@webguide/shared/experience-evidence` | 扩展上报匿名到达证明的精简协议 `ExperienceEvidence` 及 `parseExperienceEvidence` | `extension`、`api`、`e2e` |
| `@webguide/shared/hosted` | 托管服务域名与接口常量（`hostedOrigin`/`hostedAuthPath`/`hostedGuidePath`）、SSE 帧类型 `HostedEvent` 及密钥/UUID 校验 `isHostedSecret`/`isHostedRequestId` | `extension`、`api`、`e2e` |
| `@webguide/shared/navigation-trace` | 端云诊断 `TraceSpan`/`TraceBatch`/`TraceDetail`/`PublicTrace` 结构与校验器 `isTraceBatch`/`isPublicTrace` | `extension`、`api`、`console`、`scripts`、`e2e` |
| `@webguide/shared/console` | 控制台路由与角色（`user`/`maintainer`/`admin`）、会话、目录状态及公开目录快照校验 `isPublicDirectory`/`exactObject` | `api`、`console`、`e2e` |
| `@webguide/shared/harness-eval` | 评测试次/报告/公开快照校验（`isEvalTrial`/`isEvalReport`/`isPublicEval`）与统计/配对对比计算 `evalSummary`/`pairedEval` | `api`、`console`、`scripts`、`e2e` |
| `@webguide/shared/theme.css` | 跨端共享视觉设计令牌（CSS 变量，作用域限定在 `[data-webguide-ui]` / `:host` / `.webguide-popover` 防污染宿主网页） | `extension`、`console` |

## 开发与构建规范

1. **保持纯 TypeScript 与零外部依赖**：本包会同时运行在浏览器扩展、浏览器 Web 控制台和 Node.js 服务端，请勿引入 Node 专属模块（如 `node:fs`）或 DOM API。
2. **修改后必须编译 `dist/`**：`package.json` 中的 `exports` 指向编译产物 `./dist/*.js`。修改 `packages/shared/src/` 后，在仓库根目录执行：

```sh
# 借助 TypeScript Project References 级联编译 packages/shared 与 packages/model-client
npm run build:packages

# 验证全仓库所有消费端的类型与单元测试
npm run typecheck && npm test
```

3. **何时会自动构建**：根目录的 `npm test`、`npm run typecheck`、`npm run dev:extension`、`npm run build:extension`、`npm run build:console` 与 `npm run build:api` 均已通过 `pre*` 钩子或 TypeScript Project References 自动构建本包；但如果你单独执行 `npx vitest run ...` 或 `npm run dev -w @webguide/console`，请先手动运行一次 `npm run build:packages`。
4. **新增导出时的检查**：在 `src/` 新增模块后，需同步登记到 `packages/shared/package.json` 的 `exports` 字段，并在消费端补充对应的边界单测。
