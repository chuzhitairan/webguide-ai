import { afterEach, expect, it, vi } from 'vitest';
import { chooseGuide, GuideResponseTimeout } from '../model-client.js';
import { GuideInterrupted } from '../diagnostics.js';
import { prepareSearchSources } from '../search-sources.js';
import type { GuideRequest } from '../../../../api/src/guide-protocol.js';

const input: GuideRequest = {
  goal: '找到设置', page: { site: 'example.test', title: '练习页', nodes: [], truncated: false },
  reads: [], finishOnly: false,
};

afterEach(() => vi.restoreAllMocks());

it('文档阅读页须实际核对格式，明确要求下载 Markdown 时保留原地址', async () => {
  const source = { id: 'web-search-1', url: 'https://docs.example.test/guide.md', title: 'Guide' };
  const signal = new AbortController().signal;
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({}));
  await expect(prepareSearchSources([source], '打开英文文档', signal, fetch)).resolves.toEqual([source]);
  await expect(prepareSearchSources([source], '下载 Markdown 文档', signal, fetch)).resolves.toEqual([source]);
  expect(fetch).toHaveBeenCalledExactlyOnceWith('https://docs.example.test/guide',
    expect.objectContaining({ method: 'HEAD', redirect: 'error', credentials: 'omit' }));
});

it('站点经验启用时向模型提供 CyclOSM 的界面名称和相邻选项', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify({ kind: 'blocked', instruction: '暂无图层。' }) } }] }));
  const model = { url: 'https://model.example/v1/chat/completions', name: 'test-model', key: 'test-key' };
  const request = { ...input, goal: '切换到 CyclOSM', page: { ...input.page, site: 'www.openstreetmap.org' } };
  const signal = new AbortController().signal;
  for (const enabled of [false, true]) {
    await chooseGuide(request, model, signal, { useExperience: enabled });
    const { messages } = JSON.parse(String(fetch.mock.lastCall?.[1]?.body));
    const { experience } = JSON.parse(messages[2].content);
    if (enabled) expect(experience[0].advice).toContain('CyclOSM 显示为「自行车地图」，将另一图层 Cycle Map 显示为「骑行运动地图」');
    else expect(experience).toEqual([]);
  }
});

it.each([
  { routeId: undefined, choice: { offered: [1] } },
  { routeId: 2, choice: { offered: [1], proposed: 2 } },
  { routeId: 1, choice: { offered: [1], proposed: 1, accepted: 1 } },
])('区分提供、建议和校验通过的路线 $routeId', async ({ routeId, choice }) => {
  const request: GuideRequest = { ...input, goal: '打开字幕', requirements: [], reads: [{
    query: { type: 'inspect', id: 8 }, status: 'ok', truncated: false,
    nodes: [{ id: 8, role: 'switch', label: '字幕', viewport: true, available: true, checked: false }],
    interaction: { id: 1, next: 0, steps: [
      { control: { role: 'switch', label: '字幕' }, field: 'checked', before: false, after: true },
    ] },
  }] };
  const reply = { kind: 'highlight', targetId: 8, routeId, instruction: '打开字幕。',
    requirements: [{ start: null, source: 'page', result: '字幕已打开' }] };
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
  const model = { url: 'https://model.example/v1/chat/completions', name: 'test-model', key: 'test-key' };
  const diagnostic = vi.fn();
  await chooseGuide(request, model, new AbortController().signal, { onDiagnostic: diagnostic });
  expect(diagnostic.mock.lastCall?.[0]).toMatchObject({ outcome: 'ok' });
  expect(diagnostic.mock.lastCall?.[0].routeChoice).toEqual(choice);
});

