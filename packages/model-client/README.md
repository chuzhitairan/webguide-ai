# `@webguide/model-client`（统一模型客户端与多协议适配层）

WebGuide AI 的统一 LLM 调用与多厂商协议适配层，仅依赖 [`@webguide/shared`](../shared/README.md)。它**同时被“扩展直连模式”（用户在浏览器填个人 Key）和“API 托管网关”（`apps/api` 服务端代理）复用**——通过可注入的 `fetch` 参数与标准 `AbortSignal`，两端共用同一套提示词拼装、联网搜索来源归一化和错误分类契约，不绑定浏览器或 Node 专属运行时。

```mermaid
flowchart LR
  Caller["扩展直连 / API 托管网关"] --> Guide["guide.ts（编排、提示词、来源归一化与三层报错）"]
  Guide --> EP["model-endpoint.ts（识别端点协议与搜索方言）"]
  EP --> Tr["model-transport.ts（协议分发入口）"]
  Tr --> OpenAI["OpenAI Chat & Responses（含 Grok）"]
  Tr --> Native["Anthropic Messages / Gemini 原生"]
  Tr --> Qwen["DashScope（通义百炼）"]
```

## 包导出入口

| 导出路径 | 核心导出 | 作用 |
| --- | --- | --- |
| `@webguide/model-client/guide` | `createModelGuide`、`configureModel`、`ModelRequestError`、`requestsWebSearch`、`ModelConfig`、`ModelFailure` | 导航推理主入口，供扩展直连与 API 托管网关调用 |
| `@webguide/model-client/model-endpoint` | `modelEndpoint`、`parseModelAddress`、`modelOutputTokens`（固定 `4096`） | HTTPS 端点合法性校验与协议/联网能力识别 |
| `@webguide/model-client/model-transport` | `selectModelTransport`、`configureModel`、`ModelTransport` | 底层多厂商协议分发与请求/响应转换 |

## 源码文件分工

| 文件 | 职责说明 |
| --- | --- |
| `src/guide.ts` | 请求编排核心：整理页面证据、补看结果与 `interactionOptions`，按需拼装系统提示词，将联网结果归一化为最多 6 条去重 HTTPS 来源（`{ id, url, title, snippet }`），并按三层分类抛出 `ModelRequestError` |
| `src/guide-prompts.ts` | 模块化系统提示词片段集合：按当前轮次是否含终点条件、明确联网检索、授权开页、多步路线候选或最近点击核对按需拼装，避免无关规则挤占上下文 |
| `src/model-endpoint.ts` | 按 HTTPS URL 路径后缀识别 5 套原生接口（`/responses`、`/messages`、`/interactions`、`:generateContent`、`/text-generation/generation`），其余归为 `chat-completions` 并按域名识别 5 种联网搜索方言（OpenAI / DeepSeek / GLM / Doubao / OpenRouter） |
| `src/model-transport.ts` | 协议分发总入口、`configureModel` 地址规范化，以及通用 OpenAI 兼容 **Chat Completions** 传输层（屏蔽各厂商推理参数与 JSON 模式差异） |
| `src/model-openai-transport.ts` | OpenAI **Responses API** 原生协议适配（兼容 xAI Grok）及 OpenAI Chat Completions 联网搜索请求与引用解析 |
| `src/model-native-transports.ts` | Anthropic **Messages**（含浏览器直连头与 `web_search_20250305`）、Google Gemini **Interactions** 与 **GenerateContent** 三套原生协议适配 |
| `src/model-qwen-transport.ts` | 阿里云百炼 **DashScope** 原生协议适配（`enable_thinking`、`enable_search` 与 `search_info` 来源抽取） |

### 6 套协议与三层错误上报

- **6 套传输协议**：通用 **OpenAI Chat Completions** 兼容协议 + **5 套厂商原生协议**（OpenAI Responses、Anthropic Messages、Gemini Interactions、Gemini GenerateContent、DashScope），屏蔽各家搜索字段差异并统一归一化来源。
- **三层 `ModelRequestError` 分类**（供扩展重试策略与托管网关熔断器精确区分故障位置）：
  1. **网络与 HTTP 状态层**：`model-connection`（网络失败）、`model-http`（含 `upstreamStatus`）。
  2. **响应体与文本抽取层**：`model-body`、`model-empty`、`model-truncated`、`search-not-configured`、`search-failed`。
  3. **导航决策 JSON 解析层**：`model-json`、`model-truncated`（被 `max_output_tokens` 截断的半截 JSON）。

## 构建与单元测试

以下命令在**仓库根目录**执行：

```sh
# 1. 修改源码后编译（会先自动校验并编译 @webguide/shared）
npm run build:packages

# 2. 运行本包 3 组传输层单元测试（OpenAI / 原生协议 / 通义 DashScope）
npx vitest run packages/model-client/

# 3. 可选：联跑调用方（扩展与 API）对模型客户端的回归测试
npx vitest run apps/api/tests/model-guide.test.ts apps/extension/src/guide/__tests__/model-client.test.ts
```
