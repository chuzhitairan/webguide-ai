import { expect, it, vi } from 'vitest';
import { chooseGuide, GuideResponseTimeout, RejectedGuideDecision } from '../model-client.js';
import { createGuideSession } from '../session.js';
import { guideRequestLimit } from '../model-round.js';
import type { SharedInteraction } from '@webguide/shared/shared-lookup';
import type { GuidePage, GuideProgress, GuideStatus } from '../session.js';
import type { Decision, Evidence, GuideRequest, ReadQuery, Requirement } from '@webguide/shared/guide-protocol';

const button: Evidence = { id: 2, label: 'Publish settings', role: 'button', viewport: true, available: true };
const heading: Evidence = { id: 5, label: 'Settings published', role: 'status', viewport: true, available: true };
const search: ReadQuery = { type: 'search', query: 'Publish' };
const inspect: ReadQuery = { type: 'inspect', id: 1 };

it('换页时迟到的共享路线不再请求旧页面复验', async () => {
  const route: SharedInteraction = { kind: 'interaction', id: 'a'.repeat(64), site: 'example.test', expiresAt: Date.now() + 1000,
    steps: [{ control: { label: 'Compact view', role: 'checkbox' }, field: 'checked', before: false, after: true }] };
  let release!: (entries: SharedInteraction[]) => void;
  const pending = new Promise<SharedInteraction[]>(resolve => { release = resolve; });
  const recallShared = vi.fn().mockReturnValueOnce(pending).mockResolvedValue([]);
  const original: GuidePage = {
    async snapshot() { return { title: '旧页', site: route.site, nodes: [], truncated: false }; },
    async read() { return []; }, recallInteraction: vi.fn().mockResolvedValue({}),
    async apply() { return true; }, async verify() { return true; }, trackScroll() {}, clear() {},
  };
  const report = vi.fn();
  const session = createGuideSession('开启紧凑视图', {
    report,
    choose: vi.fn().mockResolvedValue({ kind: 'message', instruction: '继续核对新页面。' }),
    interactionExperience: { recall: vi.fn().mockResolvedValue([]), recallShared, save: vi.fn() },
  });
  const oldRound = session.attach(original);
  await vi.waitFor(() => expect(recallShared).toHaveBeenCalledTimes(1));
  await session.attach({ ...original,
    async snapshot() { return { title: '新页', site: route.site, nodes: [], truncated: false }; },
    recallInteraction: vi.fn().mockResolvedValue({}),
  });
  release([route]);
  await oldRound;

  expect(original.recallInteraction).not.toHaveBeenCalled();
  expect(report).toHaveBeenLastCalledWith({ kind: 'guiding', text: '继续核对新页面。' });
});

it('协议字段不符时只纠正具体字段，并沿用本轮一次重试', async () => {
  const choose = vi.fn<(input: GuideRequest) => Promise<Decision>>()
    .mockRejectedValueOnce(new RejectedGuideDecision({ reason: 'invalid-shape', field: 'queries' }))
    .mockResolvedValueOnce({ kind: 'blocked', instruction: '当前页面没有发布入口。' });
  const read = vi.fn<GuidePage['read']>();
  const report = vi.fn();
  const session = createGuideSession('找到发布入口', { choose, report });
  await session.attach({
    async snapshot() { return { site: 'example.test', title: '项目', nodes: [], truncated: false }; },
    read, async apply() { return true; }, async verify() { return true; }, trackScroll() {}, clear() {},
  });
  expect(read).not.toHaveBeenCalled();
  expect(choose).toHaveBeenCalledTimes(2);
  expect(choose.mock.lastCall?.[0]).toMatchObject({ feedback: expect.stringContaining('queries 要包含 1 到 3 条补看。') });
  expect(report).toHaveBeenLastCalledWith({ kind: 'paused', text: '当前页面没有发布入口。' });
});

it('路线遗漏终点时纠正一次，仍失败就用原来核对过的普通高亮', async () => {
  const fallback = { kind: 'highlight', instruction: '打开发布设置。', targetId: button.id } as const;
  const choose = vi.fn<(input: GuideRequest) => Promise<Decision>>()
    .mockRejectedValueOnce(new RejectedGuideDecision({ reason: 'missing-requirements' }, fallback))
    .mockRejectedValueOnce(new RejectedGuideDecision({ reason: 'missing-requirements' }, fallback));
  const apply = vi.fn<GuidePage['apply']>().mockResolvedValue(true);
  const report = vi.fn();
  const read = vi.fn<GuidePage['read']>();
  const session = createGuideSession('打开发布设置并更改显示方式', { choose, report });
  await session.attach({
    async snapshot() { return { site: 'example.test', title: '项目', nodes: [button], truncated: true }; },
    read, apply, async verify() { return true; }, trackScroll() {}, clear() {},
  });
  expect(choose).toHaveBeenCalledTimes(2);
  expect(choose.mock.lastCall?.[0].feedback).toContain('requirements');
  expect(read).not.toHaveBeenCalled();
  expect(apply).toHaveBeenCalledExactlyOnceWith({ ...fallback, reveal: true });
  expect(report).toHaveBeenLastCalledWith({ kind: 'guiding', text: fallback.instruction });
});

it('本地补看和重试都没有定位到目标时暂停，不应用无效指引', async () => {
  const error = new RejectedGuideDecision({ reason: 'unknown-reference', field: 'targetId', id: 37 });
  const choose = vi.fn<(input: GuideRequest) => Promise<Decision>>().mockRejectedValue(error);
  const query: ReadQuery = { type: 'search', query: '发布设置' };
  const read = vi.fn<GuidePage['read']>().mockResolvedValue([{ query, nodes: [], truncated: false, status: 'empty' }]);
  const apply = vi.fn<GuidePage['apply']>();
  const report = vi.fn();
  const session = createGuideSession('找到「发布设置」入口', { choose, report });
  await session.attach({
    async snapshot() { return { site: 'example.test', title: '项目', nodes: [], truncated: true }; },
    read, apply, async verify() { return true; }, trackScroll() {}, clear() {},
  });
  expect(read).toHaveBeenCalledExactlyOnceWith([query]);
  expect(choose).toHaveBeenCalledTimes(2);
  expect(choose.mock.lastCall?.[0].feedback).toContain('本地补看未找到候选');
  expect(apply).not.toHaveBeenCalled();
  expect(report).toHaveBeenLastCalledWith({ kind: 'paused', text: error.message });
});

