# `@webguide/console`（经验治理、Trace 与 Eval 控制台）

WebGuide AI 的 Phase 3 Web 控制台，基于 **React 19 + TypeScript + Vite 8** 构建，默认部署在站点子路径 `/console/`（`vite.config.ts` 中 `base: '/console/'`），复用了扩展端主题令牌（`apps/extension/src/ui/theme.css`）。

## 三大视图与源码布局

| 视图路径 | 源码文件 | 核心能力 |
| --- | --- | --- |
| `/console/`（经验治理） | `src/Governance.tsx` | 未登录或普通 `user` 展示脱敏目录快照；`maintainer` / `admin` 登录后可查看全站世代、30 天命中/失配趋势、冲突与停用列表，支持候选审核（`maintainer`）、两段式变更预览与发布/停用/恢复/回滚（`admin`，遇 409 世代冲突自动刷新） |
| `/console/trace`（Agent Trace） | `src/Trace.tsx` | 按相对毫秒偏移绘制单次引导各阶段瀑布流（页面观察、补看、缓存、经验、模型、降级、重试、DOM 核验、终态），展开查看托管模型尝试、响应头耗时与 Token 结算；登录后按页查看本人上传的诊断记录 |
| `/console/eval`（Harness Eval） | `src/Eval.tsx` | 展示可复现评测指标（完成率、误收尾、首次高亮 P50/P95、模型调用数），支持同报告内策略对比（关闭经验 vs 首次学习 vs 复用经验）；`maintainer` / `admin` 登录后可跨档案对比（强制校验套件、来源、浏览器与种子一致） |
| 入口与公共封装 | `src/main.tsx`、`src/api.ts`、`src/styles.css` | 路由切换、GitHub OAuth 跳转安全校验、登录后「我的托管用量」面板、同源请求与 CSRF 头统一封装 |

## 公开只读 Demo 模式 vs 登录实时模式

| 维度 | 公开只读 Demo 模式 | GitHub OAuth 登录后实时模式 |
| --- | --- | --- |
| 触发方式 | 未登录自动回退，或访问 `?mode=demo`（显式跳过 `/api/v2/console/session` 探活，零 API 请求） | 点击「用 GitHub 登录」完成同源 OAuth 回调 |
| 数据来源 | 随前端打包的静态快照 `public/demo/{directory,trace,eval}.json`（前端用 `@webguide/shared` 逐字段校验） | 在线 Fastify API（`/api/v2/console/*` 与 `/api/v2/admin/experience/*`） |
| 认证与防护 | 零数据库、零登录依赖，适合公开演示与离线答辩 | 同源 HttpOnly Cookie（`credentials: 'same-origin'`）+ 写请求强制携带 `X-WebGuide-CSRF` + RBAC 角色隔离 |

> **Caddy 路径重写说明**：`src/Governance.tsx` 前端请求固定发往 `/api/v2/admin/experience/*`。线上网关 [webguide.caddy](../../deploy/trials/webguide.caddy) 会把公网发往该前缀的请求透明改写为 `/api/v2/console/experience/*`（强制走 Web 会话 Cookie + CSRF + RBAC），从而把后端仅认静态 Bearer 令牌的内网 CLI 接口完全隔离在容器私网内。

## 本地开发、构建与测试

以下命令在**仓库根目录**执行：

```sh
# 1. 若修改过 packages/shared，先编译共享包
npm run build:packages

# 2. 启动控制台 Vite 开发服务器（可访问 http://localhost:5173/console/?mode=demo 零后端预览）
npm run dev -w @webguide/console

# 3. 生产构建至 apps/console/dist/（会自动触发 prebuild:console 构建共享包）
npm run build:console

# 4. 类型检查与 Playwright 控制台端到端回归（运行 E2E 前必须先 build:console）
npm run typecheck -w @webguide/console
npx playwright test tests/e2e/console.spec.ts
```

## 更新三份公开演示快照

构建前可按需刷新 `apps/console/public/demo/` 下的脱敏快照，人工核对内容后再复制到对应位置并执行 `npm run build:console`：

| 静态快照文件 | 生成来源与命令 |
| --- | --- |
| `public/demo/directory.json` | 在 API 容器内执行 `node apps/api/dist/console/publish-directory.js /data/directory.json <公开站点...>`，核对后复制 |
| `public/demo/trace.json` | 先运行 `npm run test:e2e -- tests/e2e/trace.spec.ts --output=tmp/trace-sample`，再执行 `node scripts/publish-trace-demo.mjs <trace-batches.json> tmp/trace.json` |
| `public/demo/eval.json` | 先运行 `npm run eval -- --suite benchmark --output tmp/eval/report.json --repeat 3`，再执行 `node scripts/publish-eval-demo.mjs tmp/eval/report.json tmp/eval/public.json` |

线上发布静态目录与 Caddy 配置方法见 [服务器部署指南](../../deploy/trials/README.md#怎么部署) 与 [ADR-003 控制台设计](../../docs/design/ADR-003-控制台与可复现评测.md)。
