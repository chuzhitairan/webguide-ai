/**
 * 多厂商模型传输层的统一适配与分发入口：
 * 1. 先按接口 URL 路径后缀（经由 `modelEndpoint`）分派到各厂商原生协议
 *    （OpenAI Responses、Anthropic Messages、Gemini Interactions / GenerateContent、DashScope）；
 * 2. 其余地址统一走 OpenAI 兼容的 Chat Completions 传输层，并按域名覆写差异化的
 *    推理参数、JSON 模式开关与联网搜索协议（如禁用 OpenRouter 账户级旧搜索插件）。
 */
import { anthropicTransport, geminiGenerateTransport, geminiTransport } from './model-native-transports.js';
import { openAIChatSearchBody, openAIResponsesTransport, readOpenAIChatSources } from './model-openai-transport.js';
import { qwenTransport } from './model-qwen-transport.js';
import { modelEndpoint, modelOutputTokens, parseModelAddress } from './model-endpoint.js';
import type { ChatSearchProtocol, NativeModelProtocol } from './model-endpoint.js';

export interface ModelConfig {
  url: string;
  name: string;
  key: string;
  reasoningEffort?: string;
}

export type GuideMessage = { role: 'system' | 'user'; content: string };
export type SearchSource = { url: unknown; title?: unknown; snippet?: unknown };
export type ModelReply = { content?: unknown; truncated?: boolean; sources?: SearchSource[]; searchError?: boolean };
export type ModelTransport = {
  prepare(config: ModelConfig, messages: readonly GuideMessage[], search: boolean): { headers: Record<string, string>; body: unknown };
  read(result: unknown, search: boolean): ModelReply;
};

const nativeTransports: Record<NativeModelProtocol, ModelTransport> = {
  responses: openAIResponsesTransport, messages: anthropicTransport, interactions: geminiTransport,
  'generate-content': geminiGenerateTransport, dashscope: qwenTransport,
};