it('设置入口分岔时等用户回答，网页点击和重连不会重开判断', async () => {
  const question = '你要找 DNS 管理、域名信息，还是安全设置？';
  const choose = vi.fn<(input: GuideRequest) => Promise<Decision>>()
    .mockResolvedValueOnce({ kind: 'ask', instruction: question })
    .mockResolvedValueOnce({ kind: 'highlight', targetId: 7, instruction: '打开 DNS 管理。' });
  const apply = vi.fn().mockResolvedValue(true);
  const report = vi.fn();
  const view: GuidePage = {
    async snapshot() { return { site: 'console.example', title: '域名管理', truncated: false,
      nodes: ['DNS 管理', '域名信息', '安全设置'].map((label, index) => ({
        id: index + 7, label, role: 'button', viewport: true, available: true,
      })) }; },
    async read() { return []; }, apply, async verify() { return true; }, trackScroll() {}, clear() {},
  };
  const session = createGuideSession('带我找到域名设置', { choose, report });
  await session.attach(view);
  expect(report).toHaveBeenLastCalledWith({ kind: 'asking', text: question });
  session.invalidate(false, { site: 'console.example', label: '查看帮助', role: 'button' });
  await session.refresh('user');
  session.detach('navigation');
  await session.attach(view);
  expect(choose).toHaveBeenCalledTimes(1);
  expect(report).toHaveBeenLastCalledWith({ kind: 'asking', text: question });
  await session.reply('DNS 管理');
  expect(choose.mock.lastCall?.[0]).toMatchObject({ goal: '带我找到域名设置', userAnswer: 'DNS 管理' });
  expect(apply).toHaveBeenCalledExactlyOnceWith({ kind: 'highlight', targetId: 7, instruction: '打开 DNS 管理。', reveal: true });
});

it('重复补看无结果时只用已有证据收尾，普通点击不会重启本轮', async () => {
  const choose = vi.fn<(input: GuideRequest) => Promise<Decision>>()
    .mockResolvedValueOnce({ kind: 'observe', queries: [search] })
    .mockResolvedValueOnce({ kind: 'observe', queries: [{ type: 'search', query: '  publish  ' }] })
    .mockRejectedValueOnce(new RejectedGuideDecision({ reason: 'observation-budget' }))
    .mockResolvedValueOnce({ kind: 'highlight', targetId: button.id, instruction: '打开发布设置。' });
  const read = vi.fn<GuidePage['read']>().mockResolvedValue([{ query: search, nodes: [], status: 'empty', truncated: false }]);
  const report = vi.fn();
  const view: GuidePage = {
    async snapshot() { return { site: 'example.test', title: 'Project', nodes: [button], truncated: false }; },
    read, async apply() { return true; }, async verify() { return true; }, trackScroll() {}, clear() {},
  };
  const session = createGuideSession('找到发布设置', { choose, report });
  await session.attach(view);
  expect(read).toHaveBeenCalledExactlyOnceWith([search]);
  expect(choose.mock.calls.map(([input]) => input.finishOnly)).toEqual([false, false, true]);
  expect(choose.mock.lastCall?.[0].feedback).toContain('本轮已经执行过');
  expect(report).toHaveBeenLastCalledWith({ kind: 'paused', text: expect.stringContaining('本轮已结束') });
  session.invalidate(false, { site: 'example.test', label: '更多', role: 'button' });
  await session.refresh('user');
  await session.refresh('soft');
  expect(choose).toHaveBeenCalledTimes(3);
  session.detach('navigation');
  await session.attach(view);
  expect(choose).toHaveBeenCalledTimes(4);
  expect(report).toHaveBeenLastCalledWith({ kind: 'guiding', text: '打开发布设置。' });
});

it('最后一次判断开页时丢弃已排队的旧页更新，到达新页后继续核对', async () => {
  const goal = '打开入门手册';
  const checks = [{ id: heading.id, field: 'label' as const, equals: heading.label }];
  const choose = vi.fn<(input: GuideRequest) => Promise<Decision>>()
    .mockResolvedValueOnce({ kind: 'observe', queries: [search] })
    .mockResolvedValueOnce({ kind: 'observe', queries: [inspect] })
    .mockResolvedValueOnce({ kind: 'openPage', index: 0, destination: { targetId: button.id, title: '入门手册' },
      requirements: [{ quote: goal, result: '入门手册已打开', source: 'arrival' }] })
    .mockResolvedValueOnce({ kind: 'keep', proofs: [{ index: 0, checks }] });
  let finishOpening!: (value: boolean) => void;
  const opening = new Promise<boolean>(resolve => { finishOpening = resolve; });
  const open = vi.fn().mockReturnValue(opening);
  const report = vi.fn();
  const view: GuidePage = {
    async snapshot() { return { site: 'example.test', title: 'Library', nodes: [button], truncated: false }; },
    async read() { return [{ query: search, nodes: [button], truncated: false, status: 'ok' }]; },
    async apply() { return true; }, async verify() { return true; }, trackScroll() {}, clear() {}, open,
  };
  const session = createGuideSession(goal, { choose, report });
  const first = session.attach(view);
  await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
  await session.refresh('soft');
  finishOpening(true);
  await first;
  expect(report).toHaveBeenLastCalledWith({ kind: 'reading', text: '正在打开入门手册…' });

  session.detach();
  const arrived = { ...view, async snapshot() { return { site: 'example.test', title: 'Guide', nodes: [heading], truncated: false }; } };
  await session.attach(arrived);
  expect(choose.mock.calls.map(([input]) => [input.page.title, input.finishOnly])).toEqual([
    ['Library', false], ['Library', false], ['Library', true], ['Guide', false],
  ]);
  expect(report).toHaveBeenLastCalledWith({ kind: 'complete', text: '已完成。入门手册已打开。' });
});

it('人工暂停会取消正在等待的判断，恢复后丢弃迟到的旧答复并保留已用额度', async () => {
  let reply!: (decision: Decision) => void;
  const previous = new Promise<Decision>(resolve => { reply = resolve; });
  const decision: Decision = { kind: 'highlight', targetId: button.id, instruction: '打开发布设置。' };
  const choose = vi.fn<(input: GuideRequest, signal: AbortSignal) => Promise<Decision>>()
    .mockReturnValueOnce(previous).mockResolvedValueOnce(decision);
  const saveUsed = vi.fn().mockResolvedValue(undefined);
  const apply = vi.fn().mockResolvedValue(true);
  const clear = vi.fn();
  const report = vi.fn();
  const session = createGuideSession('找到发布设置', { choose, saveUsed, report, used: 3 });
  const first = session.attach({
    async snapshot() { return { site: 'example.test', title: 'Project', nodes: [button], truncated: false }; },
    async read() { return []; }, apply, async verify() { return true; }, trackScroll() {}, clear,
  });
  await vi.waitFor(() => expect(choose).toHaveBeenCalledTimes(1));
  const signal = choose.mock.calls[0][1];
  session.pause();
  expect(signal.reason).toMatchObject({ name: 'AbortError', trigger: 'user-pause' });
  expect(clear).toHaveBeenCalledWith(true);
  await session.refresh('user');
  expect(choose).toHaveBeenCalledTimes(1);
  expect(apply).not.toHaveBeenCalled();

  await session.resume();
  reply({ ...decision, instruction: '过时的指引。' });
  await first;
  expect(choose).toHaveBeenCalledTimes(2);
  expect(saveUsed.mock.calls).toEqual([[4], [5]]);
  expect(apply).toHaveBeenCalledExactlyOnceWith({ ...decision, reveal: true });
  expect(report).toHaveBeenLastCalledWith({ kind: 'guiding', text: decision.instruction });
});

