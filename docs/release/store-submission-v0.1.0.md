# WebGuide AI `v0.1.0` 应用商店上架提审指南（Edge Add-ons & Chrome Web Store）

> 安装包路径（运行 `npm run package:extension` 生成）：`apps/extension/.output/webguide-ai-v0.1.0-chrome-edge.zip`  
> 商店图标素材：`docs/release/store-icon-300.png`（Edge 必填 300×300）、`docs/release/store-icon-128-padded.png`（Chrome 推荐 128×128 留白版）  
> 公开隐私政策（GitHub Pages 全球直达）：`https://chuzhitairan.github.io/webguide-ai/privacy.html`（镜像：`https://webguide.chuzhitairan.com/privacy`）  
> 官网主页：`https://chuzhitairan.github.io/webguide-ai/`（镜像：`https://webguide.chuzhitairan.com/`）

---

## 一、商店基础信息（可直接复制填表）

- **名称**：`WebGuide AI`
- **主语言**：简体中文（`zh-CN`）
- **分类**：生产力 / 效率工具（Productivity）
- **一句话简介（Short description，≤132 字符）**：
  - 中文：`网页操作引导助手：说出目标，在当前页面高亮下一步并跟进核验，不替你代点或提交。`
  - 英文：`On-page AI guidance assistant: describe your goal, follow step-by-step highlights with real DOM verification—never auto-clicks.`
- **详细介绍（Detailed description，中文版）**：

```text
WebGuide AI 是一款面向复杂网页的实时操作引导扩展（支持 Chrome / Edge Manifest V3）。

【怎么用】
1. 在任意普通网页点击浏览器工具栏的 WebGuide AI 图标，打开页内浮窗或侧边栏；
2. 用自然语言说出你想完成的任务（例如“帮我找到这个页面的导出设置”或“切换到深色模式”）；
3. 扩展会在当前网页上用蓝框和文字气泡直接标出下一步要操作的位置；你亲手点击或切换后，扩展会自动跟进页面变化并核对目标是否真正生效。

【核心特性】
- 人机协同、绝不越权：只指路、不代点、不代填、不代提交，操作控制权始终在你手中。
- 隐私优先、本地脱敏：不截取网页截图，不读取密码框与表单输入值；自带 API 密钥默认直接连向你选择的 HTTPS 模型服务商（支持 DeepSeek、OpenAI、Claude、Gemini、通义千问、Kimi、智谱、豆包、OpenRouter 等），密钥仅保存在当前浏览器会话中。
- 真实 DOM 核验防幻觉：终点完成状态由页面真实 DOM 状态复核，避免模型臆断误判。
- 可选共享经验与自进化目录：首次使用明确弹窗征得同意，默认需手动开启；仅共享脱敏短标签与匹配摘要，不上传任务原文或个人账号，可随时一键关闭。
```

---

## 二、权限逐条说明（Justification — 商店人工审核必填）

| 权限 | 英文说明（可直接粘贴至 Chrome / Edge 审核表） | 中文对应说明 |
| :--- | :--- | :--- |
| **Single Purpose（单一用途）** | Provide interactive, step-by-step on-page visual highlights and DOM state verification to guide users through complex web interfaces without automating clicks or form submissions. | 为复杂网页提供分步可视高亮与真实 DOM 状态核验引导，不代点、不自动提交。 |
| **`host_permissions` (`*://*/*`)** | Users can request navigation guidance on any arbitrary website they visit, including multi-page workflows where clicking a link navigates to another page or domain. The extension declares zero static `content_scripts`; page observation and highlight scripts are injected strictly on demand only after the user explicitly starts guidance, and automatically skip hidden nodes, passwords, and form input values. | 用户可在任意网站及跨页跳转流程中使用引导。扩展不含任何常驻 `content_scripts`，仅在用户主动启动引导后按需注入，并在本地跳过隐藏节点、密码框和表单输入值。 |
| **`scripting`** | Dynamically inject the on-page DOM observer, highlight overlay (`guide-page.js`), and floating card host (`dock-page.js`) into the active tab only when the user initiates WebGuide AI. | 仅在用户主动触发时，向当前标签页动态注入观察/高亮脚本与页内浮窗宿主。 |
| **`webNavigation`** | Track `documentId` and same-tab / cross-tab navigation transitions during an active guidance session so stale model responses from a previous document are never rendered onto a newly loaded page, and guidance resumes smoothly after the user follows a link. | 跟踪引导期间的页面跳转与 `documentId`，避免旧页面过期指令误渲染到新页面，并支持跨页接续引导。 |
| **`sidePanel`** | Offer the native browser side panel (`sidepanel.html`) as an accessible companion interface alongside the floating card. | 提供浏览器原生侧边栏界面。 |
| **`storage`** | Persist user model preferences, floating card anchor position, local learned hints, and opt-in sharing choice in `storage.local`, while keeping user-provided API keys and optional OAuth session tokens strictly in ephemeral `storage.session`. | 在 `storage.local` 存用户偏好、浮窗坐标和本机经验，在关闭即清的 `storage.session` 存 API 密钥与会话令牌。 |
| **`activeTab`** | Fallback access to the user's active tab when the user manually restricts site access to "On click". | 当用户手动把站点访问收紧为“点击时”时作为活动标签页兜底。 |
| **Remote Code（远程代码）** | **No** — All JavaScript, CSS, and React UI are bundled inside the extension package (`eval` / `new Function` are forbidden and checked in CI). | **否** — 全部脚本与样式均随安装包离线打包，禁用动态代码执行。 |

