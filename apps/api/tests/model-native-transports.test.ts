import { describe, expect, it } from 'vitest';
import { anthropicTransport, geminiGenerateTransport, geminiTransport } from '../src/model-native-transports.js';

const key = 'test-only-key';
const messages = [
  { role: 'system', content: '输出一个 JSON 对象。' },
  { role: 'user', content: '{"goal":"找到设置"}' },
  { role: 'user', content: '{"page":{"title":"示例"}}' },
] as const;
const answer = '{"kind":"wait","instruction":"正在核对。"}';

describe('Claude Messages 适配', () => {
  const config = { url: 'https://api.anthropic.com/v1/messages', name: 'claude-sonnet-4-6', key };

  it('独立传递系统提示，并仅在搜索模式提供内置工具', () => {
    const ordinary = anthropicTransport.prepare(config, messages, false);
    expect(new Headers(ordinary.headers).get('x-api-key')).toBe(key);
    expect(new Headers(ordinary.headers).get('anthropic-version')).toBe('2026-10-21');
    expect(ordinary.body).toEqual({
      model: config.name,
      system: messages[0].content,
      messages: messages.slice(1),
      max_tokens: 4096,
    });
    expect(anthropicTransport.prepare(config, messages, true).body).toMatchObject({
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 1 }],
    });
  });

  it('合并文本，优先读取引用，并识别成功 HTTP 响应内的搜索错误', () => {
    const result = {
      stop_reason: 'end_turn',
      content: [
        { type: 'thinking', thinking: '内部推理' },
        { type: 'web_search_tool_result', content: [
          { type: 'web_search_result', url: 'https://example.test/result', title: '搜索结果' },
        ] },
        { type: 'web_search_tool_result', content: {
          type: 'web_search_tool_result_error', error_code: 'too_many_requests',
        } },
        { type: 'text', text: '{"kind":"wait",', citations: [
          { type: 'web_search_result_location', url: 'https://example.test/source', title: '引用', cited_text: '引用片段' },
        ] },
        { type: 'text', text: '"instruction":"正在核对。"}' },
      ],
    };
    expect(anthropicTransport.read(result, true)).toMatchObject({
      content: answer,
      sources: [
        { url: 'https://example.test/source', title: '引用', snippet: '引用片段' },
        { url: 'https://example.test/result', title: '搜索结果' },
      ],
      searchError: true,
    });
    expect(anthropicTransport.read(result, false).sources).toBeUndefined();
  });

  it('将 max_tokens 标记为截断', () => {
    expect(anthropicTransport.read({ stop_reason: 'max_tokens', content: [] }, false).truncated).toBe(true);
  });
});

