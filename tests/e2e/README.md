# WebGuide AI 测试与浏览器回归地图

WebGuide AI 采用**四层递进的自动化测试与评测体系**，从纯函数逻辑、后端数据库集成、真实 Chromium MV3 扩展行为到可复现 Harness Eval 基准层层把关。真实模型在公网目标站点的抽样表现另见 [真实站点验证记录](../../docs/design/导航Harness-真实站点验证-2026-11-23.md)。

## 四层测试与评测金字塔

| 层级 | 覆盖范围与规模 | 运行命令 | 前置依赖与说明 |
| --- | --- | --- | --- |
| **L1 · Vitest 单元测试** | **23 组** `.test.ts`（`apps/extension` 11 组 + `apps/api` 9 组 + `packages/model-client` 3 组） | `npm test` | 零外部服务依赖；`pretest` 自动先执行 `npm run build:packages`（API 4 组数据库集成块未配 env 时自动跳过） |
| **L2 · MySQL / Redis 集成测试** | **4 组**（`apps/api/tests/` 下 `mysql-governance`、`redis-governance`、`hosted-gateway`、`console`） | 见下方环境变量命令 | 需独立 MySQL `webguide_test` 库（`WG_TEST_MYSQL_URL`）与 Redis 15 号库（`WG_TEST_REDIS_URL`，测试前清空该库）；可选 `WG_TEST_CADDY_URL` 联测 SSE 断连取消 |
| **L3 · Playwright Chromium MV3 E2E** | **16 组** `.spec.ts`（位于本目录 `tests/e2e/`） | `npm run test:e2e` | 首次需 `npx playwright install chromium`；全量命令自动串联 `build:extension` + `build:console` + `playwright test`（单 worker 串行防状态干扰） |
| **L4 · 可复现 Harness Eval** | `scripts/run-eval.mjs` 筛选 6 条 `@harness-eval` 用例，每轮稳定产出 **10 条试次**（覆盖 `off` / `learn` / `reuse` 与阻断反例） | `npm run eval -- --suite benchmark --output tmp/eval/report.json --repeat 3` | 无需模型 Key；`preeval` 自动构建扩展，设 `WG_EVAL_CAPTURE=1` 汇总 DOM 真值、误收尾与首次高亮耗时 |

### L2 数据库集成测试示例

```sh
# 务必指向独立测试库：代码会强制检查库名为 webguide_test 且 Redis 为 15 号库（会执行 FLUSHDB）
WG_TEST_MYSQL_URL="mysql://webguide:<密码>@127.0.0.1:3306/webguide_test" \
WG_TEST_REDIS_URL="redis://:<密码>@127.0.0.1:6379/15" \
npx vitest run apps/api/tests/mysql-governance.test.ts apps/api/tests/redis-governance.test.ts apps/api/tests/hosted-gateway.test.ts apps/api/tests/console.test.ts
```

## 浏览器 E2E 回归地图（16 组 Spec + 3 个共用模块）

