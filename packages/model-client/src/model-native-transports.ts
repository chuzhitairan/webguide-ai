/**
 * Anthropic Messages 与 Google Gemini 原生协议传输适配器集合。
 *
 * 封装 `anthropicTransport`（含浏览器直连所需的 CORS 声明头）、`geminiTransport`（Interactions API）
 * 与 `geminiGenerateTransport`（GenerateContent API），统一完成请求体转换、正文拼接与联网来源抽取。
 */
import { modelOutputTokens } from './model-endpoint.js';
import type { ModelTransport, SearchSource } from './model-transport.js';

type Part = { type?: string; text?: string; thought?: boolean; citations?: Source[]; annotations?: Source[] };
type Source = { type?: string; url?: unknown; title?: unknown; cited_text?: unknown; snippet?: unknown };

function list<T>(value: T[] | undefined): T[] {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function joinText(parts: Part[], type?: string) {
  return parts.filter(part => !part.thought && (!type || part.type === type))
    .map(part => typeof part.text === 'string' ? part.text : '').join('');
}

function sources(items: Source[], type?: string): SearchSource[] {
  return items.filter(item => typeof item?.url === 'string' && (!type || item.type === type))
    .map(({ url, title, snippet, cited_text }) => ({ url, title, ...(snippet ?? cited_text ? { snippet: snippet ?? cited_text } : {}) }));
}

export const anthropicTransport: ModelTransport = {
  prepare(config, messages, search) {
    const [system, ...user] = messages;
    return {
      headers: { 'x-api-key': config.key, 'anthropic-version': '2026-10-21',
        ...(new URL(config.url).origin === 'https://api.anthropic.com' ? { 'anthropic-dangerous-direct-browser-access': 'true' } : {}) },
      body: { model: config.name, system: system.content, messages: user, max_tokens: modelOutputTokens,
        ...(search ? { tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 1 }] } : {}) },
    };
  },
  read(result, search) {
    const response = result as { stop_reason?: string;
      content?: (Part & { content?: Source[] | { type?: string } })[] } | null;
    const parts = list(response?.content);
    const reply = { content: joinText(parts, 'text'), truncated: response?.stop_reason === 'max_tokens' };
    if (!search) return reply;
    const calls = parts.filter(part => part.type === 'web_search_tool_result');
    const citations = sources(parts.flatMap(part => list(part.citations)), 'web_search_result_location');
    const found = sources(calls.flatMap(part => Array.isArray(part.content) ? part.content : []), 'web_search_result');
    const searchError = calls.some(part => !Array.isArray(part.content) && part.content?.type === 'web_search_tool_result_error');
    return { ...reply, ...(calls.length || citations.length ? { sources: [...citations, ...found] } : {}), searchError };
  },
};

export const geminiTransport: ModelTransport = {
  prepare(config, messages, search) {
    const [system, ...user] = messages;
    const headers: Record<string, string> = { 'x-goog-api-key': config.key };
    if (new URL(config.url).pathname.includes('/v1beta/')) headers['api-revision'] = '2026-05-20';
    return {
      headers,
      body: { model: config.name, system_instruction: system.content, store: false,
        input: user.map(message => ({ type: 'text', text: message.content })),
        generation_config: { max_output_tokens: modelOutputTokens },
        ...(search ? { tools: [{ type: 'google_search' }] } : { response_format: { type: 'text', mime_type: 'application/json' } }) },
    };
  },
  read(result, search) {
    const response = result as { status?: string; steps?: { type?: string; content?: Part[]; result?: Source[]; is_error?: boolean }[] } | null;
    const steps = list(response?.steps);
    // 跳过工具执行前的说明，只拼接最后一段模型输出。
    let lastSearch = -1;
    for (const [index, step] of steps.entries()) {
      if (step.type === 'google_search_result' || step.type === 'google_search_call') lastSearch = index;
    }
    const parts = steps.slice(lastSearch + 1).flatMap(step => step.type === 'model_output' ? list(step.content) : []);
    const reply = { content: joinText(parts, 'text'), truncated: response?.status === 'incomplete' };
    if (!search) return reply;
    const calls = steps.filter(step => step.type === 'google_search_result');
    const citations = sources(parts.flatMap(part => list(part.annotations)), 'url_citation');
    const found = sources(calls.filter(call => !call.is_error).flatMap(call => list(call.result)));
    return { ...reply, ...(calls.length || citations.length ? { sources: [...citations, ...found] } : {}),
      searchError: calls.some(call => call.is_error === true) };
  },
};

export const geminiGenerateTransport: ModelTransport = {
  prepare(config, messages, search) {
    const [system, ...user] = messages;
    return {
      headers: { 'x-goog-api-key': config.key },
      body: { systemInstruction: { parts: [{ text: system.content }] },
        contents: [{ role: 'user', parts: user.map(message => ({ text: message.content })) }],
        generationConfig: { maxOutputTokens: modelOutputTokens, ...(search ? {} : { responseMimeType: 'application/json' }) },
        ...(search ? { tools: [{ googleSearch: {} }] } : {}) },
    };
  },
  read(result, search) {
    const response = result as { candidates?: { finishReason?: string; content?: { parts?: Part[] };
      groundingMetadata?: { groundingChunks?: { web?: { uri?: unknown; title?: unknown } }[] } }[] } | null;
    const candidate = list(response?.candidates)[0];
    const reply = { content: joinText(list(candidate?.content?.parts)), truncated: candidate?.finishReason === 'MAX_TOKENS' };
    if (!search) return reply;
    const chunks = candidate?.groundingMetadata?.groundingChunks;
    return { ...reply, ...(Array.isArray(chunks) ? { sources: list(chunks).flatMap(chunk => chunk.web
      ? [{ url: chunk.web.uri, title: chunk.web.title }] : []) } : {}), searchError: candidate?.finishReason === 'TOO_MANY_TOOL_CALLS' };
  },
};