it.each([
  { reply: { kind: 'private text' }, rejection: { reason: 'invalid-shape', field: 'kind' } },
  { reply: { kind: 'highlight', targetId: '37', instruction: '查看设置' },
    rejection: { reason: 'invalid-shape', field: 'targetId' } },
  { reply: { kind: 'highlight', targetId: 37, instruction: '查看设置' },
    rejection: { reason: 'unknown-reference', field: 'targetId', id: 37 } },
  { reply: { kind: 'point', targetId: 37 }, rejection: { reason: 'missing-requirements' } },
])('记录百炼导航回复被拒的原因 $rejection.reason', async ({ reply, rejection }) => {
  const model = { url: 'https://dashscope.aliyuncs.com/api/v1/services/aigc/text-generation/generation',
    name: 'qwen-plus', key: 'test-only-key' };
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
    output: { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(reply) } }] },
  }));
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  const diagnostic = vi.fn();
  await expect(chooseGuide({ ...input, requirements: [] }, model, new AbortController().signal,
    { onDiagnostic: diagnostic })).rejects.toMatchObject({ rejection });
  expect(diagnostic).toHaveBeenCalledExactlyOnceWith({ outcome: 'decision-rejected', rejection,
    elapsedMs: expect.any(Number), headersMs: expect.any(Number) });
  expect(JSON.stringify(diagnostic.mock.calls)).not.toContain('private text');
});

it('直接开页需要授权和本轮登记的入口，地址由扩展提供', async () => {
  const form = 'https://policies.google.com/country-association-form';
  const request = { ...input, goal: '打开 Google 账号归属地更改申请表',
    page: { ...input.page, site: 'policies.google.com' }, requirements: [] };
  const model = { url: 'https://model.example/v1/chat/completions', name: 'test-model', key: 'test-only-key' };
  const signal = new AbortController().signal;
  const open = { kind: 'openPage', destinationId: 'google.country-association',
    requirements: [{ start: null, result: '打开归属地更改申请表', source: 'arrival' }] };
  let reply: unknown = open;
  const fetchModel = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
  vi.spyOn(console, 'debug').mockImplementation(() => {});

  await expect(chooseGuide(request, model, signal, { useExperience: true })).rejects.toThrow();
  await expect(chooseGuide(request, model, signal, { allowOpenPage: true })).rejects.toThrow();
  await expect(chooseGuide(request, model, signal, { useExperience: true, allowOpenPage: true }))
    .resolves.toMatchObject({ kind: 'openPage', destination: { url: form } });
  const { messages } = JSON.parse(String(fetchModel.mock.lastCall?.[1]?.body));
  expect(JSON.parse(messages[2].content).destinations).toEqual([
    { id: 'google.country-association', title: 'Google 账号归属地更改申请表', url: form },
  ]);
  for (const site of ['google.com', 'www.google.com']) {
    await expect(chooseGuide({ ...request, page: { ...request.page, site } }, model, signal, { useExperience: true, allowOpenPage: true }))
      .resolves.toMatchObject({ kind: 'openPage', destination: { url: form } });
    const { messages } = JSON.parse(String(fetchModel.mock.lastCall?.[1]?.body));
    expect(JSON.parse(messages[2].content).experience).toContainEqual(expect.objectContaining({
      goal: expect.stringContaining('归属地更改申请表'),
    }));
  }
  await expect(chooseGuide({ ...request, page: input.page }, model, signal, { useExperience: true, allowOpenPage: true })).rejects.toThrow();
  await expect(chooseGuide({ ...request, requirements: [
    { quote: request.goal, result: '找到申请表入口', source: 'point' },
  ] }, model, signal, { useExperience: true, allowOpenPage: true })).rejects.toThrow();
  reply = { kind: open.kind, destinationId: open.destinationId };
  await expect(chooseGuide(request, model, signal, { useExperience: true, allowOpenPage: true })).rejects.toThrow();

  reply = { kind: 'openPage', destinationId: 'google.country-association', url: 'https://untrusted.example/form' };
  await expect(chooseGuide(request, model, signal, { useExperience: true, allowOpenPage: true })).rejects.toThrow();
  reply = { kind: 'openPage', destinationId: 'unknown' };
  await expect(chooseGuide(request, model, signal, { useExperience: true, allowOpenPage: true })).rejects.toThrow();
});