it('继续引导时沿用已经收到的公开来源，不再次联网', async () => {
  const source = { id: 'web-search-1', url: 'https://docs.example.test/help', title: 'Help' };
  const view: GuidePage = {
    async snapshot() { return { site: 'example.test', title: 'Project', nodes: [], truncated: false }; },
    async read() { return []; }, async apply() { return true; }, async verify() { return true; },
    trackScroll() {}, clear() {},
  };
  const saveProgress = vi.fn<(progress: GuideProgress) => void>();
  const start = createGuideSession('打开帮助文档', {
    saveProgress, useNativeSearch: true, report() {},
    choose: vi.fn().mockResolvedValueOnce({ kind: 'webSources', results: [source] })
      .mockRejectedValue(new Error('模型响应超时')),
  });
  await start.attach(view);
  const progress = saveProgress.mock.lastCall?.[0];
  expect(progress).toMatchObject({ webSources: [source] });
  const choose = vi.fn().mockResolvedValue({ kind: 'message', instruction: '找到了帮助文档。' });
  const continued = createGuideSession('打开帮助文档', { progress, used: 3, choose, report() {} });
  await continued.attach(view);
  expect(choose).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.any(AbortSignal), {
    available: false, results: [source],
  });
});

it('搜索候选打不开时，下一次判断只收到其余候选', async () => {
  const sources = [
    { id: 'web-search-1', url: 'https://docs.example.test/help#intro', title: 'Help' },
    { id: 'web-search-2', url: 'https://docs.example.test/guide', title: 'Guide' },
  ];
  const open = vi.fn<NonNullable<GuidePage['open']>>().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const choose = vi.fn().mockResolvedValueOnce({ kind: 'webSources', results: sources })
    .mockResolvedValueOnce({ kind: 'openPage', destination: sources[0], index: 0 })
    .mockResolvedValueOnce({ kind: 'openPage', destination: sources[1], index: 0 });
  const saveProgress = vi.fn<(progress: GuideProgress) => void>();
  const session = createGuideSession('打开帮助文档', { choose, useNativeSearch: true, saveProgress, report() {} });
  await session.attach({
    async snapshot() { return { site: 'example.test', title: 'Project', nodes: [], truncated: false }; },
    async read() { return []; }, async apply() { return true; }, async verify() { return true; },
    trackScroll() {}, clear() {}, open,
  });

  expect(choose.mock.calls.map(([, , context]) => context)).toEqual([
    { available: true, results: [] }, { available: false, results: sources }, { available: false, results: [sources[1]] },
  ]);
  expect(open.mock.calls.map(([source]) => source)).toEqual(sources);
  expect(saveProgress.mock.lastCall?.[0].webSources).toBeUndefined();
});

it('本机重复任务复验通过后，不等待共享目录或模型', async () => {
  const entry = { site: 'example.test', subjectRole: 'heading',
    panel: { role: 'region', label: 'Downloads' }, control: { role: 'link', label: 'Installer' }, repeats: ['stored-digest'] };
  const recall = vi.fn().mockResolvedValue([]);
  const recallLookups = vi.fn().mockResolvedValue([]);
  const choose = vi.fn();
  const report = vi.fn();
  const session = createGuideSession('指出 Installer 下载链接', { choose, report, entranceExperience: {
    recallLocal: async () => [entry], recall, recallLookups, async save() {},
  } });
  const recallEntrances = vi.fn<NonNullable<GuidePage['recallEntrances']>>().mockResolvedValue({
    reads: [], completed: '已标出下载链接。',
  });
  await session.attach({
    async snapshot() { return { site: 'example.test', title: 'Downloads', nodes: [], truncated: false }; },
    async read() { return []; }, async apply() { return true; }, async verify() { return true; },
    trackScroll() {}, clear() {}, recallEntrances,
  });
  expect(recallEntrances).toHaveBeenCalledExactlyOnceWith([entry], [], true);
  expect(recall).not.toHaveBeenCalled();
  expect(recallLookups).not.toHaveBeenCalled();
  expect(choose).not.toHaveBeenCalled();
  expect(report).toHaveBeenLastCalledWith({ kind: 'complete', text: '已标出下载链接。' });
});

it('在同一轮用两个各需 12 秒的请求完成补看和高亮', async () => {
  vi.useFakeTimers();
  // 把原生超时信号接到测试时钟，无需实际等待模型。
  const deadlines = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('到期', 'TimeoutError')), ms);
    return controller.signal;
  });
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const { messages } = JSON.parse(String(init?.body));
    const { reads } = JSON.parse(messages[2].content) as GuideRequest;
    const signal = init?.signal;
    const decision: Decision = reads.length
      ? { kind: 'highlight', targetId: button.id, instruction: '打开发布设置。' }
      : { kind: 'observe', queries: [search] };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(Response.json({ choices: [{ message: { content: JSON.stringify(decision) } }] })), 12_000);
      signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(signal.reason);
      }, { once: true });
    });
  });
  const report = vi.fn();
  const apply = vi.fn<GuidePage['apply']>().mockResolvedValue(true);
  const session = createGuideSession('找到发布设置', {
    report, choose: (input, signal) => chooseGuide(input,
      { url: 'https://model.example/v1/chat/completions', name: 'test-model', key: 'test-key' }, signal),
  });
  try {
    const active = session.attach({
      async snapshot() { return { title: 'Project', site: 'example.test', nodes: [], truncated: true }; },
      async read() { return [{ query: search, nodes: [button], status: 'ok', truncated: false }]; },
      apply, async verify() { return true; }, trackScroll() {}, clear() {},
    });
    await vi.advanceTimersByTimeAsync(24_001);
    expect(apply).toHaveBeenCalledExactlyOnceWith({ kind: 'highlight', targetId: button.id, instruction: '打开发布设置。', reveal: true });
    await active;
    expect(deadlines.mock.calls).toEqual([[45_000], [15_000], [15_000]]);
    expect(report).toHaveBeenLastCalledWith({ kind: 'guiding', text: '打开发布设置。' });
  } finally {
    session.detach();
    deadlines.mockRestore();
    fetch.mockRestore();
    vi.useRealTimers();
  }
});

