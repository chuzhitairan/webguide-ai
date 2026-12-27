/**
 * OpenAI Responses API 与 Chat Completions 联网搜索传输适配器。
 *
 * 负责拼装 Responses 接口请求体（含 xAI Grok 参数差异）及提取助手正文与 `url_citation` 引用来源，
 * 并提供 OpenAI 兼容模式下的 `gpt-5-search-api` 搜索参数与引用解析函数。
 */
import { modelOutputTokens } from './model-endpoint.js';
import type { ModelTransport, SearchSource } from './model-transport.js';

type Sources = { type?: string; url?: unknown; title?: unknown; content?: unknown; url_citation?: SearchSource & { content?: unknown } };
type Item = { type?: string; role?: string; phase?: string; status?: string;
  action?: { sources?: Sources[] }; content?: { type?: string; text?: string; annotations?: Sources[] }[] };

export const openAIResponsesTransport: ModelTransport = {
  prepare(config, messages, search) {
    const grok = new URL(config.url).hostname === 'api.x.ai';
    const effort = config.reasoningEffort ?? (grok && config.name === 'grok-4.7' ? 'low' : undefined);
    const body: Record<string, unknown> = {
      model: config.name,
      input: messages,
      store: false,
      stream: false,
      max_output_tokens: modelOutputTokens,
    };
    if (effort) body.reasoning = { effort };
    if (search) {
      body.tools = [{ type: 'web_search' }];
      body.tool_choice = 'auto';
      if (!grok) body.include = ['web_search_call.action.sources'];
    } else if (!grok) {
      body.text = { format: { type: 'json_object' } };
    }
    return {
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + config.key },
      body,
    };
  },
  read(result, search) {
    const response = result as { status?: string; incomplete_details?: { reason?: string }; output?: Item[] } | null;
    const output = Array.isArray(response?.output) ? response.output : [];
    const messages = output.filter(item => item?.type === 'message' && item.role === 'assistant' && item.phase !== 'commentary');
    const text = messages.flatMap(item => Array.isArray(item.content) ? item.content : [])
      .filter(part => part?.type === 'output_text');
    const content = text.map(part => typeof part.text === 'string' ? part.text : '').join('');
    const reply = { ...(content ? { content } : {}),
      ...(response?.status === 'incomplete' && response.incomplete_details?.reason === 'max_output_tokens' ? { truncated: true } : {}) };
    if (!search) return reply;
    const calls = output.filter(item => item?.type === 'web_search_call');
    const completed = calls.filter(call => call.status === 'completed');
    const citations = text.flatMap(part => Array.isArray(part.annotations) ? part.annotations : [])
      .filter(item => item?.type === 'url_citation').map(({ url, title }) => ({ url, title }));
    const sources = [...citations, ...completed.flatMap(call => Array.isArray(call.action?.sources) ? call.action.sources : [])
      .filter(item => item?.type === 'url').map(({ url }) => ({ url }))];
    if (sources.length || completed.length) return { ...reply, sources };
    return calls.some(call => call.status === 'failed') ? { ...reply, searchError: true } : reply;
  },
};

// OpenAI 的 Chat Completions 用专用模型搜索。普通导航继续使用用户选择的模型。
export function openAIChatSearchBody(): Record<string, unknown> {
  return { model: 'gpt-5-search-api', web_search_options: {}, max_completion_tokens: modelOutputTokens, store: false };
}

export function readOpenAIChatSources(choice: unknown): SearchSource[] | undefined {
  const result = choice as { finish_reason?: string; message?: { annotations?: Sources[] } } | null;
  if (result?.finish_reason === 'content_filter' || !Array.isArray(result?.message?.annotations)) return;
  return result.message.annotations.flatMap(item => item?.type === 'url_citation' && typeof item.url_citation?.url === 'string'
    ? [{ url: item.url_citation.url, title: item.url_citation.title,
      ...(item.url_citation.content ? { snippet: item.url_citation.content } : {}) }] : []);
}
