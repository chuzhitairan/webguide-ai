import { describe, expect, it } from 'vitest';
import { qwenTransport } from '../src/model-qwen-transport.js';

const config = {
  url: 'https://dashscope.aliyuncs.com/api/v1/services/aigc/text-generation/generation',
  name: 'qwen-plus',
  key: 'test-key',
};
const messages = [
  { role: 'system', content: '只输出 JSON。' },
  { role: 'user', content: '{"goal":"找到入口"}' },
  { role: 'user', content: '{"page":{}}' },
] as const;

describe('DashScope native text generation', () => {
  it('authenticates a synchronous JSON request with the original message roles', () => {
    expect(qwenTransport.prepare(config, messages, false)).toEqual({
      headers: { 'content-type': 'application/json', authorization: 'Bearer test-key' },
      body: {
        model: 'qwen-plus',
        input: { messages },
        parameters: {
          result_format: 'message',
          max_tokens: 4096,
          enable_thinking: false,
          response_format: { type: 'json_object' },
        },
      },
    });
  });

  it('asks for search sources while letting the model decide whether it needs search', () => {
    const { body } = qwenTransport.prepare(config, messages, true);
    expect(body).toMatchObject({
      parameters: { enable_search: true, search_options: { enable_source: true } },
    });
    expect(body).not.toHaveProperty('parameters.search_options.forced_search');
    expect(body).not.toHaveProperty('parameters.response_format');
  });

  it('reads the assistant response and token limit from native choices', () => {
    const reply = qwenTransport.read({ output: { choices: [{
      finish_reason: 'length', message: { role: 'assistant', content: '{"kind":' },
    }] } }, false);
    expect(reply).toMatchObject({ content: '{"kind":', truncated: true });
  });

  it('keeps only provider search metadata as candidate source links', () => {
    const result = {
      output: {
        choices: [{
          finish_reason: 'stop',
          message: { role: 'assistant', content: '也可以打开 https://example.com/invented' },
        }],
        search_info: {
          search_results: [null, { title: '文档', url: 'https://example.com/docs', index: 1, site_name: '示例' }],
        },
      },
    };
    expect(qwenTransport.read(result, true).sources).toEqual([{ title: '文档', url: 'https://example.com/docs' }]);
    expect(qwenTransport.read(result, false).sources).toBeUndefined();
    expect(qwenTransport.read({ output: { choices: result.output.choices } }, true).sources).toBeUndefined();
  });

  it('does not return sources when DashScope blocks the assistant response', () => {
    const reply = qwenTransport.read({ output: {
      choices: [{ finish_reason: 'content_filter', message: { role: 'assistant', content: '' } }],
      search_info: { search_results: [{ title: '文档', url: 'https://example.com/docs' }] },
    } }, true);
    expect(reply.sources).toBeUndefined();
  });
});