it('已收到响应头的超时等待用户重试，页面继续变化也不会重发', async () => {
  const choose = vi.fn().mockRejectedValue(new GuideResponseTimeout('等待模型响应超时，可以重试。'));
  const report = vi.fn();
  const view: GuidePage = {
    async snapshot() { return { site: 'example.test', title: '练习页', nodes: [], truncated: false }; },
    async read() { return []; }, async apply() { return true; }, async verify() { return true; },
    trackScroll() {}, clear() {},
  };
  const session = createGuideSession('找到通知设置', { choose, report });
  await session.attach(view);
  await session.refresh('soft');
  await session.refresh('user');
  session.detach('navigation');
  await session.attach(view);

  expect(choose).toHaveBeenCalledTimes(1);
  expect(report).toHaveBeenLastCalledWith({ kind: 'paused', text: '等待模型响应超时，可以重试。' });
});

it('自动重试用到最后一次额度时，只要求模型利用已有证据', async () => {
  const choose = vi.fn<(input: GuideRequest) => Promise<Decision>>()
    .mockRejectedValueOnce(new Error('模型响应超时'))
    .mockImplementation(async input => input.finishOnly
      ? { kind: 'highlight', targetId: button.id, instruction: '打开发布设置。' }
      : { kind: 'observe', queries: [search] });
  const saveUsed = vi.fn().mockResolvedValue(undefined);
  const apply = vi.fn().mockResolvedValue(true);
  const read = vi.fn().mockResolvedValue([]);
  const session = createGuideSession('找到发布设置', { choose, saveUsed, report() {}, used: guideRequestLimit - 2 });

  await session.attach({
    async snapshot() { return { title: 'Project', site: 'example.test', nodes: [button], truncated: false }; },
    read, apply, async verify() { return true; }, trackScroll() {}, clear() {},
  });

  expect(choose).toHaveBeenCalledTimes(2);
  expect(choose.mock.calls[0][0].finishOnly).toBe(false);
  expect(choose.mock.calls[1][0]).toEqual({ ...choose.mock.calls[0][0], finishOnly: true });
  expect(saveUsed.mock.calls).toEqual([[guideRequestLimit - 1], [guideRequestLimit]]);
  expect(read).not.toHaveBeenCalled();
  expect(apply).toHaveBeenCalledExactlyOnceWith({ kind: 'highlight', targetId: button.id, instruction: '打开发布设置。', reveal: true });
});

it('两次技术失败后等待用户操作，页面自行更新不会继续花额度', async () => {
  const choose = vi.fn<(input: GuideRequest) => Promise<Decision>>()
    .mockRejectedValueOnce(new Error('超时')).mockRejectedValueOnce(new Error('暂时没有取得模型指引。'))
    .mockResolvedValue({ kind: 'highlight', targetId: button.id, instruction: '打开发布设置。' });
  const report = vi.fn();
  const session = createGuideSession('找到发布设置', { choose, report });

  await session.attach({
    async snapshot() { return { title: 'Project', site: 'example.test', nodes: [button], truncated: false }; },
    async read() { return []; }, async apply() { return true; }, async verify() { return true; }, trackScroll() {}, clear() {},
  });
  expect(report).toHaveBeenLastCalledWith({ kind: 'paused', text: '暂时没有取得模型指引。' });

  await session.refresh('soft');
  await session.refresh('lost');
  expect(choose).toHaveBeenCalledTimes(2);
  expect(report).toHaveBeenLastCalledWith({ kind: 'paused', text: '暂时没有取得模型指引。' });

  await session.refresh('user');
  expect(choose).toHaveBeenCalledTimes(3);
  expect(report).toHaveBeenLastCalledWith({ kind: 'guiding', text: '打开发布设置。' });
});

it('找到正确入口时，一次回复同时给出条件和证据并结束', async () => {
  const verify = vi.fn().mockResolvedValue(true);
  const choose = vi.fn().mockResolvedValue({ kind: 'keep',
    requirements: [{ quote: '请找到发布设置', result: '找到发布设置', source: 'point' }],
    proofs: [{ index: 0, targetId: 2, checks: [{ id: 2, field: 'label', equals: button.label }] }],
  });
  const report = vi.fn();
  const session = createGuideSession('请找到发布设置', { choose, report });
  await session.attach({
    async snapshot() { return { title: 'Project', site: 'example.test', nodes: [button], truncated: false }; },
    async read() { return []; }, async apply() { return true; }, verify, trackScroll() {}, clear() {},
  });
  expect(choose).toHaveBeenCalledOnce();
  expect(verify).toHaveBeenCalledExactlyOnceWith({ proofs: [
    { source: 'point', targetId: 2, checks: [{ id: 2, field: 'label', equals: button.label }] },
  ], finish: { text: '已完成。找到发布设置。' }, reveal: true });
  expect(report).toHaveBeenLastCalledWith({ kind: 'complete', text: '已完成。找到发布设置。' });
});

it.each([{ declared: true, proved: true }, { declared: true, proved: false }, { declared: false, proved: true }])(
  '蓝框和终点同名时复查一次（已声明 $declared，复查通过 $proved）', async ({ declared, proved }) => {
  const goal = declared ? '指出发布文件的链接，停在链接上' : '指出 Release files 链接，只标出来';
  const target: Evidence = { ...button, role: 'link', label: 'Release files' };
  const proof = { index: 0, targetId: target.id, checks: [{ id: target.id, field: 'label', equals: target.label }] } as const;
  const requirements = [{ quote: goal, result: '找到 Release files 链接', source: 'point' as const }];
  const choose = vi.fn<(input: GuideRequest) => Promise<Decision>>().mockResolvedValueOnce({
    kind: 'highlight', targetId: target.id, instruction: '这就是 Release files 链接，可以停在这里。',
    ...(declared ? { requirements } : {}),
  });
  if (proved) choose.mockResolvedValueOnce({ kind: 'keep', proofs: [{ ...proof, checks: [...proof.checks] }],
    ...(declared ? {} : { requirements }) });
  else choose.mockRejectedValueOnce(new RejectedGuideDecision({ reason: 'keep-without-evidence' }));
  const apply = vi.fn<GuidePage['apply']>().mockResolvedValue(true);
  const verify = vi.fn<GuidePage['verify']>().mockResolvedValue(true);
  const report = vi.fn();
  const session = createGuideSession(goal, { choose, report });
  await session.attach({
    async snapshot() { return { title: 'Project', site: 'example.test', nodes: [target], truncated: false }; },
    async read() { return []; }, apply, verify, trackScroll() {}, clear() {},
  });

  expect(apply).toHaveBeenCalledOnce();
  expect(choose).toHaveBeenCalledTimes(2);
  expect(choose.mock.lastCall?.[0]).toMatchObject({
    finishOnly: true, previous: { target },
    feedback: expect.stringContaining('蓝框已指向「Release files」'),
  });
  if (proved) {
    expect(verify).toHaveBeenCalledOnce();
    expect(report).toHaveBeenLastCalledWith({ kind: 'complete', text: '已完成。找到 Release files 链接。' });
  } else {
    expect(verify).not.toHaveBeenCalled();
    expect(report).toHaveBeenLastCalledWith({ kind: 'guiding', text: '这就是 Release files 链接，可以停在这里。' });
  }
});