export function configureModel(base: string, name: string, key: string, reasoningEffort?: string): ModelConfig {
  const url = parseModelAddress(base);
  const model = name.trim();
  if (!url) {
    throw new Error('模型 API 地址需要使用 HTTPS，且只包含域名和接口路径。');
  }
  if (!model || !key.trim()) throw new Error('请填写模型名称和 API 密钥。');
  let path = url.pathname.replace(/\/+$/, '');
  const { protocol } = modelEndpoint(url);
  // 自定义地址可以写完整接口，也可以沿用原来的 Chat Completions 基础地址。
  if (protocol === 'generate-content') {
    const shortName = model.replace(/^models\//, '');
    if (!/^[a-z0-9_.-]+$/i.test(shortName)) throw new Error('请填写有效的 Gemini 模型名称。');
    path = path.replace(/\/models\/[^/]+:generateContent$/, `/models/${shortName}:generateContent`);
  } else if (protocol === 'chat-completions' && !path.endsWith('/chat/completions')) {
    path = (path || (url.hostname === 'api.openai.com' ? '/v1' : '')) + '/chat/completions';
  }
  url.pathname = path;
  return { url: url.href, name: model, key: key.trim(), ...(reasoningEffort ? { reasoningEffort } : {}) };
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(object) : [];
}

function readDeepSeekSearch(message: Record<string, unknown>): Pick<ModelReply, 'sources' | 'searchError'> {
  const calls = records(message.server_tool_calls).flatMap(step => records(step.calls))
    .filter(call => call.type === 'deepseek_web_search');
  if (!calls.length) return {};
  const sources = calls.filter(call => call.status === 'completed').flatMap(call => records(call.sources))
    .map(({ url, title, snippet }) => ({ url, title, snippet }));
  return { sources, searchError: calls.every(call => call.status === 'failed' || call.status === 'error') };
}

type ChatSearch = {
  body: Record<string, unknown>;
  read(result: Record<string, unknown>, choice: Record<string, unknown>, message: Record<string, unknown>): Pick<ModelReply, 'sources' | 'searchError'>;
};

function citationSearch(body: Record<string, unknown>): ChatSearch {
  return { body, read: (_result, choice) => ({ sources: readOpenAIChatSources(choice) }) };
}

const deepSeekSearch: ChatSearch = {
  body: { tools: [{ type: 'deepseek_web_search' }], thinking: { type: 'disabled' }, response_format: { type: 'text' } },
  read: (_result, _choice, message) => readDeepSeekSearch(message),
};

const glmSearch: ChatSearch = {
  body: { tools: [{ type: 'web_search', web_search: { enable: true, search_engine: 'search_pro', search_result: true, count: 5 } }] },
  read: result => ({ sources: Array.isArray(result.web_search) ? records(result.web_search)
    .map(({ link, title, content }) => ({ url: link, title, snippet: content })) : undefined }),
};

const chatSearchTools: Record<ChatSearchProtocol, ChatSearch> = {
  openai: citationSearch(openAIChatSearchBody()),
  deepseek: deepSeekSearch,
  glm: glmSearch,
  doubao: citationSearch({ web_search_options: {} }),
  openrouter: citationSearch({ tools: [{ type: 'openrouter:web_search', parameters: { max_total_results: 6 } }] }),
};

// OpenAI 兼容服务在 Chat Completions 下仍有厂商差异：这里按主机名覆写推理参数和 JSON 输出模式。
function ordinaryChatOptions(config: ModelConfig, hostname: string): Record<string, unknown> {
  const json = { response_format: { type: 'json_object' }, reasoning_effort: config.reasoningEffort };
  switch (hostname) {
    case 'api.minimax.cn':
    case 'api.minimax.io':
    case 'api.minimaxi.com':
      return { reasoning_split: true, reasoning_effort: config.reasoningEffort ?? (config.name === 'MiniMax-M3.1-Flash' ? 'low' : undefined) };
    case 'ark.cn-beijing.volces.com':
      return { ...json, ...(config.name.startsWith('doubao-seed-2-1-') ? { thinking: { type: 'disabled' } } : {}) };
    case 'qianfan.baidubce.com':
      return { ...json, ...(config.name === 'ernie-5.5-flash-preview' ? { thinking: { type: 'disabled' } } : {}) };
    case 'tokenhub.tencentmaas.com':
      return {};
    case 'api.groq.com':
      return { ...json, reasoning_effort: config.reasoningEffort ?? (config.name.startsWith('openai/gpt-oss-') ? 'low' : undefined) };
    default:
      return json;
  }
}

function chatTransport(url: URL, searchTool?: ChatSearch): ModelTransport {
  return {
    prepare(config, messages, search) {
      const hostname = url.hostname;
      const body = { model: config.name, messages, stream: false,
        ...(hostname === 'api.openai.com' || hostname === 'api.groq.com'
          ? { max_completion_tokens: modelOutputTokens } : { max_tokens: modelOutputTokens }),
        // 保持联网能力完全受扩展开关控制：显式关闭 OpenRouter 账户可能预设的旧 web 搜索插件，
        // 避免普通导航请求在未经授权时被上游悄悄联网。
        ...(hostname === 'openrouter.ai' ? { plugins: [{ id: 'web', enabled: false }] } : {}) };
      const options = search && searchTool ? searchTool.body : ordinaryChatOptions(config, hostname);
      return { headers: { authorization: 'Bearer ' + config.key }, body: { ...body, ...options } };
    },
    read(result, search) {
      const response = object(result);
      const choice = records(response.choices)[0] ?? {};
      const message = object(choice.message);
      const content = Array.isArray(message.content)
        ? records(message.content).filter(part => part.type === 'text').map(part => part.text).join('') : message.content;
      const reply = { content, truncated: choice.finish_reason === 'length' };
      if (!search || choice.finish_reason === 'content_filter') return reply;
      return { ...reply, ...searchTool?.read(response, choice, message) };
    },
  };
}

export function selectModelTransport(address: string): { transport: ModelTransport; search: boolean } {
  const url = new URL(address);
  const endpoint = modelEndpoint(url);
  if (endpoint.protocol !== 'chat-completions') return { transport: nativeTransports[endpoint.protocol], search: true };
  const search = endpoint.search && chatSearchTools[endpoint.search];
  return { transport: chatTransport(url, search), search: Boolean(search) };
}