it('DeepSeek 内置搜索只接收工具返回的来源，下一次请求沿用普通导航格式', async () => {
  const model = { url: 'https://api.deepseek.com/v1/chat/completions', name: 'test-model', key: 'test-only-key',
    reasoningEffort: 'high' };
  const signal = new AbortController().signal;
  const url = 'https://policies.google.com/country-association-form';
  const title = 'Google 归属地更改申请表';
  let message: unknown = { // 搜索答复的正文不进入导航协议。
    content: '{"kind":"openPage","url":"https://untrusted.example/form"}',
    server_tool_calls: [{ calls: [{ type: 'deepseek_web_search', status: 'completed', sources: [
      { title, url, snippet: '申请更改  归属地。' },
      { title, url },
      { title: '非 HTTPS 来源', url: 'http://untrusted.example/form' },
    ] }] }],
  };
  const fetchModel = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ choices: [{ message }] }));
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  const web = { available: true, results: [] };
  const explicit: GuideRequest = { ...input, goal: '联网打开 Google 归属地更改申请表', requirements: [],
    page: { ...input.page, site: 'www.google.com' } };
  const source = { id: 'web-search-1', title, url, snippet: '申请更改 归属地。' };
  await expect(chooseGuide(explicit, model, signal, { useExperience: true, allowOpenPage: true, webSearch: web }))
    .resolves.toEqual({ kind: 'webSources', results: [source] });
  const { messages, tools, thinking, response_format, reasoning_effort } =
    JSON.parse(String(fetchModel.mock.lastCall?.[1]?.body));
  expect(tools).toEqual([{ type: 'deepseek_web_search' }]);
  expect(thinking).toEqual({ type: 'disabled' });
  expect(response_format).toEqual({ type: 'text' });
  expect(reasoning_effort).toBeUndefined();
  const { destinations, experience } = JSON.parse(messages[2].content);
  expect(destinations).toBeUndefined();
  expect(experience[0]?.advice).toContain('country-association-form site:policies.google.com');

  message = { content: JSON.stringify({ kind: 'openPage', destinationId: source.id,
    requirements: [{ start: null, result: '已打开申请表', source: 'arrival' }] }) };
  await expect(chooseGuide(explicit, model, signal, { useExperience: true, allowOpenPage: true, webSearch: { available: false, results: [source] } }))
    .resolves.toMatchObject({ kind: 'openPage', destination: { url } });
  const afterSearch = JSON.parse(String(fetchModel.mock.lastCall?.[1]?.body));
  expect(afterSearch.tools).toBeUndefined();
  expect(afterSearch.response_format).toEqual({ type: 'json_object' });
  expect(afterSearch.reasoning_effort).toBe('high');
  expect(JSON.parse(afterSearch.messages[2].content).destinations).toEqual([source]);
});

it('第一轮可以直接指路，收尾不搜索，自定义接口未接入时明确提示', async () => {
  const model = { url: 'https://api.deepseek.com/v1/chat/completions', name: 'test-model', key: 'test-only-key' };
  const signal = new AbortController().signal;
  const decision = { kind: 'message', instruction: '在顶部找设置。' };
  const fetchModel = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    Response.json({ choices: [{ message: { content: '```json\n' + JSON.stringify(decision) + '\n```' } }] }));
  await expect(chooseGuide(input, model, signal, { allowOpenPage: true, webSearch: { available: true, results: [] } })).resolves.toEqual(decision);
  fetchModel.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: JSON.stringify(decision) } }] }));
  await expect(chooseGuide({ ...input, finishOnly: true }, model, signal, { allowOpenPage: true, webSearch: { available: true, results: [] } }))
    .resolves.toEqual(decision);
  expect(JSON.parse(String(fetchModel.mock.lastCall?.[1]?.body)).tools).toBeUndefined();

  const custom = { ...model, url: 'https://model.example/v1/chat/completions' };
  await expect(chooseGuide(input, custom, signal, { allowOpenPage: true, webSearch: { available: true, results: [] } }))
    .rejects.toThrow('当前接口的联网搜索尚未接入。');
  expect(fetchModel).toHaveBeenCalledTimes(2);
});

it('用户明确要联网时，普通回复不能当作搜索结果', async () => {
  const model = { url: 'https://api.deepseek.com/v1/chat/completions', name: 'deepseek-flash', key: 'test-only-key' };
  const inputWithSearch = { ...input, goal: '联网找设置入口' };
  const fetchModel = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ choices: [{ message: {
    content: '{"kind":"message","instruction":"去看看 https://unverified.example。"}',
  } }] }));
  await expect(chooseGuide(inputWithSearch, model, new AbortController().signal, { allowOpenPage: true, webSearch: { available: true, results: [] } }))
    .rejects.toThrow('本次未取得联网结果。');
  expect(fetchModel).toHaveBeenCalledTimes(1);
});