it.each(['arrival', 'point'] as const)('仍需操作时保持引导（%s）', async source => {
  const goal = source === 'arrival' ? '打开 Release files 页面' : '指出这个版本里 ARM64 的实际下载链接';
  const target: Evidence = { ...button, role: 'link', label: 'Release files' };
  const choose = vi.fn<(input: GuideRequest) => Promise<Decision>>().mockResolvedValueOnce({
    kind: 'highlight', targetId: target.id, instruction: '请点击 Release files。',
    requirements: [{ quote: goal, result: source === 'arrival' ? '到达 Release files 页面' : '找到 ARM64 下载链接', source }],
  });
  const verify = vi.fn<GuidePage['verify']>();
  const report = vi.fn();
  const session = createGuideSession(goal, { choose, report });
  await session.attach({
    async snapshot() { return { title: 'Project', site: 'example.test', nodes: [target], truncated: false }; },
    async read() { return []; }, async apply() { return true; }, verify, trackScroll() {}, clear() {},
  });
  expect(choose).toHaveBeenCalledOnce();
  expect(verify).not.toHaveBeenCalled();
  expect(report).toHaveBeenLastCalledWith({ kind: 'guiding', text: '请点击 Release files。' });
});

it.each([true, false])('同一入口的两个目标先复查（能消除冲突：%s）', async canResolve => {
  const goal = '找到当前项目的发布入口';
  const row: Evidence = { id: 3, role: 'row', label: '当前项目', viewport: true, available: true, selected: true };
  const entry = { index: 0, targetId: button.id, checks: [{ id: button.id, field: 'label', equals: button.label }] } as const;
  const context = { index: 0, targetId: row.id, checks: [{ id: row.id, field: 'label', equals: row.label }] } as const;
  const entryProof = { ...entry, checks: [...entry.checks] };
  const conflicting = [entryProof, { ...context, checks: [...context.checks] }];
  const verify = vi.fn<GuidePage['verify']>().mockResolvedValue(true);
  const report = vi.fn();
  const choose = vi.fn<(input: GuideRequest) => Promise<Decision>>()
    .mockResolvedValueOnce({ kind: 'highlight', targetId: button.id, instruction: '这里是发布设置。',
      requirements: [{ quote: goal, result: '找到发布入口', source: 'point' }], proofs: conflicting,
    }).mockResolvedValue({ kind: 'keep', proofs: canResolve ? [entryProof] : conflicting });
  const session = createGuideSession(goal, { choose, report });
  await session.attach({
    async snapshot() { return { title: 'Project', site: 'example.test', nodes: [row, button], truncated: false }; },
    async read() { return []; }, async apply() { return true; }, verify, trackScroll() {}, clear() {},
  });
  expect(choose.mock.calls[1]?.[0].feedback).toContain('多个控件');
  if (canResolve) {
    expect(verify).toHaveBeenCalledExactlyOnceWith({ proofs: [
      { source: 'point', targetId: button.id, checks: entryProof.checks },
    ], finish: { text: '已完成。找到发布入口。' }, reveal: true });
    expect(report).toHaveBeenLastCalledWith({ kind: 'complete', text: '已完成。找到发布入口。' });
  } else {
    expect(verify).not.toHaveBeenCalled();
    expect(choose).toHaveBeenCalledTimes(3);
    expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'paused' }));
  }
});

it.each([false, true])('同一筛选结果可归并条件，并保留目的页的确认要求（%s）', async needsConfirmation => {
  const goal = '打开活动记录，将筛选切成只看归档，筛选生效就行。';
  const title: Evidence = { ...heading, label: '活动记录', role: 'heading' };
  const selected: Evidence = { ...button, label: '范围：仅归档', expanded: false };
  const checks = [{ id: selected.id, field: 'label', equals: selected.label }] as const;
  const verify = vi.fn<GuidePage['verify']>().mockImplementation(async ({ proofs }) =>
    proofs.every(proof => proof.checks.some(check => check.id === selected.id)));
  const report = vi.fn();
  const requirements: Requirement[] = [
    { quote: '打开活动记录', result: '已打开活动记录', source: 'page' },
    { quote: '将筛选切成只看归档', result: '选中仅归档', source: 'page' },
    { quote: '筛选生效就行', result: '筛选已生效', source: 'page' },
  ];
  const confirmation = '确认活动记录属于要查看的账号。';
  const choose = vi.fn<(input: GuideRequest) => Promise<Decision>>()
    .mockResolvedValueOnce({ kind: 'keep', requirements,
      proofs: [
        { index: 0, checks: [{ id: title.id, field: 'label', equals: title.label }] },
        { index: 1, checks: [...checks] },
        { index: 2, checks: [...checks] },
      ],
    }).mockResolvedValueOnce({ kind: 'keep',
      requirements: [{ quote: goal, result: '活动记录已筛为仅归档', source: 'page' }],
      proofs: [{ index: 0, checks: [...checks] }],
    });
  const progress = needsConfirmation ? { requirements, confirmed: [], arrivalConfirmation: { index: 1, text: confirmation } } : undefined;
  const session = createGuideSession(goal, { choose, report, progress });
  await session.attach({
    async snapshot() { return { title: title.label, site: 'example.test', nodes: [title, selected], truncated: false }; },
    async read() { return []; }, async apply() { return true; }, verify, trackScroll() {}, clear() {},
  });
  expect(choose.mock.calls[1]?.[0]).toMatchObject({ goal, reviewRequirements: true,
    feedback: expect.stringContaining('当前已通过下标 1、2，待核对下标 0。无需归并时，优先处理待核对项。') });
  expect(choose.mock.calls[1]?.[0].requirements).toHaveLength(3);
  if (needsConfirmation) {
    expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'confirm', index: 0, result: confirmation }));
    await session.confirm(0);
  }
  const text = needsConfirmation ? '已完成。活动记录已筛为仅归档（由你确认）。' : '已完成。活动记录已筛为仅归档。';
  expect(verify).toHaveBeenLastCalledWith({ proofs: [{ source: 'page', checks }], finish: { text } });
  expect(report).toHaveBeenLastCalledWith({ kind: 'complete', text });
});

