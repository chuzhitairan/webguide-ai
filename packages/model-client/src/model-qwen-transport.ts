/**
 * 阿里云百炼 DashScope 原生接口（通义千问）传输适配器。
 *
 * 负责按模型版本配置 JSON 输出与思考开关（`enable_thinking`），并仅从上游响应的
 * `search_info.search_results` 元数据中提取联网来源，避免采信模型正文里未经核验的网址。
 */
import { modelOutputTokens } from './model-endpoint.js';
import type { ModelTransport, SearchSource } from './model-transport.js';

interface DashScopeReply {
  code?: unknown;
  output?: {
    choices?: { finish_reason?: unknown; message?: { content?: unknown } }[];
    search_info?: { search_results?: unknown[] };
  };
}

export const qwenTransport: ModelTransport = {
  prepare(config, messages, search) {
    const supportsJson = /^qwen-(?:plus|flash|max|turbo)(?:-latest|-\d{4}-\d{2}-\d{2})?$/.test(config.name);
    const supportsThinkingToggle = /^qwen-(?:plus|flash)(?:-latest)?$/.test(config.name);
    return {
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + config.key },
      body: {
        model: config.name,
        input: { messages },
        // DashScope 通过 HTTP 请求头开启流式输出；这里使用默认的单次 JSON 响应。
        parameters: {
          result_format: 'message',
          max_tokens: modelOutputTokens,
          ...(supportsThinkingToggle ? { enable_thinking: false } : {}),
          ...(search ? { enable_search: true, search_options: { enable_source: true } }
            : supportsJson ? { response_format: { type: 'json_object' } } : {}),
        },
      },
    };
  },
  read(result, search) {
    const response = result as DashScopeReply | null;
    const output = response?.output;
    const choice = Array.isArray(output?.choices) ? output.choices[0] : undefined;
    const searchResults = output?.search_info?.search_results;
    const reply = { content: choice?.message?.content, truncated: choice?.finish_reason === 'length' };
    if (!search || choice?.finish_reason === 'content_filter') return reply;
    if (typeof response?.code === 'string' && response.code) return { ...reply, searchError: true };
    if (!Array.isArray(searchResults)) return reply;

    // 搜索元数据里携带的是服务商返回的真实来源网址；模型正文里的网址可能未经核验，不能直接使用。
    const sources: SearchSource[] = [];
    for (const source of searchResults) {
      if (source && typeof source === 'object' && 'url' in source && 'title' in source) {
        sources.push({ url: source.url, title: source.title });
      }
    }
    return { ...reply, sources };
  },
};
