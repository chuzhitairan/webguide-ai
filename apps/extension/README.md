# `@webguide/extension`（Chrome / Edge 浏览器扩展）

WebGuide AI 的桌面浏览器扩展（当前版本 `v0.0.12`），基于 **WXT 0.21 + React 19 + TypeScript + driver.js** 构建，遵循 Chrome / Edge **Manifest V3** 规范。用户输入自然语言目标后，扩展在目标网页采集脱敏 DOM 证据、优先召回本机/共享经验或调用大模型，再回到真实页面核对终点并渲染蓝框高亮。

## Manifest V3 多执行上下文结构

扩展把权限边界、界面交互与目标网页 DOM 读写拆成三类隔离上下文，**平时不向网页常驻注入脚本**，点击工具栏或开始引导时才按需注入：

```mermaid
flowchart LR
  UI["React UI（dock.html 浮窗/小窗 · sidepanel.html 侧栏）"]
  BG["background.ts（MV3 Service Worker · 按 windowId 隔离）"]
  DP["dock-page.ts（按需注入 Shadow DOM 浮窗与悬浮球）"]
  GP["guide-page.ts（按 documentId 注入 · 观察/核验/高亮）"]

  UI <-->|"controlMessage / guideUpdate"| BG
  BG <-->|"dockMessage / 握手登记"| DP
  DP -.->|"嵌套扩展页 iframe"| UI
  BG <-->|"tabs.connect 长连接 RPC"| GP
```

- **后台 Service Worker（`entrypoints/background.ts`）**：按 `windowId` 维护各自的引导控制器与浮窗状态，并在非普通网页（如 `chrome://`、`edge://`）自动禁用工具栏入口。
- **React 交互界面（`dock.html` / `sidepanel.html`）**：共用同一套 `src/sidepanel/App.tsx`，以三种形态运行——网页内嵌浮窗卡片、受网页 CSP 限制时的独立小窗口降级模式，以及浏览器原生侧栏。界面不持有推理逻辑，只向后台发送控制指令。
- **按需内容脚本（`dock-page.ts` / `guide-page.ts`）**：前者在 Shadow DOM 中挂载浮窗与悬浮球；后者在引导启动时由 `browser-link.ts` 按 `documentId` 注入并维护代次（generation），防止用户操作后陈旧回复污染当前页面。

## 目录职责

| 目录 / 文件 | 核心职责 |
| --- | --- |
| `entrypoints/` | WXT 入口与 Manifest 边界：`background.ts`（Service Worker）、`dock-page.ts`（页面浮窗壳）、`guide-page.ts`（页面执行器）、`dock/`（浮窗卡片/小窗挂载）、`sidepanel/`（原生侧栏挂载）及 `page-agent-style.css` |
| `src/guide/session.ts` | 核心纯导航状态机（不依赖 Chrome API）：串联页面快照、已保留证明复验、经验召回、模型推理与终点核验 |
| `src/guide/session-recall.ts` | 模型调用前的 4 层经验优先召回管线（跨页路线接续 → 多步状态操作 → 主标题字号 → 同站入口与查找词） |
| `src/guide/model-round.ts` | 双层预算与纠错重试器：任务级 12 次请求上限、单回合 3 次判断与 45 秒耗时上限（不计用户操作时间） |
| `src/guide/round-evidence.ts` | 单轮观察的节点编号映射与补看查询去重，防止重复补看或失效编号误传模型 |
| `src/guide/controller.ts` | 单窗口生命周期控制器：衔接后台外壳与 `session.ts`，负责 MV3 休眠检查点持久化与跨标签页返回 |
| `src/guide/browser-link.ts` | 标签页与内容脚本连接桥：按 `documentId` 注入脚本、封装 Port RPC，并处理同源跳转与授权开页接续 |
| `src/guide/hosted-client.ts` | 邀请制托管引导与诊断 Trace 上传客户端：双层 PKCE GitHub 登录及 SSE 流式事件解析 |
| `src/guide/` 其他模块 | 终点规划（`completion.ts`）、17 个模型预设与直连封装（`model-providers.ts`、`model-client.ts`）、本机/共享经验与诊断上报（`experience-map.ts`、`interaction-experience.ts`、`shared-lookups.ts`、`trace-recorder.ts`、`window-dock.ts` 等） |
| `src/page/snapshot.ts` | 单轮 DOM 证据索引器，执行 `pageLimit=40` / `readLimit=20` / `scanLimit=6000` 遍历预算与五元组实时身份校验 |
| `src/page/page-semantics.ts` | 单节点语义解析器：推导控件代理、ARIA/原生角色、脱敏名称与交互状态 |
| `src/page/locator.ts` | 穿透开放 Shadow DOM 与 `<slot>` 的几何裁剪、垂直滚入与隐私安全文本提取（表单输入值绝不外发） |
| `src/page/completion-proof.ts` | 内容脚本侧终点真值核验器：在真实 DOM 中逐条复核 `point` / `arrival` / `page` / `disclosure` 证据 |
| `src/page/renderer.ts` | 基于 `driver.js` 渲染蓝框与气泡，自动避让侧边栏且保持整页可正常点击与输入 |
| `src/page/` 其他模块 | 页面变化监听（`observer.ts`）、浮窗拖拽/停靠/悬浮球（`dock-*.ts`、`compact-guide.ts`）、字号测量与站点状态采集（`font-size.ts`、`site-state.ts`、`interaction-trace.ts`、`panel-disclosure.ts`） |
| `src/sidepanel/` | React 交互组件：`App.tsx` 主面板、`QuickGuide.tsx` 使用指南、`HostedLogin.tsx` 托管登录、`SharingSettings.tsx` 经验共享、`TraceSettings.tsx` 诊断开关与 `styles.css` |
| `src/ui/`、`public/icon/` | CSS 原始导入类型声明（`style-imports.d.ts`）与扩展多尺寸图标（共享视觉令牌已抽离至 `@webguide/shared/theme.css`） |

## 开发、构建与调试命令

以下命令均在**仓库根目录**执行（需 Node `24.22.3` / npm `11.19.1`）：

```sh
# 1. 启动扩展开发构建（会先自动构建 @webguide/shared 与 @webguide/model-client）
npm run dev:extension

# 2. 一次性构建生产产物，输出至 apps/extension/.output/chrome-mv3/
npm run build:extension

# 3. 打出 Chrome / Edge 发行 ZIP 并自动做产物完整性检查
npm run package:extension

# 4. 本包类型检查与单元测试（覆盖 guide 7 组 + page 4 组，共 11 组单测）
npm run typecheck -w @webguide/extension
npx vitest run apps/extension/
```

### 在 Chrome / Edge 中加载调试

1. 先运行 `npm run build:extension`（或保持 `npm run dev:extension` 运行）。
2. 在 Chrome 打开 `chrome://extensions`，或在 Edge 打开 `edge://extensions`，开启右上角「开发者模式」。
3. 点击「加载解压缩的扩展」，选择 `apps/extension/.output/chrome-mv3` 目录。
4. 打开任意普通 `https://` 网页点击工具栏 WebGuide AI 图标即可调试；修改代码重新构建后，在扩展管理页点击「重新加载」生效。

## 相关文档

- [导航 Harness 核心设计](../../docs/design/WebGuideAI-导航-Harness-设计.md) · [浏览器回归地图（E2E 测试）](../../tests/e2e/README.md)
- [共享契约 `@webguide/shared`](../../packages/shared/README.md) · [模型客户端 `@webguide/model-client`](../../packages/model-client/README.md)