it.each([true, false])('复核未归并的条件时，只保留当前仍可验证的证明 (%s)', async stillPublished => {
  const goal = '确认网页已发布，且已开启归档。';
  const published = { ...heading, label: '网页已发布' };
  const archiveHeading = { ...button, id: 7, role: 'heading', label: '归档设置' };
  const archive = { ...button, id: 8, role: 'checkbox', label: '归档', checked: true };
  const requirements = [
    { quote: '确认网页已发布，', result: '网页已发布', source: 'page' },
    { quote: '且已开启归档。', result: '已开启归档', source: 'page' },
  ] as const;
  const publishedCheck = { id: published.id, field: 'label', equals: published.label } as const;
  const archiveCheck = { id: archive.id, field: 'checked', equals: true } as const;
  const choose = vi.fn<(input: GuideRequest) => Promise<Decision>>()
    .mockResolvedValueOnce({ kind: 'keep', requirements: [...requirements], proofs: [
      { index: 0, checks: [publishedCheck] },
      { index: 1, checks: [{ id: archiveHeading.id, field: 'label', equals: archiveHeading.label }] },
    ] })
    .mockResolvedValueOnce({ kind: 'keep', proofs: [{ index: 1, checks: [archiveCheck] }] });
  const report = vi.fn();
  let snapshotCount = 0;
  const verify = vi.fn<GuidePage['verify']>().mockImplementation(async ({ proofs }) => proofs.every(proof =>
    proof.checks.every(check => check.id === archive.id || (check.id === published.id && (snapshotCount === 1 || stillPublished)))));
  const session = createGuideSession(goal, { choose, report });
  await session.attach({
    async snapshot() {
      snapshotCount++;
      const status = stillPublished || snapshotCount === 1 ? published : { ...published, label: '网页尚未发布' };
      return { title: '设置', site: 'example.test', nodes: [status, archiveHeading, archive], truncated: false };
    },
    async read() { return []; }, async apply() { return true; }, verify, trackScroll() {}, clear() {},
  });

  expect(choose).toHaveBeenCalledTimes(2);
  expect(verify).toHaveBeenNthCalledWith(3, { proofs: [{ source: 'page', checks: [publishedCheck] }] });
  expect(choose.mock.calls[1]?.[0].feedback).toContain(`当前已通过下标 ${stillPublished ? '0' : '无'}`);
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ kind: stillPublished ? 'complete' : 'paused' }));
  if (stillPublished) expect(verify).toHaveBeenLastCalledWith({ proofs: [
    { source: 'page', checks: [publishedCheck] }, { source: 'page', checks: [archiveCheck] },
  ], finish: { text: '已完成。网页已发布，已开启归档。' } });
});

it('页面证据只能完成网页部分，用户确认后仍须复查现场', async () => {
  const result: Decision = { kind: 'keep',
    requirements: [
      { quote: '确认发布成功', result: '网页已发布', source: 'page' },
      { quote: '并且收件人已收到通知', result: '收件人已收到通知', source: 'user' },
    ],
    proofs: [{ index: 0, checks: [{ id: 5, field: 'label', equals: heading.label }] }],
  };
  let evidence = [heading];
  const choose = vi.fn<() => Promise<Decision>>()
    .mockResolvedValueOnce(result).mockResolvedValue({ kind: 'message', instruction: '等待网页结果。' });
  const verify = vi.fn().mockImplementation(async () => evidence.length > 0);
  const report = vi.fn();
  const session = createGuideSession('确认发布成功并且收件人已收到通知', { choose, report });
  await session.attach({
    async snapshot() { return { title: 'Project', site: 'example.test', nodes: evidence, truncated: false }; },
    async read() { return []; }, async apply() { return true; }, verify, trackScroll() {}, clear() {},
  });
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'confirm', index: 1 }));
  evidence = [];
  await session.confirm(1);
  expect(verify).toHaveBeenCalledTimes(2);
  expect(report).toHaveBeenLastCalledWith({ kind: 'guiding', text: '等待网页结果。' });
  expect(report.mock.calls.some(([status]) => status.kind === 'complete')).toBe(false);
});

it('即使模型反序提交证明，也先展示原目标里的第一个入口', async () => {
  const share = { ...button, id: 3, label: 'Share' };
  const apply = vi.fn().mockResolvedValue(true);
  const verify = vi.fn().mockResolvedValue(true);
  const report = vi.fn();
  const choose = vi.fn().mockResolvedValue({ kind: 'keep', requirements: [
    { quote: '找到发布设置', result: '发布设置', source: 'point' },
    { quote: '和分享入口', result: '分享入口', source: 'point' },
  ], proofs: [button, share].map((item, index) => ({ index, targetId: item.id,
    checks: [{ id: item.id, field: 'label', equals: item.label }],
  })).reverse() });
  const session = createGuideSession('找到发布设置和分享入口', { choose, report });
  await session.attach({
    async snapshot() { return { title: 'Project', site: 'example.test', nodes: [button, share], truncated: false }; },
    async read() { return []; }, apply, verify, trackScroll() {}, clear() {},
  });
  expect(apply).toHaveBeenCalledExactlyOnceWith({ kind: 'highlight', targetId: button.id, instruction: '发布设置', reveal: true });
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'confirm', source: 'point', index: 0 }));
  await session.confirm(0);
  expect(report).toHaveBeenLastCalledWith({ kind: 'complete', text: '已完成。发布设置，分享入口。' });
  expect(verify.mock.lastCall?.[0].proofs.at(-1).targetId).toBe(share.id);
  expect(choose).toHaveBeenCalledOnce();
});

it('确认中途的页面刷新不会盖住下一项确认，已确认进度可恢复', async () => {
  const goal = '确认甲收到邀请、乙也收到邀请';
  const requirements = [
    { quote: '确认甲收到邀请', result: '甲收到邀请', source: 'user' },
    { quote: '乙也收到邀请', result: '乙收到邀请', source: 'user' },
  ] as const;
  let release!: (accepted: boolean) => void;
  const waiting = new Promise<boolean>(resolve => { release = resolve; });
  const verify = vi.fn().mockResolvedValue(true).mockReturnValueOnce(Promise.resolve(true)).mockReturnValueOnce(waiting);
  const choose = vi.fn().mockResolvedValue({ kind: 'keep', requirements });
  const report = vi.fn();
  const saveProgress = vi.fn();
  const page: GuidePage = {
    async snapshot() { return { title: 'Project', site: 'example.test', nodes: [button], truncated: false }; },
    async read() { return []; }, async apply() { return true; }, verify, trackScroll() {}, clear() {},
  };
  const session = createGuideSession(goal, { choose, report, saveProgress });
  await session.attach(page);
  const confirming = session.confirm(0);
  await session.refresh('soft');
  release(true);
  await confirming;
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'user', index: 1 }));
  expect(choose).toHaveBeenCalledOnce();
  const input = vi.fn().mockResolvedValue({ kind: 'keep' });
  const resumed = createGuideSession(goal, { choose: input, report, progress: saveProgress.mock.lastCall?.[0] });
  await resumed.attach(page);
  expect(input).toHaveBeenCalledWith(expect.objectContaining({ requirements }), expect.any(AbortSignal));
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'user', index: 1 }));
});