describe('Gemini Interactions 适配', () => {
  const config = { url: 'https://generativelanguage.googleapis.com/v1/interactions', name: 'gemini-3.8-flash', key };

  it('发送独立的提示与用户内容，并关闭服务端会话存储', () => {
    const ordinary = geminiTransport.prepare(config, messages, false);
    expect(new Headers(ordinary.headers).get('x-goog-api-key')).toBe(key);
    expect(ordinary.body).toEqual({
      model: config.name,
      system_instruction: messages[0].content,
      input: [{ type: 'text', text: messages[1].content }, { type: 'text', text: messages[2].content }],
      store: false,
      generation_config: { max_output_tokens: 4096 },
      response_format: { type: 'text', mime_type: 'application/json' },
    });
  });

  it('只在 beta 请求中显式选定工具步骤的 API 修订版', () => {
    const stable = geminiTransport.prepare(config, messages, true);
    const beta = geminiTransport.prepare({ ...config, url: config.url.replace('/v1/', '/v1beta/') }, messages, true);
    expect(new Headers(stable.headers).has('api-revision')).toBe(false);
    expect(new Headers(beta.headers).get('api-revision')).toBe('2026-05-20');
    expect(beta.body).toMatchObject({ tools: [{ type: 'google_search' }] });
    expect(beta.body).not.toHaveProperty('response_format');
  });

  it('读取工具后的连续文本块与类型化搜索来源', () => {
    const result = {
      status: 'completed',
      steps: [
        { type: 'model_output', content: [{ type: 'text', text: '我要先查一查。' }] },
        { type: 'google_search_call', id: 'search_001' },
        { type: 'google_search_result', call_id: 'search_001', result: [
          { search_suggestions: '<a href="https://example.test/untrusted">搜索提示</a>' },
          { url: 'https://example.test/result', title: '搜索结果', snippet: '结果片段' },
        ] },
        { type: 'model_output', content: [{ type: 'text', text: '{"kind":"wait",' }] },
        { type: 'model_output', content: [{ type: 'text', text: '"instruction":"正在核对。"}', annotations: [
          { type: 'url_citation', url: 'https://example.test/source', title: '引用', start_index: 0, end_index: 28 },
          { type: 'file_citation', url: 'https://example.test/file', title: '文件' },
        ] }] },
      ],
    };
    expect(geminiTransport.read(result, true)).toMatchObject({
      content: answer,
      sources: [
        { url: 'https://example.test/source', title: '引用' },
        { url: 'https://example.test/result', title: '搜索结果', snippet: '结果片段' },
      ],
    });
  });

  it('将暂未完成的交互标为截断，仅依据搜索工具标记错误', () => {
    expect(geminiTransport.read({ status: 'incomplete', steps: [
      { type: 'google_search_result', call_id: 'search_001', result: [], is_error: true },
    ] }, true)).toMatchObject({ truncated: true, searchError: true });
    const empty = geminiTransport.read({ status: 'completed', steps: [
      { type: 'google_search_result', call_id: 'search_001', result: [] },
      { type: 'model_output', content: [{ type: 'text', text: '{"url":"https://example.test/unverified"}' }] },
    ] }, true);
    expect(empty.sources ?? []).toEqual([]);
    expect(empty.searchError).not.toBe(true);
  });
});

describe('Gemini GenerateContent 适配', () => {
  const config = { url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
    name: 'gemini-2.5-flash', key };

  it('模型名已在地址中，普通模式要求 JSON，搜索模式传递 Google Search 工具', () => {
    const ordinary = geminiGenerateTransport.prepare(config, messages, false);
    expect(new Headers(ordinary.headers).get('x-goog-api-key')).toBe(key);
    expect(ordinary.body).toEqual({
      systemInstruction: { parts: [{ text: messages[0].content }] },
      contents: [{ role: 'user', parts: [{ text: messages[1].content }, { text: messages[2].content }] }],
      generationConfig: { maxOutputTokens: 4096, responseMimeType: 'application/json' },
    });
    expect(geminiGenerateTransport.prepare(config, messages, true).body).toMatchObject({
      generationConfig: { maxOutputTokens: 4096 },
      tools: [{ googleSearch: {} }],
    });
  });

  it('跳过推理内容，并从当前候选的搜索元数据读取网页来源', () => {
    const result = { candidates: [{
      finishReason: 'STOP',
      content: { role: 'model', parts: [{ text: '内部推理', thought: true }, { text: answer }] },
      groundingMetadata: { groundingChunks: [
        { web: { uri: 'https://example.test/source', title: '来源' } },
        { retrievedContext: { uri: 'https://example.test/file', title: '文件' } },
      ] },
    }] };
    expect(geminiGenerateTransport.read(result, true)).toMatchObject({
      content: answer,
      sources: [{ url: 'https://example.test/source', title: '来源' }],
    });
    expect(geminiGenerateTransport.read(result, false).sources).toBeUndefined();
  });

  it('识别输出上限和工具调用上限', () => {
    expect(geminiGenerateTransport.read({ candidates: [{ finishReason: 'MAX_TOKENS' }] }, false).truncated).toBe(true);
    expect(geminiGenerateTransport.read({ candidates: [{ finishReason: 'TOO_MANY_TOOL_CALLS' }] }, true).searchError).toBe(true);
  });
});
