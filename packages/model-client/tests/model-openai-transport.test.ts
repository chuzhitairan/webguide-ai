import { describe, expect, it } from 'vitest';
import { openAIChatSearchBody, openAIResponsesTransport, readOpenAIChatSources } from '../src/model-openai-transport.js';

const config = { url: 'https://api.openai.com/v1/responses', name: 'gpt-6-luna', key: 'key' };
const messages = [
  { role: 'system', content: 'Return a JSON guide decision.' },
  { role: 'user', content: '{"goal":"Find the documentation"}' },
  { role: 'user', content: '{"page":{"nodes":[]}}' },
] as const;
const decision = '{"kind":"keep"}';
const citation = { url: 'https://example.com/docs', title: 'Documentation' };

describe('OpenAI Responses', () => {
  it('将引导消息和推理强度传给 Responses 的 JSON 模式', () => {
    const request = openAIResponsesTransport.prepare({ ...config, reasoningEffort: 'low' }, messages, false);
    expect(request).toEqual({
      headers: { 'content-type': 'application/json', authorization: 'Bearer key' },
      body: {
        model: 'gpt-6-luna', input: messages, store: false, stream: false, max_output_tokens: 4_096,
        reasoning: { effort: 'low' },
        text: { format: { type: 'json_object' } },
      },
    });
  });

  it('按需联网并请求工具来源', () => {
    const { body } = openAIResponsesTransport.prepare(config, messages, true);
    expect(body).toMatchObject({
      model: 'gpt-6-luna', input: messages, store: false,
      tools: [{ type: 'web_search' }], tool_choice: 'auto', include: ['web_search_call.action.sources'],
    });
    expect(body).not.toHaveProperty('text');
    expect(body).not.toHaveProperty('reasoning');
  });

  it('模型没有搜索时，读取最终消息中的文本片段', () => {
    const result = { status: 'completed', output: [
      { type: 'message', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: 'Looking...' }] },
      { type: 'reasoning', summary: [{ type: 'summary_text', text: 'Reasoning' }] },
      { type: 'message', role: 'assistant', phase: 'final_answer', content: [
        { type: 'output_text', text: '{"kind":' }, { type: 'output_text', text: '"keep"}' },
      ] },
    ] };
    expect(openAIResponsesTransport.read(result, true)).toEqual({ content: decision });
  });

  it('优先使用标记的引用，并补充已完成搜索的 URL 来源', () => {
    const toolSource = { type: 'url', url: 'https://example.com/other' };
    const result = { status: 'completed', output: [
      { type: 'web_search_call', status: 'completed', action: { type: 'search', sources: [toolSource] } },
      { type: 'web_search_call', status: 'failed', action: { type: 'search', sources: [
        { type: 'url', url: 'https://example.com/failed' },
      ] } },
      { type: 'message', role: 'assistant', content: [
        { type: 'output_text', text: 'https://example.com/unverified', annotations: [
          { type: 'url_citation', ...citation }, { type: 'file_citation', url: 'https://example.com/file' },
        ] },
      ] },
    ] };
    expect(openAIResponsesTransport.read(result, true).sources).toEqual([citation, { url: toolSource.url }]);
    expect(openAIResponsesTransport.read(result, true).searchError).toBeUndefined();
    expect(openAIResponsesTransport.read(result, false).sources).toBeUndefined();
  });

  it('区分无来源、工具错误和达到生成上限', () => {
    expect(openAIResponsesTransport.read({ output: [
      { type: 'web_search_call', status: 'completed', action: { type: 'search' } },
    ] }, true).sources).toEqual([]);
    expect(openAIResponsesTransport.read({ output: [
      { type: 'web_search_call', status: 'failed' },
    ] }, true)).toEqual({ searchError: true });
    expect(openAIResponsesTransport.read({
      status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [],
    }, false)).toEqual({ truncated: true });
  });
});

describe('OpenAI Chat Completions 联网搜索', () => {
  it('使用兼容联网的专用模型及生成额度', () => {
    expect(openAIChatSearchBody()).toEqual({
      model: 'gpt-5-search-api', web_search_options: {}, max_completion_tokens: 4_096, store: false,
    });
  });

  it('只读取结构化 URL 引用', () => {
    const message = { content: 'https://example.com/unverified', annotations: [
      { type: 'url_citation', url_citation: citation },
      { type: 'url_citation', url: 'https://example.com/invalid-annotation' },
    ] };
    expect(readOpenAIChatSources({ finish_reason: 'stop', message })).toEqual([citation]);
    expect(readOpenAIChatSources({ finish_reason: 'content_filter', message })).toBeUndefined();
    expect(readOpenAIChatSources({ finish_reason: 'stop', message: { content: message.content } })).toBeUndefined();
  });
});