it('组合目标可沿同一观察累积证据，仍在结束前复查两项', async () => {
  const requirements = [
    { quote: '网页已发布', result: '已发布', source: 'page' },
    { quote: '并且归档已开启', result: '已归档', source: 'page' },
  ];
  const checks = [{ id: 5, field: 'label', equals: heading.label }];
  const archived = { ...heading, id: 7, label: 'Archive enabled' };
  const choose = vi.fn().mockResolvedValueOnce({ kind: 'message', instruction: '查看归档状态。', requirements,
    proofs: [{ index: 0, checks }],
  }).mockResolvedValueOnce({ kind: 'keep', proofs: [{ index: 1, checks: [{ id: 7, field: 'label', equals: archived.label }] }] });
  const report = vi.fn();
  const verify = vi.fn().mockResolvedValue(true);
  const session = createGuideSession('网页已发布并且归档已开启', { choose, report });
  await session.attach({
    async snapshot() { return { title: 'Project', site: 'example.test', nodes: [heading, archived], truncated: false }; },
    async read() { return []; }, async apply() { return true; }, verify, trackScroll() {}, clear() {},
  });
  expect(report).toHaveBeenLastCalledWith({ kind: 'guiding', text: '查看归档状态。' });
  await session.refresh('soft');
  expect(verify.mock.lastCall?.[0].proofs).toHaveLength(2);
  expect(report).toHaveBeenLastCalledWith({ kind: 'complete', text: '已完成。已发布，已归档。' });
});

it('需要网页外确认时，仍先让用户看见已找到的入口', async () => {
  const goal = '找到发布设置，并确认收件人已收到通知';
  let evidence = [button];
  const apply = vi.fn().mockResolvedValue(true);
  const verify = vi.fn().mockResolvedValue(true);
  const report = vi.fn();
  const choose = vi.fn().mockResolvedValueOnce({ kind: 'keep', requirements: [
    { quote: '找到发布设置', result: '发布设置入口', source: 'point' },
    { quote: '并确认收件人已收到通知', result: '收件人已收到通知', source: 'user' },
  ], proofs: [{ index: 0, targetId: button.id, checks: [{ id: button.id, field: 'label', equals: button.label }] }],
  }).mockResolvedValue({ kind: 'message', instruction: '等待确认。' });
  const session = createGuideSession(goal, { choose, report });
  await session.attach({
    async snapshot() { return { title: 'Project', site: 'example.test', nodes: evidence, truncated: false }; },
    async read() { return []; }, apply, verify, trackScroll() {}, clear() {},
  });
  expect(apply).toHaveBeenCalledExactlyOnceWith({ kind: 'highlight', targetId: button.id, instruction: '发布设置入口', reveal: true });
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'confirm', source: 'user', index: 1 }));
  evidence = [];
  await session.refresh('user');
  await session.confirm(1);
  expect(verify).toHaveBeenLastCalledWith({ proofs: [], finish: { text: '已完成。发布设置入口，收件人已收到通知（由你确认）。' } });
});

it('合并局部补看，等用户操作后再完成自然语言目标', async () => {
  let evidence: Evidence[] = [];
  const calls: GuideRequest[] = [];
  const apply = vi.fn<GuidePage['apply']>().mockResolvedValue(true);
  const page: GuidePage = {
    async snapshot() { return { title: 'Project', site: 'example.test', nodes: evidence, truncated: false }; },
    async read(queries) {
      return queries.map(query => ({ query, nodes: [button], status: 'ok', truncated: false }));
    },
    apply,
    async verify() { return true; },
    trackScroll() {},
    clear() {},
  };
  const statuses: GuideStatus[] = [];
  const session = createGuideSession('请确认发布成功', {
    report(status) { statuses.push(status); },
    async choose(input) {
      calls.push(input);
      if (input.page.nodes.some(node => node.id === 5)) {
        return { kind: 'keep', proofs: [{ index: 0, checks: [{ id: 5, field: 'label', equals: 'Settings published' }] }] };
      }
      return input.reads.length > 0
        ? { kind: 'highlight', instruction: '点击发布设置', targetId: 2 }
        : { kind: 'observe', queries: [search, inspect],
          requirements: [{ quote: '请确认发布成功', result: '已发布', source: 'page' }] };
    },
  });
  await session.attach(page);
  expect(calls).toHaveLength(2);
  expect(calls[1].reads).toHaveLength(2);
  expect(apply).toHaveBeenCalledExactlyOnceWith({ kind: 'highlight', instruction: '点击发布设置', targetId: 2, reveal: true });
  expect(statuses.at(-1)?.kind).toBe('guiding');

  evidence = [heading];
  await session.refresh('user');
  expect(calls.at(-1)?.goal).toBe('请确认发布成功');
  expect(calls[1].requirements).toEqual([{ quote: '请确认发布成功', result: '已发布', source: 'page' }]);
  expect(statuses.at(-1)).toEqual({ kind: 'complete', text: '已完成。已发布。' });
});

it('用户换页后晚返回的指引不会画到旧页面', async () => {
  let release!: (decision: Decision) => void;
  const pending = new Promise<Decision>(resolve => { release = resolve; });
  const applied: Decision[] = [];
  const page: GuidePage = {
    async snapshot() { return { title: 'Project', site: 'example.test', nodes: [button], truncated: false }; },
    async read() { return []; },
    async apply(decision) { applied.push(decision); return true; },
    async verify() { return true; },
    trackScroll() {},
    clear() {},
  };
  const choose = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce({ kind: 'message', instruction: '新页面' });
  const session = createGuideSession('自然语言目标', { choose, report() {} });
  const first = session.attach(page);
  await vi.waitFor(() => expect(choose).toHaveBeenCalledTimes(1));
  await session.attach(page);
  release({ kind: 'highlight', instruction: '旧页面', targetId: 2 });
  await first;
  expect(applied).toEqual([]);
});

it('直接接入新文档后，旧文档中复验过的编号不能用来证明新文档', async () => {
  const goal = '确认网页已发布，且已开启归档。';
  const requirements: Requirement[] = [
    { quote: '确认网页已发布，', result: '网页已发布', source: 'page' },
    { quote: '且已开启归档。', result: '已开启归档', source: 'page' },
  ];
  const published: Evidence = { ...heading, label: '发布', role: 'checkbox', checked: true };
  const archive: Evidence = { ...button, label: '归档', role: 'checkbox', checked: true };
  const choose = vi.fn<(input: GuideRequest) => Promise<Decision>>()
    .mockResolvedValueOnce({ kind: 'highlight', targetId: button.id, instruction: '打开归档设置。', requirements,
      proofs: [{ index: 0, checks: [{ id: published.id, field: 'checked', equals: true }] }] })
    .mockResolvedValue({ kind: 'keep',
      proofs: [{ index: 1, checks: [{ id: archive.id, field: 'checked', equals: true }] }] });
  const report = vi.fn();
  const oldPage: GuidePage = {
    async snapshot() { return { title: '发布', site: 'example.test', nodes: [published, button], truncated: false }; },
    async read() { return []; },
    async apply() { return true; },
    verify: vi.fn().mockResolvedValue(true),
    trackScroll() {}, clear() {},
  };
  const newPage: GuidePage = {
    ...oldPage,
    // 独立文档会重新编号。即使碰巧出现同号同名控件，也要从这份文档重新提交证据。
    snapshot: vi.fn().mockResolvedValue({ title: '归档', site: 'example.test', nodes: [published, archive], truncated: false }),
    verify: vi.fn().mockResolvedValue(true),
  };
  const session = createGuideSession(goal, { choose, report });
  await session.attach(oldPage, { id: 'publish', tabId: 1, address: 'https://example.test/publish', viaLink: false });
  expect(oldPage.verify).toHaveBeenCalledTimes(1);

  await session.attach(newPage, { id: 'archive', tabId: 1, address: 'https://example.test/archive', viaLink: false });

  expect(newPage.snapshot).toHaveBeenNthCalledWith(1, true, goal, [], false, undefined);
  const newRequests = choose.mock.calls.slice(1).map(([input]) => input);
  expect(newRequests.length).toBeGreaterThan(0);
  expect(newRequests.every(request => !request.verifiedRequirements?.includes(0))).toBe(true);
  expect(report.mock.calls.map(([status]) => status.kind)).not.toContain('complete');
});