---

## 三、隐私实践勾选清单（Privacy Practices）

- **隐私政策链接**：`https://chuzhitairan.github.io/webguide-ai/privacy.html`
- **收集的数据类型勾选**：
  - [x] **Website content**（仅在用户主动启动引导时读取脱敏后的结构化控件标签，发往用户自选的模型 API；不截屏、不读表单输入/密码）
  - [x] **Authentication information**（仅在用户主动选用 GitHub 托管模式或个人诊断 Trace 时使用 GitHub OAuth 数字账号 ID；默认自带 Key 直连模式无需登录）
  - [ ] Health / Financial / Location / Web history / Personal communications（全部不勾选）
- **三项合规声明勾选**：
  - [x] 不向第三方出售用户数据；
  - [x] 不用于与扩展核心引导功能无关的目的（不投放广告）；
  - [x] 不用于信用评分或借贷评估。

---

## 四、给审核员的测试备注（Notes for Certification — 防止因“没 Key 测不动”被拒！）

可直接复制到 Edge Partner Center / Chrome Web Store 的 **Reviewer Notes** 框中（如有临时低额度测试 Key，可填在 `[OPTIONAL]` 位置，过审后立刻作废）：

```text
Thank you for reviewing WebGuide AI!

1. Core Workflow (BYOK Direct Mode - Default):
   - Open any normal documentation site (e.g., https://www.python.org/ or https://getbootstrap.com/docs/5.3/getting-started/introduction/).
   - Click the WebGuide AI toolbar icon to open the floating card (or use the browser Side Panel).
   - Dismiss or opt in on the first-use Shared Experience privacy dialog (opt-in is optional; core guidance works with sharing disabled).
   - Select any supported model provider (default: DeepSeek, or OpenAI / Gemini / Anthropic / OpenRouter / Custom OpenAI-compatible HTTPS endpoint) and paste an API key.
   - Enter a task such as "Find the Windows download link" and click "开始引导" (Start guidance).
   - The extension injects its observer on demand, highlights the next control on the page with a blue frame and popover, and updates automatically when you click the highlighted element. It never clicks or submits automatically.

2. [OPTIONAL - Recommended for faster approval] Temporary Reviewer Test Key:
   - Provider: <e.g., DeepSeek / OpenRouter>
   - Model: <model name>
   - Temporary low-cap API key (revoked after review): <paste temporary key if provided>

3. Additional Demo / Public Console:
   - Interactive product walkthrough & install guide: https://chuzhitairan.github.io/webguide-ai/
   - Privacy Policy (Chinese + English summary): https://chuzhitairan.github.io/webguide-ai/privacy.html
   - Public read-only Governance / Trace / Eval Console (no login required): https://webguide.chuzhitairan.com/console/
```

---

## 五、上架前你还需要手工补拍的 2 类图

1. **至少 2–3 张 `1280×800` 实机截图**（用 Chrome/Edge 调成 1280×800 窗口截即可）：
   - 截图 1：在 Python 官网或 Figma/Bootstrap 文档页上，蓝框高亮 + 气泡指引 + 右下角悬浮球；
   - 截图 2：展开的页内浮窗卡片（输入自然语言目标 + 模型服务选择）；
   - 截图 3：公开控制台 `https://webguide.chuzhitairan.com/console/`（目录快照或 Trace 瀑布流）。
2. **可选 1 张 `440×280` 商店宣传小图**（Chrome Web Store 必填，Edge 推荐；可直接截取官网首屏展示区裁剪）。