| 想验证什么 | 测试 / 模块文件 |
| --- | --- |
| 从开始引导到确认结果的完整闭环，含超时重试与用户补充确认 | [`guide.spec.ts`](guide.spec.ts) |
| 同名控件消歧、屏外入口自动滚入视口、遮挡处理与属性栏切换（含 `@harness-eval` 基准用例） | [`guide-targets.spec.ts`](guide-targets.spec.ts) |
| 到达详情页核验、换页接续、同窗新标签页与开页前复查（含 `@harness-eval` 基准用例） | [`guide-arrival.spec.ts`](guide-arrival.spec.ts) |
| 主标题字号生效核验、模型利用经验与本机经验复用 | [`guide-experience.spec.ts`](guide-experience.spec.ts) |
| 学习同文档改址与跨页步骤、目标改述复用、核对对象及跳转变化 | [`interaction-experience.spec.ts`](interaction-experience.spec.ts) |
| 从已核验的局部跳转提炼文字线索，并用另一份浏览器配置复验命中 | [`arrival-experience.spec.ts`](arrival-experience.spec.ts) |
| 模型内置联网搜索来源归一化与授权开页 | [`guide-search.spec.ts`](guide-search.spec.ts) |
| 跨浏览器配置自动贡献和复用搜索经验与状态路线（含 30 条同起点候选筛选、屏外与延迟渲染控件） | [`shared-lookups.spec.ts`](shared-lookups.spec.ts) |
| 跨配置共享跨页路线、复验完成条件，以及链路改址或控件复位后的回退 | [`shared-navigation.spec.ts`](shared-navigation.spec.ts) |
| 网页内嵌浮窗卡片、悬浮球拖拽与收起、CSP 受限页独立小窗口兜底、浏览器内部页禁用入口 | [`dock.spec.ts`](dock.spec.ts) |
| 原生浏览器侧栏交互、恢复开页设置、首次共享选择弹窗与旧设置迁移 | [`sidepanel.spec.ts`](sidepanel.spec.ts) |
| 17 个模型服务预设切换、自定义接口地址与联网搜索配置 | [`providers.spec.ts`](providers.spec.ts) |
| GitHub、Figma、维基百科等常见真实页面结构回归（含 8 条 `@harness-eval` 正反例与策略配对试次） | [`task-matrix.spec.ts`](task-matrix.spec.ts) |
| 邀请制托管 GitHub 双层 PKCE 登录、SSE 流式引导降级事件与退出后恢复未登录 | [`hosted.spec.ts`](hosted.spec.ts) |
| Phase 3 控制台构建产物（`apps/console/dist`）的公开只读 Demo 模式（零 API 请求）、维护者审核与管理员发布权限、Eval 对比 | [`console.spec.ts`](console.spec.ts) |
| 托管降级后的真实浏览器高亮、DOM 核验与脱敏诊断批次上报，并输出 `trace-batches.json` 供生成公开样例 | [`trace.spec.ts`](trace.spec.ts) |
| **共用夹具**：隔离 Chromium 配置、复制扩展产物、默认全网拦截与 `mockModel` 注入 | [`fixtures.ts`](fixtures.ts) |
| **评测采集辅助**：定义 `@harness-eval` 标签、`reportEval` 试次附件上报与 `correctVisible` 高亮可见性断言 | [`eval-evidence.ts`](eval-evidence.ts) |
| **内存治理辅助**：供 E2E 闭环使用的内存版 v2 经验治理服务与 `/api/v2/experience/*` 路由桥接 | [`v2-directory-helper.ts`](v2-directory-helper.ts) |

## 单跑用例与新手常见踩坑

首次在开发机准备环境和全量验收见 [本机开发说明](../../README.md#本机开发)。如果只想快速复跑某一个测试文件：

```sh
# 1. 跑扩展相关用例前，务必先重新构建扩展（否则会测到旧版产物或报错缺目录）
npm run build:extension
npx playwright test tests/e2e/guide-arrival.spec.ts

# 2. 跑控制台用例前，务必先重新构建控制台（直接读取 apps/console/dist/）
npm run build:console
npx playwright test tests/e2e/console.spec.ts
```

> **为什么单跑 `npx playwright test` 前必须手动构建？** 只有全量命令 `npm run test:e2e` 会在脚本中自动串联 `npm run build:extension && npm run build:console && playwright test`。如果修改了 `packages/shared`、`apps/extension` 或 `apps/console` 后直接运行 `npx playwright test ...`，Playwright 仍会加载上次残留的 `.output/chrome-mv3` 或 `apps/console/dist`，导致改动“看似不生效”。

## `fixtures.ts` 是怎样做到隔离与可控的？

读或写 E2E 用例时，通常只需顺着「准备练习页与模拟回复 → 模拟用户点击/换页 → 断言蓝框位置与状态栏文本」三步看。底层的环境隔离都封装在 [`fixtures.ts`](fixtures.ts) 里：

1. **按用例隔离 Chromium 配置与扩展副本**：每条用例都在 Playwright 输出目录下新建临时 `chromium-*` Profile，并复制一份 `apps/extension/.output/chrome-mv3` 供该用例独占（测试独立小窗口兜底时，仅在临时副本里改写 `dock.html` 跳过内嵌启动，不影响真实产物），结束后自动清理。
2. **默认拦截全部公网与生产服务**：启动后立即注册兜底路由，将未声明的 `http(s)://` 请求直接 `blockedbyclient` 阻断，同时拦截线上共享经验、到达线索与核验接口返回 `503`。用例随后登记的 `context.route(...)` 优先级更高，因此漏配模拟路由时也不会误打真实站点或外泄测试密钥。
3. **等待 MV3 Service Worker 就绪并用 CDP 触发工具栏**：等待后台脚本完成 `chrome.action.onClicked` 监听注册后才开始交互，并通过 CDP `Extensions.triggerAction` 模拟用户真实点击浏览器工具栏按钮。
4. **`mockModel()` 只替身模型端点**：只拦截 `https://webguide-model.example/v1/chat/completions`，浏览器仍完整执行真实的 DOM 快照采集、提示词拼装、Bearer 鉴权与决策校验，同时监听 `requestfailed` 将浏览器取消信号转交给 `AbortController`。