it('换页后才返回的完成证据不会结束新页面上的引导', async () => {
  const goal = '确认发布成功';
  let verifyOldPage!: (verified: boolean) => void;
  const oldProof = new Promise<boolean>(resolve => { verifyOldPage = resolve; });
  const report = vi.fn();
  const choose = vi.fn<(input: GuideRequest) => Promise<Decision>>()
    .mockResolvedValueOnce({ kind: 'keep', requirements: [{ quote: goal, result: '已发布', source: 'page' }],
      proofs: [{ index: 0, checks: [{ id: heading.id, field: 'label', equals: heading.label }] }] })
    .mockResolvedValueOnce({ kind: 'message', instruction: '新页面还需核对发布状态。' });
  const oldPage: GuidePage = {
    async snapshot() { return { title: '发布', site: 'example.test', nodes: [heading], truncated: false }; },
    async read() { return []; }, async apply() { return true; },
    verify: vi.fn().mockReturnValue(oldProof), trackScroll() {}, clear() {},
  };
  const session = createGuideSession(goal, { choose, report });
  const first = session.attach(oldPage);
  await vi.waitFor(() => expect(oldPage.verify).toHaveBeenCalledTimes(1));
  session.detach('navigation');
  await session.attach({ ...oldPage,
    async snapshot() { return { title: '新页面', site: 'example.test', nodes: [], truncated: false }; },
  });
  verifyOldPage(true);
  await first;

  expect(report).toHaveBeenLastCalledWith({ kind: 'guiding', text: '新页面还需核对发布状态。' });
  expect(report.mock.calls.map(([status]) => status.kind)).not.toContain('complete');
});

it('旧页面的重读迟到时，新页面在核对中的证明仍然有效', async () => {
  const goal = '确认网页已发布，且已开启归档。';
  const published: Evidence = { ...heading, label: '发布', role: 'checkbox', checked: true };
  const archived: Evidence = { ...button, role: 'checkbox', label: '归档', checked: true };
  const requirements: Requirement[] = [
    { quote: '确认网页已发布，', result: '网页已发布', source: 'page' },
    { quote: '且已开启归档。', result: '已开启归档', source: 'page' },
  ];
  const publishedProof = { index: 0, checks: [{ id: published.id, field: 'checked' as const, equals: true }] };
  const archivedProof = { index: 1, checks: [{ id: archived.id, field: 'checked' as const, equals: true }] };
  const oldObservation = { title: '旧页', site: 'example.test', nodes: [button], truncated: false };
  let finishReread!: (observation: typeof oldObservation) => void;
  let finishNewJudgment!: (decision: Decision) => void;
  const reread = new Promise<typeof oldObservation>(resolve => { finishReread = resolve; });
  const newJudgment = new Promise<Decision>(resolve => { finishNewJudgment = resolve; });
  const report = vi.fn();
  const choose = vi.fn<(input: GuideRequest) => Promise<Decision>>()
    .mockResolvedValueOnce({ kind: 'highlight', targetId: button.id, instruction: '打开发布设置。' })
    .mockResolvedValueOnce({ kind: 'keep', requirements, proofs: [publishedProof] })
    .mockReturnValueOnce(newJudgment);
  const oldPage: GuidePage = {
    snapshot: vi.fn().mockResolvedValueOnce(oldObservation).mockReturnValueOnce(reread),
    async read() { return []; }, async apply() { return false; }, async verify() { return true; },
    trackScroll() {}, clear() {},
  };
  const session = createGuideSession(goal, { choose, report });
  const oldRound = session.attach(oldPage);
  await vi.waitFor(() => expect(oldPage.snapshot).toHaveBeenCalledTimes(2));
  const newRound = session.attach({ ...oldPage,
    async snapshot() { return { title: '新页', site: 'example.test', nodes: [published, archived], truncated: false }; },
  });
  await vi.waitFor(() => expect(choose.mock.lastCall?.[0].verifiedRequirements).toEqual([0]));

  finishReread(oldObservation);
  await oldRound;
  finishNewJudgment({ kind: 'keep', proofs: [archivedProof] });
  await newRound;

  expect(choose).toHaveBeenCalledTimes(3);
  expect(report).toHaveBeenLastCalledWith({ kind: 'complete', text: '已完成。网页已发布，已开启归档。' });
});

it('现场拒绝过期指引后重读页面，再判断筛选是否已生效', async () => {
  const filter: Evidence = { id: 8, label: 'Archived', role: 'checkbox', viewport: true, available: true, checked: false };
  let current = filter;
  const decisions: GuideRequest[] = [];
  const report = vi.fn();
  const page: GuidePage = {
    async snapshot() {
      return { title: 'Reports', site: 'example.test', nodes: [current], truncated: false };
    },
    async read() { return []; },
    async apply() {
      // 用户操作已生效，旧的操作提示应该失效。
      current = { ...filter, checked: true };
      return false;
    },
    async verify() { return current.checked === true; },
    trackScroll() {},
    clear() {},
  };
  const session = createGuideSession('只看已归档报告', { report, async choose(input) {
    decisions.push(input);
    return input.page.nodes[0]?.checked
      ? { kind: 'keep', proofs: [{ index: 0, checks: [{ id: 8, field: 'checked', equals: true }] }] }
      : { kind: 'highlight', instruction: '勾选 Archived', targetId: 8,
        requirements: [{ quote: '只看已归档报告', result: '筛选已生效', source: 'page' }] };
  } });
  await session.attach(page);
  expect(decisions.map(input => input.page.nodes[0]?.checked)).toEqual([false, true]);
  expect(report).toHaveBeenLastCalledWith({ kind: 'complete', text: '已完成。筛选已生效。' });
});