it('开页可引用用户地址或本轮链接，不能用未经观察的编号', async () => {
  const url = 'https://docs.example.test/guide_(workbench)';
  const request: GuideRequest = { ...input, goal: '请打开这个页面 (' + url + ')', requirements: [],
    page: { ...input.page, nodes: [
      { id: 2, role: 'link', label: 'Getting started', available: true, viewport: true },
      { id: 3, role: 'button', label: 'Submit', available: true, viewport: true },
    ] } };
  const model = { url: 'https://model.example/v1/chat/completions', name: 'test-model', key: 'test-only-key' };
  const signal = new AbortController().signal;
  const requirements = [{ start: null, result: '打开页面', source: 'arrival' }];
  let reply: unknown = { kind: 'openPage', destinationId: 'user-url-1', requirements };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
  vi.spyOn(console, 'debug').mockImplementation(() => {});

  await expect(chooseGuide(request, model, signal, { allowOpenPage: true }))
    .resolves.toMatchObject({ kind: 'openPage', destination: { url } });
  for (const targetId of [2, 3, 99]) {
    reply = { kind: 'openPage', targetId, requirements };
    if (targetId === 2) {
      await expect(chooseGuide(request, model, signal, { allowOpenPage: true }))
        .resolves.toMatchObject({ kind: 'openPage', destination: { targetId } });
      await expect(chooseGuide(request, model, signal)).rejects.toThrow();
    } else await expect(chooseGuide(request, model, signal, { allowOpenPage: true })).rejects.toThrow();
  }
});

it('允许为后续网页操作打开已知入口，并保留最终状态条件', async () => {
  const url = 'https://docs.example.test/preferences';
  const request: GuideRequest = { ...input, goal: '打开 ' + url + ' 并把主题切到深色，确认生效。', requirements: [] };
  const model = { url: 'https://model.example/v1/chat/completions', name: 'test-model', key: 'test-only-key' };
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ choices: [{ message: {
    content: JSON.stringify({ kind: 'openPage', destinationId: 'user-url-1',
      requirements: [{ start: null, result: '设置页中的深色主题已应用', source: 'page' }] }),
  } }] }));

  await expect(chooseGuide(request, model, new AbortController().signal, { allowOpenPage: true })).resolves.toMatchObject({
    kind: 'openPage', destination: { url }, index: 0,
    requirements: [{ quote: request.goal, result: '设置页中的深色主题已应用', source: 'page' }],
  });
});

it.each([
  ['request-deadline', 'TimeoutError'],
  ['round-deadline', 'TimeoutError'],
  ['guide-interrupted', 'AbortError'],
] as const)('记录浏览器取消原因 %s，并覆盖读取回复时的取消', async (outcome, name) => {
  const requestDeadline = new AbortController();
  const session = new AbortController();
  vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(requestDeadline.signal);
  const report = vi.spyOn(console, 'debug').mockImplementation(() => {});
  const diagnostic = vi.fn();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const signal = init?.signal;
    return {
      ok: true,
      async json() {
        const source = outcome === 'request-deadline' ? requestDeadline : session;
        source.abort(outcome === 'guide-interrupted' ? new GuideInterrupted('navigation') : new DOMException('private details', name));
        signal?.throwIfAborted();
      },
    } as Response;
  });
  const decision = chooseGuide(input, { url: 'https://model.example/v1/chat/completions', name: 'test-model', key: 'test-only-key' },
    session.signal, { onDiagnostic: diagnostic });
  await expect(decision).rejects.toThrow(outcome === 'request-deadline' ? GuideResponseTimeout : Error);
  const expected = {
    outcome, elapsedMs: expect.any(Number), headersMs: expect.any(Number),
    ...(outcome === 'guide-interrupted' ? { trigger: 'navigation' } : {}),
  };
  expect(report).toHaveBeenCalledExactlyOnceWith('[guide]', expected);
  expect(diagnostic).toHaveBeenCalledExactlyOnceWith(expected);
});
