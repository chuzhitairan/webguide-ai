import { expect, mockModel, test } from './fixtures.js';
import { ModelRequestError } from '../../apps/api/src/guide.js';
import type { GuideRequest } from '../../apps/api/src/guide-protocol.js';
import type { ExperienceHint } from '../../apps/api/src/experience-catalog.js';
import type { ExperienceMap } from '../../apps/extension/src/guide/experience-map.js';

test('网页控件已经可见时，无需等迟到的脚本就能开始指路', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/settings';
  const goal = '帮我找到通知设置入口';
  const token = 'webguide-test-token-000000';
  let markRequested!: () => void;
  let releaseScript!: () => void;
  const scriptRequested = new Promise<void>(resolve => { markRequested = resolve; });
  const slowScript = new Promise<void>(resolve => { releaseScript = resolve; });
  const context = panel.context();
  await context.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><head><script defer src="/slow.js"></script></head>'
      + '<main><h1>设置</h1><button>通知设置</button></main>' }));
  await context.route('https://workspace.example/slow.js', async route => {
    markRequested();
    // HTML 已呈现。让延迟脚本控制 DOMContentLoaded 的时机，直到扩展指对为止。
    await slowScript;
    await route.fulfill({ contentType: 'application/javascript', body: '' });
  });
  const closeMock = await mockModel(panel, token, async input => {
    const button = input.page.nodes.find(node => node.label === '通知设置');
    expect(button).toBeDefined();
    return { kind: 'point', targetId: button!.id, scopeId: button!.region,
      requirements: [{ quote: goal, source: 'point', result: '已找到通知设置入口' }] };
  });
  try {
    const site = await context.newPage();
    await site.goto(url, { waitUntil: 'commit' });
    await scriptRequested;
    const button = site.getByRole('button', { name: '通知设置' });
    await expect(button).toBeVisible();
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(button).toHaveClass(/driver-active-element/, { timeout: 5_000 });
    const loadedAt = await site.evaluate(() =>
      (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).domContentLoadedEventStart);
    expect(loadedAt).toBe(0);
    await expect(panel.getByRole('status')).toContainText('已完成');
  } finally {
    releaseScript();
    await closeMock();
  }
});

test('浏览器超时并重试失败后，可以沿原目标重新观察并完成', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/notifications';
  const token = 'webguide-test-token-000000';
  const goal = '帮我找到通知设置入口';
  const requests: GuideRequest[] = [];
  const outcomes: string[] = [];
  const closeMock = await mockModel(panel, token, async (input, signal) => {
    requests.push(input);
    if (requests.length === 1) {
      // 让实际浏览器触发单次时限，验证模型请求被取消。
      await new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }
    if (requests.length === 2) return { kind: 'unrecognized' };
    const target = input.page.nodes.find(node => node.label === 'Notification settings');
    if (!target) return { kind: 'blocked', instruction: '还未看到通知设置。' };
    return { kind: 'point', targetId: target.id,
      requirements: [{ quote: goal, result: '找到通知设置入口', source: 'point' }] };
  }, outcome => { outcomes.push(outcome); });
  try {
    const context = panel.context();
    await context.route(url, route => route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><main><button aria-expanded="false">Settings</button></main>' }));
    const site = await context.newPage();
    await site.goto(url);
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    await expect(panel.getByRole('status')).toHaveText('模型返回了无法识别的指引，可以重试。', { timeout: 25_000 });
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    await expect.poll(() => outcomes).toEqual(expect.arrayContaining(['client-disconnected', 'replied']));
    await expect(site.locator('.webguide-popover')).toHaveCount(0);

    // 恢复之后应使用当前页面的名称，即使它在暂停期间已经变化。
    await site.getByRole('button', { name: 'Settings' }).evaluate(button => { button.textContent = 'Notification settings'; });
    await panel.getByRole('button', { name: '继续引导' }).evaluate(button => (button as HTMLButtonElement).click());
    await expect(panel.getByRole('status')).toHaveText('已完成。找到通知设置入口。');
    const target = site.getByRole('button', { name: 'Notification settings' });
    await expect(target).toHaveClass(/driver-active-element/);
    await expect(target).toHaveAttribute('aria-expanded', 'false');
    expect(requests).toHaveLength(3);
    expect(requests[2].goal).toBe(goal);
    expect(outcomes.at(-1)).toBe('replied');
  } finally {
    await closeMock();
  }
});

test('按列表编号补看，扩展核对并高亮同一条目的链接', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/requests';
  const token = 'webguide-test-token-000000';
  const goal = '帮我找到第 1 号申请的入口。';
  const closeMock = await mockModel(panel, token, async input => {
    if (!input.reads.length) {
      expect(input.page.nodes.some(node => node.label === 'First request')).toBe(false);
      return { kind: 'observe', queries: [{ type: 'search', query: '#1' }] };
    }
    const nodes = input.reads[0].nodes;
    const entry = nodes.find(node => node.role === 'listitem')!;
    const links = nodes.filter(node => node.role === 'link');
    expect(links).toEqual([expect.objectContaining({ label: 'First request', object: entry.id })]);
    return { kind: 'point', targetId: links[0].id, scopeId: entry.id,
      requirements: [{ quote: goal, result: '找到第 1 号申请入口', source: 'point' }] };
  });
  try {
    const context = panel.context();
    await context.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main>'
      + '<div style="display:grid;grid-template-columns:repeat(10,90px)">'
      + Array.from({ length: 42 }, (_, index) => `<button>Filter ${index + 50}</button>`).join('')
      + '</div><ul><li><span>#10</span><a href="/ten">Other request</a></li>'
      + '<li aria-label="More information"><h3 style="display:inline;overflow:hidden">'
      + '<a href="/one">First request</a></h3><span>#<!--split-->1</span></li></ul></main>' }));
    const page = await context.newPage();
    await page.goto(url);
    await page.bringToFront();
    await activate(page);
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(panel.getByRole('status')).toHaveText('已完成。找到第 1 号申请入口。');
    await expect(page.getByRole('link', { name: 'First request' })).toHaveClass(/driver-active-element/);
    await expect(page).toHaveURL(url);
  } finally {
    await closeMock();
  }
});

test('从自然语言目标出发补看控件、跟随同源跳转，并确认筛选生效', async ({ extension: { panel, activate } }) => {
  const pageOrigin = 'https://workspace.example';
  const token = 'webguide-test-token-000000';
  const goal = '打开报告并只显示已归档的记录';
  const calls: GuideRequest[] = [];
  const closeMock = await mockModel(panel, token, async input => {
    calls.push(input);
    const archived = input.page.nodes.find(node => node.label === 'Archived');
    if (archived?.checked) {
      return { kind: 'keep', proofs: [{ index: 0, checks: [{ id: archived.id, field: 'checked', equals: true }] }] };
    }
    if (archived) return input.feedback
      ? { kind: 'highlight', instruction: '勾选 Archived', targetId: archived.id }
      : { kind: 'keep', proofs: [{ index: 0, checks: [{ id: input.page.nodes.find(node => node.label === 'Filter')!.id,
        field: 'expanded', equals: true }] }] };
    const reports = input.reads.flatMap(read => read.nodes).find(node => node.label === 'Reports');
    return reports
      ? { kind: 'highlight', instruction: '打开 Reports', targetId: reports.id }
      : { kind: 'observe', queries: [{ type: 'search', query: 'Reports' }, { type: 'search', query: 'Archived' }],
        requirements: [{ quote: goal, result: '已显示归档记录', source: 'page' }] };
  });
  try {
    const context = panel.context();
    await context.route(pageOrigin + '/**', async route => {
      const body = new URL(route.request().url()).pathname === '/reports'
        ? '<h1>Reports</h1><button aria-expanded="true">Filter</button><label><input type="checkbox" aria-label="Archived"> Archived</label>'
        : '<h1>Workspace</h1><div style="display:grid;grid-template-columns:repeat(6, 100px)">'
          + Array.from({ length: 50 }, (_, index) => '<button>Tool ' + index + '</button>').join('')
          + '</div><a href="/reports">Reports</a>';
      await route.fulfill({ contentType: 'text/html', body: '<!doctype html><main>' + body + '</main>' });
    });
    const site = await context.newPage();
    await site.goto(pageOrigin);
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await site.bringToFront();
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    const reports = site.getByRole('link', { name: 'Reports' });
    await expect(reports).toHaveClass(/driver-active-element/);
    await expect(site).toHaveURL(pageOrigin + '/');
    expect(calls[0].page.nodes.some(node => node.label === 'Reports')).toBe(false);
    expect(calls[1].reads).toHaveLength(2);
    expect(calls.every(call => call.goal === goal)).toBe(true);

    await reports.click();
    const archived = site.getByRole('checkbox', { name: 'Archived' });
    await expect(archived).toHaveClass(/driver-active-element/);
    await expect(archived).not.toBeChecked();
    await expect(panel.getByRole('status')).toHaveText('勾选 Archived');
    expect(calls.some(call => call.feedback?.includes('完成证据'))).toBe(true);
    await archived.check();
    await expect(panel.getByRole('status')).toHaveText('已完成。已显示归档记录。');
    await expect(site.locator('.webguide-popover')).toHaveCount(0);
  } finally {
    await closeMock();
  }
});

test('入口证明有冲突时重新核对，正确高亮后自动收起', async ({ extension: { panel, activate } }) => {
  const siteUrl = 'https://workspace.example/export';
  const token = 'webguide-test-token-000000';
  const replies: GuideRequest[] = [];
  const closeMock = await mockModel(panel, token, async input => {
    replies.push(input);
    const target = input.page.nodes.find(node => node.role === 'button' && node.label === 'Export')!;
    const context = input.page.nodes.find(node => node.label === 'Selected design')!;
    const proof = { index: 0, targetId: target.id, checks: [{ id: target.id, field: 'label', equals: 'Export' }] };
    if (input.feedback?.includes('多个控件')) return { kind: 'keep', proofs: [proof] };
    return { kind: 'highlight', targetId: target.id, instruction: '这里是导出按钮。',
      requirements: [{ quote: '请找到导出入口', result: '找到导出入口', source: 'point' }],
      proofs: [proof, { index: 0, targetId: context.id,
        checks: [{ id: context.id, field: 'label', equals: context.label }] }],
    };
  });
  try {
    const context = panel.context();
    await context.route(siteUrl, route => route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><main><button>Selected design</button>'
        + '<div role="treeitem" aria-label="Export"><button>Export</button></div></main>' }));
    const site = await context.newPage();
    await site.goto(siteUrl);
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill('请找到导出入口');
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    await expect(site.getByRole('button', { name: 'Export' })).toHaveClass(/driver-active-element/);
    await expect(site.locator('.webguide-popover')).toContainText('已找到');
    await expect(panel.getByRole('status')).toHaveText('已完成。找到导出入口。');
    expect(replies).toHaveLength(2);
    await expect(site.locator('.webguide-popover')).toHaveCount(0, { timeout: 6_000 });
  } finally {
    await closeMock();
  }
});

test('到达目标的标题可以在页头，另一个证据须在同一内容区', async ({ extension: { panel, activate } }) => {
  const origin = 'https://workspace.example';
  const token = 'webguide-test-token-000000';
  const goal = '请帮我打开「侧栏闪烁」的详情。';
  const title = '侧栏闪烁';
  const calls: GuideRequest[] = [];
  const closeMock = await mockModel(panel, token, async input => {
    calls.push(input);
    const link = input.page.nodes.find(node => node.role === 'link' && node.label === title);
    if (link) return { kind: 'highlight', targetId: link.id, instruction: '打开详情。',
      requirements: [{ start: null, result: '找到详情入口', source: 'point' }] };

    const heading = input.page.nodes.find(node => node.role === 'heading' && node.label === title)!;
    const checks = [{ id: heading.id, field: 'label', equals: title }];
    if (!input.feedback) return { kind: 'keep', proofs: [{ index: 0, checks }],
      requirements: [{ quote: goal, result: '已打开侧栏闪烁的详情', source: 'arrival' }] };

    // 连续测试标题、站点导航栏里的控件、详情区自己的控件。
    const label = calls.length === 3 ? '站点选项' : '留下评论';
    const control = input.page.nodes.find(node => node.label === label)!;
    return { kind: 'keep', proofs: [{ index: 0, checks: [...checks, { id: control.id, field: 'label', equals: label }] }] };
  });
  try {
    const context = panel.context();
    await context.route(origin + '/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8',
      body: new URL(route.request().url()).pathname === '/'
        ? '<!doctype html><main><h1>问题列表</h1><a href="/details">侧栏闪烁</a></main>'
        : '<!doctype html><nav><button>站点选项</button></nav>'
          + '<main><article><header><h1>侧栏闪烁</h1></header><button>留下评论</button></article></main>' }));
    const site = await context.newPage();
    await site.goto(origin);
    const entry = site.getByRole('link', { name: title });
    await expect(entry).toBeVisible();
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    await expect(panel.getByRole('status')).toHaveText('打开详情。');
    await entry.click();
    await expect(panel.getByRole('status')).toHaveText('已完成。已打开侧栏闪烁的详情。');
    expect(calls).toHaveLength(4);
    expect(calls[1].requirements?.[0]).toMatchObject({ quote: goal, source: 'point' });
    expect(calls.slice(2).every(call => call.requirements?.[0].source === 'arrival'
      && call.feedback?.includes('到达证据未通过'))).toBe(true);
  } finally {
    await closeMock();
  }
});

test('列表条目标题和列表工具不能证明已经打开详情', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/tickets';
  const token = 'webguide-test-token-000000';
  const goal = '请带我打开「延迟反馈」的详情。';
  const calls: GuideRequest[] = [];
  const closeMock = await mockModel(panel, token, async input => {
    calls.push(input);
    const link = input.page.nodes.find(node => node.role === 'link' && node.label === '延迟反馈')!;
    if (input.feedback) return { kind: 'highlight', targetId: link.id, instruction: '打开详情。' };
    const title = input.page.nodes.find(node => node.role === 'heading' && node.label === '延迟反馈')!;
    const filter = input.page.nodes.find(node => node.role === 'button' && node.label === '筛选列表')!;
    return { kind: 'keep', requirements: [{ start: null, result: '已打开延迟反馈详情', source: 'arrival' }],
      proofs: [{ index: 0, checks: [title, filter].map(node => ({ id: node.id, field: 'label', equals: node.label })) }] };
  });
  try {
    const context = panel.context();
    await context.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><main><h1>任务列表</h1><button>筛选列表</button>'
        + '<ul><li><h2><a href="/details">延迟反馈</a></h2></li></ul></main>' }));
    const site = await context.newPage();
    await site.goto(url);
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    await expect(panel.getByRole('status')).toHaveText('打开详情。');
    await expect(site.getByRole('link', { name: '延迟反馈' })).toHaveClass(/driver-active-element/);
    expect(calls[1].feedback).toContain('到达证据未通过');
    await expect(site).toHaveURL(url);
  } finally {
    await closeMock();
  }
});

for (const searchFirst of [false, true]) test(`同名入口落错区域后主动补看（${searchFirst ? '先搜索' : '直接判断'}）`,
  async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/export-scopes';
  const token = 'webguide-test-token-000000';
  const goal = '找到 Frame 1 的导出设置';
  const calls: GuideRequest[] = [];
  const closeMock = await mockModel(panel, token, async input => {
    calls.push(input);
    const region = input.page.nodes.find(node => node.label === 'Frame 1 properties')!;
    const pageTools = input.page.nodes.find(node => node.label === 'Page tools')!;
    const pageExport = input.page.nodes.find(node => node.label === 'Export settings' && node.region === pageTools.id)!;
    if (searchFirst && calls.length === 1) return { kind: 'observe', queries: [
      { type: 'search', query: 'Export settings' }, { type: 'region', id: region.id, includeOffscreen: true },
    ] };
    if (calls.length === (searchFirst ? 2 : 1)) {
      return { kind: 'highlight', targetId: pageExport.id, scopeId: pageTools.id, instruction: '点击导出设置。' };
    }
    if (!searchFirst && calls.length === 2) return { kind: 'point', targetId: pageExport.id, scopeId: region.id,
      requirements: [{ quote: goal, result: goal, source: 'point' }],
    };
    const scope = input.reads.find(read => read.query.type === 'inspect' && read.query.property === 'scope');
    const target = scope?.nodes.find(node => node.label === 'Export settings' && node.id !== pageExport.id);
    if (!target) return { kind: 'blocked', instruction: '还没有看到图层属性。' };
    return { kind: 'point', targetId: target.id, scopeId: region.id,
      ...(searchFirst ? { requirements: [{ quote: goal, result: goal, source: 'point' }] } : {}) };
  });
  try {
    const context = panel.context();
    await context.route(url, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <style>main{display:flex;gap:40px} aside{height:180px;width:240px;overflow:auto}
        #export{margin-top:380px;margin-bottom:120px}</style>
      <main>
        <section aria-label="Page tools"><button id="page-export">Export settings</button>
          <button role="treeitem" aria-selected="true">Frame 1</button></section>
        <aside aria-label="Frame 1 properties" id="frame-properties">
          <h2>Frame 1 settings</h2>
          <section aria-label="Export" id="export"><button id="frame-export">Export settings</button></section>
        </aside>
      </main>` }));
    const site = await context.newPage();
    await site.goto(url);
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    const wrong = site.locator('#page-export');
    const target = site.locator('#frame-export');
    await expect(target).not.toBeInViewport();
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    await expect(target).toBeInViewport();
    await expect(target).toHaveClass(/driver-active-element/);
    await expect(panel.getByRole('status')).toHaveText('已完成。找到 Frame 1 的导出设置。');
    await expect(wrong).not.toHaveClass(/driver-active-element/);
    expect(calls).toHaveLength(3);
    for (const call of calls.slice(searchFirst ? 2 : 1)) {
      expect(call.feedback).toContain('扩展已补看同名控件和各自区域');
      const scope = call.reads.find(read => read.query.type === 'inspect' && read.query.property === 'scope');
      const visible = scope?.nodes.find(node => node.label === 'Export settings' && node.viewport);
      const offscreen = scope?.nodes.find(node => node.label === 'Export settings' && !node.viewport);
      const root = scope?.nodes.find(node => node.id === offscreen?.region);
      expect(scope?.nodes.find(node => node.id === visible?.region)?.label).toBe('Page tools');
      expect(root?.label).toBe('Export');
      expect(scope?.nodes.find(node => node.id === root?.region)?.label).toBe('Frame 1 properties');
      expect(scope).toMatchObject({ candidates: expect.arrayContaining([
        expect.objectContaining({ targetId: visible?.id, path: expect.arrayContaining([expect.objectContaining({ label: 'Page tools' })]) }),
        expect.objectContaining({ targetId: offscreen?.id, path: expect.arrayContaining([
          expect.objectContaining({ label: 'Frame 1 properties', headings: ['Frame 1 settings'] }),
        ]) }),
      ]) });
    }
  } finally {
    await closeMock();
  }
});

test('当前选择可由收起的控件摘要确认', async ({ extension: { panel, activate } }) => {
  const siteUrl = 'https://workspace.example/visibility';
  const token = 'webguide-test-token-000000';
  const goal = '确认当前可见范围只限团队';
  const summary = 'Visibility: Team only';
  const closeMock = await mockModel(panel, token, async input => {
    const chooser = input.page.nodes.find(node => node.label === summary)!;
    if (input.feedback) return { kind: 'highlight', targetId: chooser.id, instruction: '收起可见范围菜单。' };
    return { kind: 'keep', requirements: [{ quote: goal, result: '可见范围只限团队', source: 'page' }],
      proofs: [{ index: 0, checks: [{ id: chooser.id, field: 'label', equals: summary }] }] };
  });
  try {
    const context = panel.context();
    await context.route(siteUrl, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main>'
      + '<button aria-expanded="true" onclick="this.setAttribute(\'aria-expanded\', \'false\')">' + summary + '</button>'
      + '</main>' }));
    const site = await context.newPage();
    await site.goto(siteUrl);
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    const chooser = site.getByRole('button', { name: summary });
    await expect(panel.getByRole('status')).toHaveText('收起可见范围菜单。');
    await expect(chooser).toHaveAttribute('aria-expanded', 'true');
    await chooser.click();
    await expect(chooser).toHaveAttribute('aria-expanded', 'false');
    await expect(panel.getByRole('status')).toHaveText('已完成。可见范围只限团队。');
    await expect(site.locator('.webguide-popover')).toHaveCount(0);
  } finally {
    await closeMock();
  }
});

test('操作后优先复查首读范围外的单选控件', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/appearance';
  const token = 'webguide-test-token-000000';
  const goal = '把字号调到大号';
  const calls: GuideRequest[] = [];
  const closeMock = await mockModel(panel, token, async input => {
    calls.push(input);
    const large = [...input.page.nodes, ...input.reads.flatMap(read => read.nodes)]
      .find(node => node.role === 'radio' && node.label === 'Large');
    if (large?.checked) return { kind: 'keep',
      proofs: [{ index: 0, checks: [{ id: large.id, field: 'checked', equals: true }] }],
    };
    const trigger = input.page.nodes.find(node => node.role === 'button' && node.label === 'Appearance');
    if (trigger?.expanded && !large) return { kind: 'observe', queries: [{ type: 'search', query: 'Large' }] };
    const target = large ?? trigger;
    if (target) return { kind: 'highlight', targetId: target.id, instruction: target.label,
      requirements: [{ quote: goal, source: 'page', result: '已调到大号' }],
    };
    return { kind: 'blocked', instruction: '没有可点击的字号设置。' };
  });
  try {
    const context = panel.context();
    await context.route(url, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <style>
        label { display: inline-block; padding: 12px; }
        input { opacity: 0; position: absolute; }
        #appearance { inset: 0; width: 100%; height: 100%; margin: 0; }
        .trigger { position: relative; display: inline-block; }
        .tools { display: grid; grid-template-columns: repeat(10, 85px); }
        main:has(#appearance:not(:checked)) fieldset { display: none; }
      </style>
      <main>
        <span class="trigger">
          <label aria-hidden="true" for="appearance">Appearance</label>
          <input type="checkbox" role="button" aria-label="Appearance" aria-expanded="false" id="appearance"
            onchange="this.setAttribute('aria-expanded', String(this.checked))">
        </span>
        <fieldset>
          <div class="tools">${Array.from({ length: 45 }, (_, index) => '<button>Tool ' + index + '</button>').join('')}</div>
          <input type="radio" name="size" id="standard" checked><label for="standard">Standard</label>
          <input type="radio" name="size" id="large"><label for="large">Large</label>
        </fieldset>
      </main>` }));
    const site = await context.newPage();
    await site.goto(url);
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    const appearance = site.locator('label[for="appearance"]');
    await expect(appearance).toHaveClass(/driver-active-element/);
    // 可见图标上方的透明输入控件会直接接到用户点击。
    await site.locator('#appearance').click();
    const large = site.locator('label[for="large"]');
    await expect(large).toHaveClass(/driver-active-element/);
    expect(calls.at(-1)?.page.nodes.some(node => node.label === 'Large')).toBe(false);
    expect(calls.at(-1)?.reads.flatMap(read => read.nodes)).toContainEqual(
      expect.objectContaining({ label: 'Large', checked: false }),
    );
    const beforeClick = calls.length;
    await large.click();
    await expect(site.locator('#large')).toBeChecked();
    await expect(panel.getByRole('status')).toHaveText('已完成。已调到大号。');
    await expect(site.locator('.webguide-popover')).toHaveCount(0);
    expect(calls.slice(beforeClick)).toHaveLength(1);
    expect(calls[beforeClick]?.reads).toEqual([]);
    expect(calls[beforeClick]?.page.nodes[0]).toMatchObject({ label: 'Large', checked: true });
    expect(calls[beforeClick]?.page.nodes).toHaveLength(40);
  } finally {
    await closeMock();
  }
});

test('点击高亮的自定义控件后，用同一标题的实测字号核对结果', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/article';
  const token = 'webguide-test-token-000000';
  const goal = '把文章标题的字号调大';
  const calls: GuideRequest[] = [];
  const closeMock = await mockModel(panel, token, async input => {
    calls.push(input);
    const nodes = [...input.reads.flatMap(read => read.nodes), ...input.page.nodes];
    const title = nodes.find(node => node.role === 'heading' && node.label === 'Article title')!;
    const requirements = [{ quote: goal, source: 'page', result: '文章标题字号已调大' }];
    if (!title.fontSize) return { kind: 'observe', requirements,
      queries: [{ type: 'inspect', id: title.id, property: 'fontSize' }] };
    if (title.fontSize.currentPx > 36) return { kind: 'keep', proofs: [{ index: 0, checks: [
      { id: title.id, field: 'label', equals: title.label }, { id: title.id, field: 'fontSize', equals: 'increased' },
    ] }] };
    const label = input.recentAction ? 'Large' : 'Text settings';
    const control = nodes.find(node => node.label === label);
    const caption = nodes.find(node => node.label === 'Font size');
    if (caption && !input.reads.some(read => read.query.type === 'inspect')) {
      return { kind: 'observe', queries: [{ type: 'inspect', id: caption.id }] };
    }
    if (!control) {
      return { kind: 'observe', queries: [{ type: 'search', query: input.recentAction ? 'Font size' : label }] };
    }
    return { kind: 'highlight', targetId: control.id, instruction: label };
  });
  try {
    const context = panel.context();
    await context.route(url, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <style>
        main { padding: 24px; }
        #title { font-size: 36px; }
        .custom { cursor: pointer; width: fit-content; padding: 8px; }
      </style>
      <main>
        <h1 id="title">Article title</h1>
        <h2 id="related">Related article</h2>
        <div class="custom" id="inert">Pointer-only text</div>
        <div class="custom" id="settings">Text settings</div>
        <div hidden id="choices">
          <div>Font size</div>
          <div><div class="custom">Small</div><div class="custom">Standard</div><div class="custom" id="large">Large</div></div>
          <div>Theme</div><button>Dark</button>
        </div>
      </main>
      <script>
        let selections = 0;
        document.querySelector('main').addEventListener('click', event => {
          if (event.target.id === 'settings') document.querySelector('#choices').hidden = false;
          if (event.target.id !== 'large') return;
          if (++selections === 1) document.querySelector('#related').style.fontSize = '44px';
          else document.querySelector('#title').style.fontSize = '44px';
        });
      </script>` }));
    const site = await context.newPage();
    await site.goto(url);
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    const settings = site.locator('#settings');
    const large = site.locator('#large');
    await expect(settings).toHaveClass(/driver-active-element/);
    expect(calls[0]?.page.nodes.every(node => node.fontSize === undefined)).toBe(true);
    expect(calls[1]?.reads[0]?.nodes[0]?.fontSize).toEqual({ currentPx: 36 });

    // 点击别处的手形文字不打断正在展示的指引。
    const beforeClick = calls.length;
    await site.locator('#inert').click();
    await site.waitForTimeout(400);
    expect(calls).toHaveLength(beforeClick);
    await settings.click();
    await expect(large).toHaveClass(/driver-active-element/);
    expect(calls[beforeClick]).toMatchObject({ recentAction: 'Text settings', recentClick: { role: 'text', label: 'Text settings' } });
    expect(calls[beforeClick]?.page.nodes).toContainEqual(expect.objectContaining({
      label: 'Article title', fontSize: { beforeActionPx: 36, currentPx: 36 },
    }));
    for (const queryType of ['search', 'inspect']) {
      const choices = calls.at(-1)?.reads.find(read => read.query.type === queryType)?.nodes.map(node => node.label);
      expect(choices).toEqual(expect.arrayContaining(['Font size', 'Small', 'Standard', 'Large']));
      expect(choices).not.toContain('Dark');
    }

    // 第一次点击只改了另一个标题。必须等用户的目标标题变大才收尾。
    const beforeSelection = calls.length;
    await large.click();
    await expect.poll(() => calls.length).toBeGreaterThan(beforeSelection);
    await expect(large).toHaveClass(/driver-active-element/);
    await expect(site.locator('#related')).toHaveCSS('font-size', '44px');
    expect(calls[beforeSelection]?.page.nodes).toContainEqual(expect.objectContaining({
      label: 'Article title', fontSize: { beforeActionPx: 36, currentPx: 36 },
    }));

    await large.click();
    await expect(panel.getByRole('status')).toHaveText('已完成。文章标题字号已调大。');
    await expect(site.locator('#title')).toHaveCSS('font-size', '44px');
    expect(calls.at(-1)?.page.nodes).toContainEqual(expect.objectContaining({
      label: 'Article title', fontSize: { beforeActionPx: 36, currentPx: 44 },
    }));
    await expect(site.locator('.webguide-popover')).toHaveCount(0);
  } finally {
    await closeMock();
  }
});

test('本机经验自动复验后可快速高亮，现场不完整时给线索，明确冲突时跳过', async ({ extension: { panel, activate } }) => {
  const siteRoot = 'https://reader.example/';
  const token = 'webguide-test-token-000000';
  const goal = '把文章标题的字号调大';
  const rephrased = '让这篇文章的标题字更大些';
  const calls: GuideRequest[] = [];
  const hints: ExperienceHint[][] = [];
  const closeMock = await mockModel(panel, token, async (input, _signal, _destinations, experience) => {
    calls.push(input);
    hints.push(experience);
    const nodes = [...input.reads.flatMap(read => read.nodes), ...input.page.nodes];
    const title = nodes.find(node => node.role === 'heading' && node.label === input.page.title)!;
    const requirements = [{ quote: input.goal, source: 'page', result: '文章标题字号已调大' }];
    if (title.fontSize?.beforeActionPx === 36 && title.fontSize.currentPx === 44) {
      return { kind: 'keep', requirements, proofs: [{ index: 0, checks: [
        { id: title.id, field: 'label', equals: title.label }, { id: title.id, field: 'fontSize', equals: 'increased' },
      ] }] };
    }
    if (input.page.title === 'Article F' && !input.recentAction) {
      const settings = input.page.nodes.find(node => node.label === 'Article settings')!;
      return { kind: 'highlight', targetId: settings.id, instruction: '打开 Article settings。', requirements };
    }
    const caption = input.page.title === 'Article C' ? 'Heading size' : 'Font size';
    const group = input.reads.find(read => read.nodes.some(node => node.label === caption));
    const option = group?.nodes.find(node => node.label === (input.page.title === 'Article E' ? 'Huge' : 'Large'));
    if (option && title.fontSize) return { kind: 'highlight', targetId: option.id, instruction: '选择 Large。', requirements };
    return { kind: 'observe', requirements, queries: [
      { type: 'search', query: caption }, { type: 'inspect', id: title.id, property: 'fontSize' },
    ] };
  }, undefined, true);

  const context = panel.context();
  const experience = () => panel.evaluate(async (): Promise<ExperienceMap> => {
    const key = 'guide-experience-map-v2';
    const stored = await Reflect.get(globalThis, 'chrome').storage.local.get(key);
    return stored[key] ?? { version: 2, steps: [] };
  });
  const mode = (value: 'text' | 'map' | 'fast' | 'adaptive') => panel.evaluate(value => {
    const storage = Reflect.get(globalThis, 'chrome').storage.session;
    return value === 'adaptive' ? storage.remove('guide-experience-comparison')
      : storage.set({ 'guide-experience-comparison': value });
  }, value);
  try {
    await context.route(siteRoot + '*', route => {
      const url = new URL(route.request().url());
      const article = url.pathname.slice(1);
      const repeat = article === 'a' && !url.searchParams.has('repeat');
      const caption = article === 'c' ? 'Heading size' : 'Font size';
      const startingSize = article === 'd' ? 34 : 36;
      const title = article === 'copy' ? 'Article A' : `Article ${article.toUpperCase()}`;
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
        <style>h1 { font-size: ${startingSize}px; } .choice { cursor: pointer; padding: 8px; width: fit-content; }</style>
        <main>
          <h1 id="title">${title}</h1><h2 id="related">Related story</h2>
          <button id="settings" ${article === 'f' ? '' : 'hidden'}>Article settings</button>
          <div id="menu" ${article === 'f' ? 'hidden' : ''}>
            <div>Theme</div><div><div class="choice">Compact</div><div class="choice" id="other">Large</div></div>
            <div>${caption}</div><div><div class="choice">Small</div><div class="choice" id="large">${article === 'e' ? 'Huge' : 'Large'}</div></div>
          </div>
        </main>
        <script>
          let selections = 0;
          document.querySelector('#settings').onclick = () => { document.querySelector('#menu').hidden = false; };
          document.querySelector('#large').addEventListener('click', () => {
            if (${repeat} && ++selections === 1) document.querySelector('#related').style.fontSize = '44px';
            else {
              document.querySelector('#title').style.fontSize = '44px';
              document.querySelector('#menu').hidden = true;
            }
          });
        </script>` });
    });

    async function start(article: string, userGoal: string, expected = '#large') {
      const site = await context.newPage();
      await site.goto(siteRoot + article);
      await site.bringToFront();
      await activate(site);
      const first = calls.length;
      await panel.getByLabel('我想做什么').fill(userGoal);
      await panel.getByLabel('模型 API 密钥').fill(token);
      await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
      await expect(site.locator(expected)).toHaveClass(/driver-active-element/);
      await expect(site.locator('#other')).not.toHaveClass(/driver-active-element/);
      return { site, startCalls: calls.slice(first), startHints: hints.slice(first) };
    }

    async function finish(site: Awaited<ReturnType<typeof context.newPage>>) {
      await site.locator('#large').click();
      await expect(site.locator('#title')).toHaveCSS('font-size', '44px');
      await expect(panel.getByRole('status')).toHaveText('已完成。文章标题字号已调大。');
      await site.close();
    }

    const first = await start('a', goal);
    expect(first.startCalls).toHaveLength(2);
    expect(first.startCalls[0].reads).toEqual([]);
    await first.site.locator('#large').click();
    await expect(first.site.locator('#related')).toHaveCSS('font-size', '44px');
    await expect(first.site.locator('#title')).toHaveCSS('font-size', '36px');
    await expect(first.site.locator('#large')).toHaveClass(/driver-active-element/);
    expect((await experience()).steps).toEqual([]);
    await finish(first.site);
    await expect.poll(experience).toMatchObject({ steps: [{ site: 'reader.example', start: { caption: 'Font size' },
      action: { option: 'Large' }, outcomes: [{ direction: 'increased', starts: [{ beforePx: 36, observations: 1 }] }] }] });

    // 同一文章的查询参数和同标题副本都只增加观察次数。新的文章才完成复验。
    for (const repeated of ['a?repeat=1', 'copy']) {
      const replay = await start(repeated, rephrased);
      expect(replay.startCalls).toHaveLength(1);
      await finish(replay.site);
    }
    await expect.poll(async () => (await experience()).steps[0].outcomes[0].starts[0].observations).toBe(3);
    expect((await experience()).steps[0].outcomes[0].starts[0].reviewedAt).toBeUndefined();
    const warm = await start('b', rephrased);
    expect(warm.startCalls).toHaveLength(1);
    expect(warm.startCalls[0].reads.map(read => read.nodes[0].label)).toEqual(['Font size', 'Article B']);
    expect(warm.startCalls[0].reads[0].nodes.map(node => node.label)).toEqual(['Font size', 'Large']);
    await finish(warm.site);
    await expect.poll(async () => (await experience()).steps[0]?.outcomes[0].starts[0].reviewedAt).toEqual(expect.any(Number));

    await mode('text');
    const text = await start('b', rephrased);
    expect(text.startCalls).toHaveLength(2);
    expect(text.startCalls[0].reads).toEqual([]);
    expect(text.startHints[0]).toEqual([expect.objectContaining({ advice: expect.stringContaining('「Font size」') })]);
    await finish(text.site);

    await mode('map');
    const map = await start('b', rephrased);
    expect(map.startCalls).toHaveLength(1);
    expect(map.startHints[0]).toEqual([]);
    await finish(map.site);

    await mode('adaptive');
    const fast = await start('b', rephrased);
    expect(fast.startCalls).toEqual([]);
    await expect(fast.site.locator('#title')).toHaveCSS('font-size', '36px');
    await expect(panel.getByRole('status')).not.toContainText('已完成');
    const beforeFinish = calls.length;
    await finish(fast.site);
    expect(calls).toHaveLength(beforeFinish + 1);

    const changed = await start('c', rephrased);
    expect(changed.startCalls).toHaveLength(2);
    expect(changed.startCalls[0].reads).toEqual([]);
    expect(changed.startHints[0]).toEqual([expect.objectContaining({ advice: expect.stringContaining('「Font size」') })]);
    await changed.site.close();

    const differentSize = await start('d', rephrased);
    expect(differentSize.startCalls).toHaveLength(2);
    expect(differentSize.startCalls[0].reads).toEqual([]);
    expect(differentSize.startHints[0]).toEqual([]);
    await differentSize.site.close();

    const missingOption = await start('e', rephrased);
    expect(missingOption.startCalls).toHaveLength(2);
    expect(missingOption.startCalls[0].reads).toEqual([]);
    expect(missingOption.startHints[0]).toEqual([]);
    await missingOption.site.close();

    const closed = await start('f', rephrased, '#settings');
    expect(closed.startCalls).toHaveLength(1);
    expect(closed.startHints[0]).toHaveLength(1);
    const beforeMenu = calls.length;
    await closed.site.locator('#settings').click();
    await expect(closed.site.locator('#large')).toHaveClass(/driver-active-element/);
    expect(calls).toHaveLength(beforeMenu);
    await finish(closed.site);

    const compound = await start('b', '把文章标题的字号调大，然后切换深色主题');
    expect(compound.startCalls).toHaveLength(1);
    await compound.site.close();

    const beforeDisabled = await experience();
    await panel.getByText('模型设置', { exact: true }).click();
    await panel.getByLabel('启用导航经验（试验）').uncheck();
    await panel.getByText('模型设置', { exact: true }).click();
    const disabled = await start('b', rephrased);
    expect(disabled.startCalls).toHaveLength(2);
    expect(disabled.startCalls[0].reads).toEqual([]);
    await finish(disabled.site);
    expect(await experience()).toEqual(beforeDisabled);

    // 旧格式可以在新版本中继续给模型预读。独立复验记录由新试验产生。
    await panel.evaluate(async () => {
      const storage = Reflect.get(globalThis, 'chrome').storage.local;
      await storage.remove('guide-experience-map-v2');
      await storage.set({ 'guide-heading-size-experience-v1': [
        { site: 'reader.example', caption: 'Font size', option: 'Large', direction: 'increased', beforePx: 36 },
      ] });
    });
    await panel.getByText('模型设置', { exact: true }).click();
    await panel.getByLabel('启用导航经验（试验）').check();
    await panel.getByText('模型设置', { exact: true }).click();
    const migrated = await start('b', rephrased);
    expect(migrated.startCalls).toHaveLength(1);
    expect((await experience()).steps[0].outcomes[0].starts[0].reviewedAt).toBeUndefined();
    await migrated.site.close();
  } finally {
    await closeMock();
  }
});

test('站点文字经验由模型结合当前图层使用，同名导出入口不触发快速高亮', async ({ extension: { panel, activate } }) => {
  const url = 'https://www.figma.com/design/webguide-export-fixture';
  const token = 'webguide-test-token-000000';
  const goal = '找到 Card 图层的导出设置';
  const calls: ExperienceHint[][] = [];
  const closeMock = await mockModel(panel, token, async (input, _signal, _destinations, experience) => {
    calls.push(experience);
    const scope = input.page.nodes.find(node => node.label === 'Card Design')!;
    if (!input.reads.length) return { kind: 'observe', queries: [{ type: 'region', id: scope.id }] };
    const target = input.reads[0].nodes.find(node => node.label === 'Export settings')!;
    return { kind: 'point', targetId: target.id, scopeId: scope.id,
      requirements: [{ quote: goal, source: 'point', result: '找到 Card 图层的导出设置' }] };
  }, undefined, true);
  try {
    const context = panel.context();
    await context.route(url, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><main>
      <section aria-label="Page tools"><button id="page-export">Export settings</button></section>
      <section aria-label="Card Design"><h2>Card</h2><button id="card-export">Export settings</button></section>
    </main>` }));
    const site = await context.newPage();
    await site.goto(url);
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    await expect(site.locator('#card-export')).toHaveClass(/driver-active-element/);
    await expect(site.locator('#page-export')).not.toHaveClass(/driver-active-element/);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual([expect.objectContaining({ advice: expect.stringContaining('属性面板') })]);
    await expect(panel.getByRole('status')).toContainText('已完成');
  } finally {
    await closeMock();
  }
});

test('文字提示之后滚动面板，即使没有区域编号也会重新观察', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/scroll-settings';
  const token = 'webguide-test-token-000000';
  const goal = '找到发布设置入口';
  const calls: GuideRequest[] = [];
  const closeMock = await mockModel(panel, token, async input => {
    calls.push(input);
    if (calls.length === 1) return { kind: 'message', instruction: '向下滚动属性面板。',
      requirements: [{ quote: goal, source: 'point', result: goal }] };

    const target = input.reads.flatMap(read => read.nodes).find(node => node.label === '发布设置');
    if (!target?.viewport) return { kind: 'observe', queries: [{ type: 'search', query: '发布设置' }] };
    return { kind: 'keep', proofs: [{ index: 0, targetId: target.id,
      checks: [{ id: target.id, field: 'label', equals: target.label }] }] };
  });
  try {
    const context = panel.context();
    await context.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
      <style>
        main { display: flex; gap: 24px; }
        #tools { display: grid; grid-template-columns: repeat(8, 70px); }
        #settings { height: 200px; width: 250px; overflow-y: auto; }
        .spacer { height: 530px; }
      </style>
      <main>
        <div id="tools">${Array.from({ length: 45 }, (_, index) => '<button>Tool ' + index + '</button>').join('')}</div>
        <section id="settings" aria-label="属性面板">
          <div class="spacer"></div><button>发布设置</button><div class="spacer"></div>
        </section>
      </main>` }));
    const site = await context.newPage();
    await site.goto(url);
    const settings = site.locator('#settings');
    await settings.evaluate(element => { element.scrollTop = 40; });
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    await expect(panel.getByRole('status')).toHaveText('向下滚动属性面板。');
    await settings.hover();
    await site.mouse.wheel(0, 460);
    await expect.poll(() => settings.evaluate(element => element.scrollTop)).toBeGreaterThan(440);
    const target = site.getByRole('button', { name: '发布设置' });
    await expect(target).toBeInViewport();
    await expect(target).toHaveClass(/driver-active-element/);
    await expect(panel.getByRole('status')).toHaveText('已完成。找到发布设置入口。');
    // 滚动区域的方向标志和首读列表都没变。新控件由补看找出。
    expect(calls[1]?.page).toEqual(calls[0]?.page);
    expect(calls).toHaveLength(3);
  } finally {
    await closeMock();
  }
});

test('网页报告导出成功后，由用户单独确认已经下载', async ({ extension: { panel, activate } }) => {
  const siteUrl = 'https://workspace.example/download';
  const token = 'webguide-test-token-000000';
  const calls: GuideRequest[] = [];
  const closeMock = await mockModel(panel, token, async input => {
    calls.push(input);
    const node = input.page.nodes.find(node => node.role === 'status')!;
    const checks = [{ id: node.id, field: 'label', equals: node.label }];
    return { kind: 'keep', requirements: [
      { quote: '确认导出成功', result: '网页已导出', source: 'page' },
      { quote: '并且已下载到电脑', result: '文件已下载到电脑', source: 'user' },
    ], proofs: [{ index: 0, checks }, { index: 1, checks }] };
  });
  try {
    const context = panel.context();
    await context.route(siteUrl, route => route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><main><p role="status">Export succeeded. File downloaded to your computer.</p></main>' }));
    const site = await context.newPage();
    await site.goto(siteUrl);
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill('确认导出成功并且已下载到电脑');
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    await expect(panel.getByRole('status')).toContainText('请确认下面这项结果');
    await expect(panel.getByText('文件已下载到电脑', { exact: true })).toBeVisible();
    const confirmation = panel.getByRole('button', { name: '确认这项已完成' });
    await confirmation.evaluate(button => (button as HTMLButtonElement).click());
    await expect(panel.getByRole('status')).toHaveText('已完成。网页已导出，文件已下载到电脑（由你确认）。');
    await expect(confirmation).toHaveCount(0);
    expect(calls).toHaveLength(1);
  } finally {
    await closeMock();
  }
});

for (const outcome of ['到达新页面', '跳转取消后恢复原页面'] as const) {
  test(`浏览器等待导航响应时先暂停观察，${outcome}`, async ({ extension: { panel } }) => {
    const origin = 'https://workspace.example';
    const list = origin + '/home';
    const destination = origin + '/settings';
    const token = 'webguide-test-token-000000';
    const canceled = outcome === '跳转取消后恢复原页面';
    const oldPageHint = '仍在原页面，请重新打开设置。';
    const calls: { title: string; waiting: boolean }[] = [];
    let waiting = false;
    const closeMock = await mockModel(panel, token, async input => {
      calls.push({ title: input.page.title, waiting });
      if (calls.length === 1) {
        const entry = input.page.nodes.find(node => node.role === 'link' && node.label === 'Open settings')!;
        return { kind: 'highlight', targetId: entry.id, instruction: '打开设置。',
          requirements: [{ start: null, result: '已打开设置', source: 'arrival' }] };
      }
      if (input.page.title === 'Home') return { kind: 'message', instruction: oldPageHint };
      const checks = input.page.nodes.filter(node => ['Settings', 'Save'].includes(node.label))
        .map(({ id, label }) => ({ id, field: 'label', equals: label }));
      return { kind: 'keep', proofs: [{ index: 0, checks }] };
    });
    try {
      const context = panel.context();
      await context.route(list, route => route.fulfill({ contentType: 'text/html',
        body: `<main><h1>Home</h1><a href="${destination}">Open settings</a></main>` }));
      await context.route(destination, async route => {
        waiting = true;
        // 让导航保持未提交，时间超过扩展的点击合并窗口。
        await new Promise(resolve => setTimeout(resolve, 750));
        waiting = false;
        await route.fulfill(canceled ? { status: 204 } : {
          contentType: 'text/html', body: '<main><h1>Settings</h1><button>Save</button></main>',
        });
      });
      const site = await context.newPage();
      await site.goto(list);
      await site.bringToFront();
      await panel.getByLabel('我想做什么').fill('带我打开设置');
      await panel.getByLabel('模型 API 密钥').fill(token);
      await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
      const link = site.getByRole('link', { name: 'Open settings' });
      await expect(link).toHaveClass(/driver-active-element/);
      await link.click();
      await expect(panel.getByRole('status')).toHaveText(canceled ? oldPageHint : '已完成。已打开设置。');
      await expect(site).toHaveURL(canceled ? list : destination);
      expect(calls).toEqual([{ title: 'Home', waiting: false }, { title: canceled ? 'Home' : 'Settings', waiting: false }]);
    } finally {
      await closeMock();
    }
  });
}

test('打开侧栏后可以直接引导当前网页，无需先点工具栏授权', async ({ extension: { panel } }) => {
  const url = 'http://workspace.example/toolbar';
  const token = 'webguide-test-token-000000';
  const calls: GuideRequest[] = [];
  const closeMock = await mockModel(panel, token, async input => {
    calls.push(input);
    const target = input.page.nodes.find(node => node.label === 'Settings')!;
    return { kind: 'highlight', instruction: '打开 Settings', targetId: target.id };
  });
  try {
    const context = panel.context();
    await context.route(url, route => route.fulfill({
      contentType: 'text/html', body: '<!doctype html><main><button>Settings</button></main>',
    }));
    const site = await context.newPage();
    await site.goto(url);
    await panel.getByLabel('我想做什么').fill('找到当前页的设置入口');
    await panel.getByLabel('模型 API 密钥').fill(token);
    await site.bringToFront();
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(site.getByRole('button', { name: 'Settings' })).toHaveClass(/driver-active-element/);
    expect(calls).toHaveLength(1);
  } finally {
    await closeMock();
  }
});

test('页面在连接时不可见，重新显示后可续接原任务', async ({ extension: { panel } }) => {
  const url = 'https://workspace.example/after-redirect';
  const token = 'webguide-test-token-000000';
  const goal = '找到通知设置入口';
  const requests: GuideRequest[] = [];
  const closeMock = await mockModel(panel, token, async input => {
    requests.push(input);
    const button = input.page.nodes.find(node => node.label === 'Notification settings')!;
    return { kind: 'point', targetId: button.id,
      requirements: [{ start: null, result: '找到通知设置入口', source: 'point' }] };
  });
  try {
    const context = panel.context();
    await context.route(url, route => route.fulfill({ contentType: 'text/html',
      body: '<main><h1>Account</h1><button>Notification settings</button></main>' }));
    const site = await context.newPage();
    await site.goto(url);
    await site.bringToFront();
    // 模拟页面刚跳转完成时窗口还在后台。页面脚本读到的是浏览器的隔离环境。
    await panel.evaluate(async () => {
      const { chrome } = globalThis as unknown as { chrome: {
        tabs: { query(options: { active: boolean; currentWindow: boolean }): Promise<{ id?: number }[]> };
        scripting: { executeScript(options: { target: { tabId: number }; func: () => void }): Promise<unknown> };
      } };
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) throw new Error('Missing test tab');
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => {
        let visible = false;
        Object.defineProperty(document, 'visibilityState', { get: () => visible ? 'visible' : 'hidden' });
        document.addEventListener('webguide-test-show', () => {
          visible = true;
          document.dispatchEvent(new Event('visibilitychange'));
        }, { once: true });
      } });
    });
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(panel.getByRole('status')).toHaveText('页面已变化，正在重新连接。');
    expect(requests).toHaveLength(0);
    await site.evaluate(() => document.dispatchEvent(new Event('webguide-test-show')));
    await expect(panel.getByRole('status')).toHaveText('已完成。找到通知设置入口。');
    expect(requests.map(input => input.goal)).toEqual([goal]);
  } finally {
    await closeMock();
  }
});

test('属性栏按钮没变时，选中对象变化也会使在途回复失效', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/design';
  const token = 'webguide-test-token-000000';
  let started!: () => void;
  let release!: () => void;
  const firstRequest = new Promise<void>(resolve => { started = resolve; });
  const slow = new Promise<void>(resolve => { release = resolve; });
  const closeMock = await mockModel(panel, token, async input => {
    const target = input.page.nodes.find(node => node.label === 'Export')!;
    const selected = input.page.nodes.find(node => node.selected)?.label;
    if (selected === 'Layer A') {
      started();
      await slow;
    }
    return { kind: 'highlight', targetId: target.id, instruction: 'Export ' + selected };
  });
  try {
    const context = panel.context();
    await context.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>'
      + '<main><div role="tree"><div role="treeitem" aria-selected="true">Layer A</div>'
      + '<div role="treeitem" aria-selected="false">Layer B</div></div><button>Export</button></main>' }));
    const site = await context.newPage();
    await site.goto(url);
    await site.evaluate(() => {
      new MutationObserver(() => {
        if (document.querySelector('.webguide-popover')?.textContent?.includes('Export Layer A')) {
          document.body.dataset.staleGuide = 'shown';
        }
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill('找到当前选中对象的导出按钮');
    await panel.getByLabel('模型 API 密钥').fill(token);
    await site.bringToFront();
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    await firstRequest;

    await site.evaluate(() => {
      const [a, b] = document.querySelectorAll('[role="treeitem"]');
      a.setAttribute('aria-selected', 'false');
      b.setAttribute('aria-selected', 'true');
    });
    release();
    await expect(panel.getByRole('status')).toHaveText('Export Layer B');
    await expect(site.locator('.webguide-popover')).toContainText('Export Layer B');
    await expect(site.locator('body')).not.toHaveAttribute('data-stale-guide', 'shown');

    // 侧栏是界面。卸载侧栏页面时，同一个后台会话继续持有网页和高亮。
    const panelUrl = panel.url();
    await panel.goto('about:blank');
    await expect(site.locator('.webguide-popover')).toContainText('Export Layer B');
    await panel.goto(panelUrl);
    await expect(panel.getByLabel('我想做什么')).toHaveValue('找到当前选中对象的导出按钮');
    await expect(panel.getByLabel('模型 API 密钥')).toHaveValue(token);
    await expect(panel.getByRole('status')).toHaveText('Export Layer B');
    await panel.getByText('模型设置', { exact: true }).click();
    await panel.getByLabel('模型 API 地址').fill('https://another-model.example/v1');
    await expect(panel.getByLabel('模型 API 密钥')).toHaveValue('');
  } finally {
    release();
    await closeMock();
  }
});

for (const sameDestination of [true, false]) {
  test(`仓库同名链接${sameDestination ? '同一地址时直接高亮' : '地址不同则保留补看结果复核区域'}`, async ({ extension: { panel } }) => {
    const url = 'https://workspace.example/repo';
    const key = 'webguide-test-release-links';
    const calls: GuideRequest[] = [];
    const closeMock = await mockModel(panel, key, async input => {
      calls.push(input);
      const scope = input.page.nodes.find(node => node.label === 'Repository details')!;
      if (calls.length === 1) return { kind: 'observe', queries: [{ type: 'search', query: 'Releases' }] };
      const links = [...new Map(input.reads.flatMap(read => read.nodes)
        .filter(node => node.label === 'Releases' && node.role === 'link').map(node => [node.id, node])).values()];
      const target = links.find(node => node.region === scope.id);
      if (!target) return { kind: 'message', instruction: '请向下滚动查找 Releases。' };
      expect(links).toHaveLength(2);
      return { kind: 'highlight', targetId: target.id, instruction: '点击右侧的 Releases。',
        ...(sameDestination ? {} : { scopeId: scope.id }) };
    });
    try {
      const context = panel.context();
      await context.route(url, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
        <style>article{margin-top:1400px}</style><main>
          <aside aria-label="Repository details"><h2>Releases</h2><a id="sidebar" href="/repo/releases">Releases</a></aside>
          <article><h2>README</h2><a id="readme" href="${sameDestination ? url + '/releases' : '/other/releases'}">Releases</a></article>
        </main>` }));
      const site = await context.newPage();
      await site.goto(url);
      await site.bringToFront();
      await panel.getByLabel('我想做什么').fill('找到这个项目发布的可下载的软件包');
      await panel.getByLabel('模型 API 密钥').fill(key);
      await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
      await expect(site.locator('#sidebar')).toHaveClass(/driver-active-element/);
      await expect(site.locator('#readme')).not.toHaveClass(/driver-active-element/);
      await expect(panel.getByRole('status')).toHaveText('点击右侧的 Releases。');
      expect(await site.evaluate(() => scrollY)).toBe(0);
      expect(calls).toHaveLength(sameDestination ? 2 : 3);
      if (!sameDestination) expect(calls[2]?.feedback).toContain('扩展已补看同名控件和各自区域');
    } finally {
      await closeMock();
    }
  });
}

for (const clipped of [false, true]) {
  test(`导航栏${clipped ? '确实裁住入口时显示卡点' : '的亚像素取整不妨碍高亮可点击的入口'}`, async ({ extension: { panel } }) => {
    const url = 'https://workspace.example/repo';
    const key = 'webguide-test-fractional-nav';
    const goal = '找到这个项目的 issue 页面';
    let calls = 0;
    const closeMock = await mockModel(panel, key, async input => {
      calls++;
      const target = input.page.nodes.find(node => node.role === 'link' && node.label === 'Issues (29)')!;
      expect(target).toMatchObject({ viewport: true, available: true });
      return { kind: 'point', targetId: target.id, requirements: [{ quote: goal, result: '找到 Issues 入口', source: 'point' }] };
    });
    try {
      const context = panel.context();
      await context.route(url, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
        <style>li{display:flex;width:113.15625px;overflow:hidden}
          a{display:block;flex:none;width:${clipped ? '125px' : '100%'};height:32px}</style>
        <nav aria-label="Repository"><ul><li><a href="/repo/issues">Issues (29)</a></li></ul></nav>` }));
      const site = await context.newPage();
      await site.goto(url);
      await site.bringToFront();
      const link = site.getByRole('link', { name: 'Issues (29)' });
      const fractionalWidth = await link.evaluate(node => node.getBoundingClientRect().width - node.parentElement!.clientWidth);
      if (clipped) expect(fractionalWidth).toBeGreaterThan(10);
      else {
        expect(fractionalWidth).toBeGreaterThan(0);
        expect(fractionalWidth).toBeLessThan(0.5);
      }

      await panel.getByLabel('我想做什么').fill(goal);
      await panel.getByLabel('模型 API 密钥').fill(key);
      await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

      if (clipped) {
        await expect(panel.getByRole('status')).toHaveText('找到了候选入口「Issues (29)」，但未能核对它的位置。可以调整页面后继续。');
        await expect(link).not.toHaveClass(/driver-active-element/);
      } else {
        await expect(link).toHaveClass(/driver-active-element/);
        await expect(panel.getByRole('status')).toHaveText('已完成。找到 Issues 入口。');
        expect(calls).toBe(1);
      }
      await expect(site).toHaveURL(url);
    } finally {
      await closeMock();
    }
  });
}

for (const kind of ['point', 'highlight'] as const) {
  test(`屏外或被裁剪的控件只滚动所属面板，使用原判断高亮（${kind}）`, async ({ extension: { panel, activate } }) => {
    const url = 'https://workspace.example/offscreen-control';
    const key = 'webguide-test-token-000000';
    const calls: GuideRequest[] = [];
    const goal = kind === 'point' ? '找到 Frame 1 的导出设置' : '带我打开 Frame 1 的导出设置';
    const closeMock = await mockModel(panel, key, async input => {
      calls.push(input);
      if (calls.length === 1) return { kind: 'observe', queries: [{ type: 'search', query: 'Export settings' }] };
      const scope = input.page.nodes.find(node => node.label === 'Frame 1 properties')!;
      const target = input.reads.flatMap(read => read.nodes)
        .find(node => node.label === 'Export settings' && node.region === scope.id)!;
      expect(target.viewport).toBe(kind === 'highlight');
      const common = { targetId: target.id, scopeId: scope.id };
      return kind === 'point'
        ? { kind, ...common, requirements: [{ quote: goal, result: '找到 Frame 1 的导出设置', source: 'point' }] }
        : { kind, ...common, instruction: '点击 Frame 1 的导出设置。' };
    });
    try {
      const context = panel.context();
      await context.route(url, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
        <style>body{min-height:1800px} main{display:flex;gap:24px}
          aside{height:180px;width:200px;overflow:auto;scroll-behavior:smooth} .spacer{height:380px} #frame-properties .spacer{height:${kind === 'highlight' ? 172 : 380}px}</style>
        <main>
          <aside aria-label="Page tools" id="page-tools">
            <button id="wrong">Export settings</button><div class="spacer"></div>
          </aside>
          <aside aria-label="Frame 1 properties" id="frame-properties">
            <div class="spacer"></div><button id="target"
              onclick="this.dataset.overlayAtClick=String(Boolean(document.querySelector('.webguide-popover')))"
            ><span>Export settings</span></button>
          </aside>
        </main>` }));
      const site = await context.newPage();
      await site.goto(url);
      await site.bringToFront();
      await activate(site);
      const target = site.locator('#target');
      await expect(target).not.toBeInViewport({ ratio: 1 });

      await panel.getByLabel('我想做什么').fill(goal);
      await panel.getByLabel('模型 API 密钥').fill(key);
      await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

      await expect(target).toBeInViewport();
      await expect(target).toHaveClass(/driver-active-element/);
      await expect(panel.getByRole('status')).toHaveText(kind === 'point'
        ? '已完成。找到 Frame 1 的导出设置。' : '点击 Frame 1 的导出设置。');
      await expect(site.locator('#wrong')).not.toHaveClass(/driver-active-element/);
      await expect(target).not.toHaveAttribute('data-overlay-at-click');
      expect(await site.locator('#frame-properties').evaluate(panel => panel.scrollTop)).toBeGreaterThan(0);
      expect(await site.locator('#page-tools').evaluate(panel => panel.scrollTop)).toBe(0);
      expect(await site.evaluate(() => window.scrollY)).toBe(0);
      if (kind === 'point') {
        const popover = site.locator('.webguide-popover');
        await expect(popover).toBeVisible();
        await target.locator('span').click();
        await expect(target).toHaveAttribute('data-overlay-at-click', 'false');
        await expect(target).not.toHaveClass(/driver-active-element/);
        await expect(popover).toHaveCount(0);
        await expect(panel.getByRole('status')).toHaveText('已完成。找到 Frame 1 的导出设置。');
      }
      expect(calls).toHaveLength(2);
    } finally {
      await closeMock();
    }
  });
}

test('选择高亮区域里的选项后，整页跳转保留操作线索并用新证据继续', async ({ extension: { panel, activate } }) => {
  const origin = 'https://workspace.example';
  const token = 'webguide-test-token-000000';
  const goal = '先让我选一个工作区，再打开它的设置';
  const instruction = '请在这个列表里选择你要管理的工作区。';
  const calls: GuideRequest[] = [];
  const closeMock = await mockModel(panel, token, async input => {
    calls.push(input);
    const list = input.page.nodes.find(node => node.label === 'Choose workspace');
    if (list) return { kind: 'highlight', targetId: list.id, instruction,
      requirements: [{ quote: goal, result: '打开所选工作区的设置', source: 'arrival' }] };
    const settings = input.page.nodes.find(node => node.label === 'Settings');
    if (settings) return { kind: 'highlight', targetId: settings.id, instruction: '打开所选工作区的设置。' };
    const heading = input.page.nodes.find(node => node.label === 'Workspace settings')!;
    const save = input.page.nodes.find(node => node.label === 'Save')!;
    return { kind: 'keep', proofs: [{ index: 0, checks: [
      { id: heading.id, field: 'label', equals: heading.label }, { id: save.id, field: 'label', equals: save.label },
    ] }] };
  });
  try {
    const context = panel.context();
    await context.route(origin + '/**', route => {
      const path = new URL(route.request().url()).pathname;
      const body = path === '/selected'
        ? '<h1>Selected workspace</h1><a href="/settings">Settings</a>'
        : path === '/settings' ? '<h1>Workspace settings</h1><button>Save</button>'
          : '<section aria-label="Choose workspace"><h1>Pick one</h1><ul><li><a href="/selected"><span>Beta</span></a></li></ul></section>';
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main>' + body + '</main>' });
    });
    const site = await context.newPage();
    await site.goto(origin);
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(site.getByRole('region', { name: 'Choose workspace' })).toHaveClass(/driver-active-element/);
    await expect(panel.getByRole('status')).toHaveText(instruction);

    await site.locator('a[href="/selected"] span').click();
    const settings = site.getByRole('link', { name: 'Settings' });
    await expect(settings).toHaveClass(/driver-active-element/);
    const selected = calls.find(call => call.page.nodes.some(node => node.label === 'Selected workspace'))!;
    expect(selected.recentAction).toBe(instruction);
    expect(selected.previous).toBeUndefined();
    await expect(panel.getByRole('status')).toHaveText('打开所选工作区的设置。');

    // 在浏览器里自行跳转时，不把上一个高亮记成已经操作过。
    await site.goto(origin + '/settings');
    await expect(panel.getByRole('status')).toHaveText('已完成。打开所选工作区的设置。');
    const arrived = calls.find(call => call.page.nodes.some(node => node.label === 'Save'))!;
    expect(arrived.recentAction).toBeUndefined();
  } finally {
    await closeMock();
  }
});

test('选择尚未高亮的选项，换页和手动续跑仍保留实际点击的线索', async ({ extension: { panel } }) => {
  const start = 'https://workspace.example/start';
  const chooser = 'https://identity.example/chooser';
  const settings = 'https://workspace.example/settings?ticket=example-only';
  const token = 'webguide-test-token-000000';
  const goal = '打开我选的工作区设置';
  const clicks: unknown[] = [];
  let serviceAvailable = false;
  const closeMock = await mockModel(panel, token, async input => {
    const switcher = input.page.nodes.find(node => node.label === 'Switch workspace');
    if (switcher) return { kind: 'highlight', targetId: switcher.id, instruction: '打开工作区列表。' };
    if (input.page.site === 'identity.example') {
      return { kind: 'blocked', instruction: '暂时无法标出选择列表。',
        requirements: [{ start: null, result: '已打开所选工作区的设置', source: 'arrival' }] };
    }
    clicks.push(input.recentClick);
    if (!serviceAvailable) throw new ModelRequestError({ outcome: 'model-http', upstreamStatus: 503 });
    if (input.recentClick?.label !== 'Workspace B [邮箱]' || input.recentAction) {
      return { kind: 'blocked', instruction: '请再次选择工作区。' };
    }
    const checks = input.page.nodes.filter(node => ['Workspace B settings', 'Save'].includes(node.label))
      .map(({ id, label }) => ({ id, field: 'label', equals: label }));
    return { kind: 'keep', proofs: [{ index: 0, checks }] };
  });
  try {
    const context = panel.context();
    await context.route(start, route => route.fulfill({ contentType: 'text/html', body:
      '<main><h1>Current workspace</h1><a href="' + chooser + '">Switch workspace</a></main>' }));
    await context.route(chooser, route => route.fulfill({ contentType: 'text/html', body:
      '<main><h1>Choose workspace</h1><ul><li><a href="' + settings
      + '"><span>Workspace B workspace-b@example.test</span></a></li></ul></main>' }));
    await context.route(settings, route => route.fulfill({ contentType: 'text/html',
      body: '<main><h1>Workspace B settings</h1><button>Save</button></main>' }));
    const site = await context.newPage();
    await site.goto(start);
    await site.bringToFront();
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    const switcher = site.getByRole('link', { name: 'Switch workspace' });
    await expect(switcher).toHaveClass(/driver-active-element/);
    await switcher.click();
    await expect(site).toHaveURL(chooser);
    await expect(panel.getByRole('status')).toHaveText('暂时无法标出选择列表。');
    await expect(site.locator('.driver-active-element')).toHaveCount(0);
    await site.locator('a span').click();
    await expect(site).toHaveURL(settings);
    await expect(panel.getByRole('status')).toHaveText('暂时没有取得模型指引，可以重试。');
    serviceAvailable = true;
    await panel.getByRole('button', { name: '继续引导' }).click();
    await expect(panel.getByRole('status')).toHaveText('已完成。已打开所选工作区的设置。');
    expect(clicks).toEqual(Array.from({ length: 3 }, () =>
      ({ site: 'identity.example', role: 'link', label: 'Workspace B [邮箱]' })));
  } finally {
    await closeMock();
  }
});

for (const scenario of ['重复指引', '只返回部分证明', '当前对象不符'] as const) {
  test(`打开所选工作区后核对正文里的对象（${scenario}）`, async ({ extension: { panel } }) => {
    const matchesChoice = scenario !== '当前对象不符';
    const chooser = 'https://identity.example/chooser';
    const settings = 'https://workspace.example/settings';
    const token = 'webguide-test-token-000000';
    const goal = '打开工作区设置，停在我选的工作区';
    const requests: GuideRequest[] = [];
    const currentWorkspace = matchesChoice ? 'Workspace B' : 'Workspace A';
    const closeMock = await mockModel(panel, token, async input => {
      const { nodes } = input.page;
      const list = nodes.find(node => node.role === 'main');
      if (input.page.site === 'identity.example') return { kind: 'highlight', targetId: list?.id,
        instruction: '请选择工作区。', requirements: [
          { start: null, result: '已打开工作区设置', source: 'arrival' },
          { start: '停在我选的工作区', result: '已切到所选工作区', source: 'page' },
        ] };
      requests.push(input);
      const title = nodes.find(node => node.role === 'heading' && node.label === 'Workspace settings')!;
      const save = nodes.find(node => node.label === 'Save preferences')!;
      const switcher = nodes.find(node => node.label === 'Switch workspace')!;
      const checkLabel = ({ id, label }: typeof title) => ({ id, field: 'label', equals: label });
      const highlight = { kind: 'highlight', targetId: switcher.id, instruction: '请切换工作区。' };
      if (!input.feedback?.includes('待核对下标 1')) return {
        ...(scenario === '只返回部分证明' ? { kind: 'keep' } : highlight),
        proofs: [{ index: 0, checks: [checkLabel(title), checkLabel(save)] }],
      };
      // 错配时把另一面板里的同名示例提交为反例，页面必须拒绝这份证明。
      const current = nodes.find(node => node.role === 'text' && node.label.startsWith(
        matchesChoice ? 'Current workspace: Workspace B' : 'Example workspace: Workspace B'))!;
      return { ...(matchesChoice ? { kind: 'keep' } : highlight),
        proofs: [{ index: 1, checks: [checkLabel(title), checkLabel(current)] }] };
    });
    try {
      const context = panel.context();
      await context.route(chooser, route => route.fulfill({ contentType: 'text/html', body:
        `<main><h1>Choose a workspace</h1><a href="${settings}">Workspace B</a></main>` }));
      await context.route(settings, route => route.fulfill({ contentType: 'text/html', body: `
        <main><h1>Workspace settings</h1>
          <p>Current workspace: <strong>${currentWorkspace}</strong>. <a href="${chooser}">Switch workspace</a></p>
          <button>Save preferences</button>
        </main><aside aria-label="Help"><h2>Help</h2><p>Example workspace: <strong>Workspace B</strong>.</p></aside>` }));
      const site = await context.newPage();
      await site.goto(chooser);
      await site.bringToFront();
      await panel.getByLabel('我想做什么').fill(goal);
      await panel.getByLabel('模型 API 密钥').fill(token);
      await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
      await expect(panel.getByRole('status')).toHaveText('请选择工作区。');
      await site.getByRole('link', { name: 'Workspace B' }).click();
      await expect(site).toHaveURL(settings);
      if (matchesChoice) {
        await expect(panel.getByRole('status')).toHaveText('已完成。已打开工作区设置，已切到所选工作区。');
        await expect(site.locator('.driver-active-element')).toHaveCount(0);
      } else {
        await expect(panel.getByRole('status')).toHaveText('请切换工作区。');
        await expect(site.getByRole('link', { name: 'Switch workspace' })).toHaveClass(/driver-active-element/);
      }
      expect(requests).toHaveLength(2);
      expect(requests[0].page.nodes).toContainEqual(expect.objectContaining({
        role: 'text', label: expect.stringMatching(new RegExp(`^Current workspace: ${currentWorkspace}\\s*\\. Switch workspace$`)),
      }));
      expect(requests[1]).toMatchObject({ recentClick: { role: 'link', label: 'Workspace B' },
        feedback: expect.stringContaining('当前已通过下标 0，待核对下标 1') });
    } finally {
      await closeMock();
    }
  });
}

test('从 Google 首页跨域直达表单，自动接续并核对当前账号', async ({ extension: { panel } }) => {
  const home = 'https://www.google.com/';
  const form = 'https://policies.google.com/country-association-form';
  const token = 'webguide-test-token-000000';
  const goal = '打开Google 账号归属地更改申请表';
  const closeMock = await mockModel(panel, token, async input => {
    if (input.page.site === 'www.google.com') {
      return { kind: 'openPage', destinationId: 'google.country-association',
        requirements: [{ quote: goal, result: '打开归属地更改申请表', source: 'arrival' }] };
    }
    return { kind: 'keep', proofs: [{ index: 0, checks: input.page.nodes
      .filter(node => ['Country association', 'Submit request'].includes(node.label))
      .map(({ id, label }) => ({ id, field: 'label', equals: label })) }] };
  }, undefined, true);
  try {
    const context = panel.context();
    await context.route(home, route => route.fulfill({ contentType: 'text/html', body:
      '<main><h1>Google</h1><button>Google Account</button><input aria-label="Search"></main>' }));
    await context.route(form, route => route.fulfill({ contentType: 'text/html', body:
      '<main><h1>Country association</h1><p role="status">Current account: Default</p><button>Submit request</button></main>' }));
    const site = await context.newPage();
    await site.goto(home);
    await site.bringToFront();
    await panel.getByText('模型设置', { exact: true }).click();
    await panel.getByLabel('允许引导直接打开网页').check();
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    await expect(site).toHaveURL(form, { timeout: 4500 });
    await expect(site.getByRole('status')).toHaveText('Current account: Default');
    await expect(panel.getByText('申请表当前使用的是你想用的 Google 账号。')).toBeVisible();
  } finally {
    await closeMock();
  }
});

test('选账号时自动续接新标签，用户自行打开的无关标签保持暂停', async ({ extension: { panel, activate } }) => {
  const origin = 'https://policies.google.com';
  const form = origin + '/country-association-form';
  const token = 'webguide-test-token-000000';
  const goal = '用我选的 Google 账号打开归属地申请表';
  const calls: GuideRequest[] = [];
  let prematurelyClaimedArrival = false;
  let askedToReopen = false;
  const closeMock = await mockModel(panel, token, async input => {
    calls.push(input);
    const find = (label: string) => input.page.nodes.find(node => node.label === label);
    if (find('Terms')) return { kind: 'openPage', destinationId: 'google.country-association',
      requirements: [{ quote: goal, result: '用所选账号打开申请表', source: 'arrival' }] };
    if (find('Unrelated tab')) return { kind: 'blocked', instruction: '这个标签与任务无关。' };
    const chosen = find('Current account: Beta');
    if (chosen) return { kind: 'keep', proofs: [{ index: 0, checks: [
      ...[find('Country association')!, find('Submit request')!, chosen].map(({ id, label }) =>
        ({ id, field: 'label', equals: label })),
    ] }] };
    const list = find('Choose account');
    if (list) return { kind: 'highlight', targetId: list.id, instruction: '在这里选择你要使用的账号。' };
    if (!askedToReopen) {
      askedToReopen = true;
      return { kind: 'openPage', destinationId: 'google.country-association' };
    }
    if (!prematurelyClaimedArrival) {
      prematurelyClaimedArrival = true;
      // 标题和按钮证明表单已打开，却不能证明默认账号就是用户要用的账号。
      return { kind: 'keep', proofs: [{ index: 0, checks: [find('Country association')!, find('Submit request')!]
        .map(({ id, label }) => ({ id, field: 'label', equals: label })) }] };
    }
    return { kind: 'highlight', targetId: find('Google Account')!.id, instruction: '点击头像打开账号列表。' };
  }, undefined, true);
  try {
    const context = panel.context();
    await context.route(origin + '/**', route => {
      const address = new URL(route.request().url());
      if (address.pathname === '/unrelated') {
        return route.fulfill({ contentType: 'text/html', body: '<main><h1>Unrelated tab</h1></main>' });
      }
      const body = address.pathname === '/terms' ? '<h1>Terms</h1>'
        : '<h1>Country association</h1><p role="status">Current account: '
          + (address.searchParams.has('authuser') ? 'Beta' : 'Default') + '</p>'
          + '<button aria-label="Google Account" onclick="document.getElementById(\'accounts\').hidden=false">Avatar</button>'
          + '<section aria-label="Choose account" id="accounts" hidden><h2>Options</h2>'
          + '<ul><li><a href="?authuser=1" target="_blank" rel="noopener">Beta</a></li><li><a href="?authuser=2">Gamma</a></li></ul></section>'
          + '<button id="submit" onclick="document.body.dataset.submitted=\'yes\'">Submit request</button>';
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main aria-label="Page content">' + body + '</main>' });
    });
    const site = await context.newPage();
    await site.goto(origin + '/terms');
    await site.bringToFront();
    await activate(site);
    await panel.getByText('模型设置', { exact: true }).click();
    await panel.getByLabel('允许引导直接打开网页').check();
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    await expect(site).toHaveURL(form);
    await expect(site.getByRole('status')).toHaveText('Current account: Default');
    const avatar = site.getByRole('button', { name: 'Google Account' });
    await expect(panel.getByRole('status')).toHaveText('请确认下面这项结果。');
    expect(calls.some(call => call.feedback?.includes('不要再次请求同一入口'))).toBe(true);
    await avatar.click();
    await expect(site.getByRole('region', { name: 'Choose account' })).toHaveClass(/driver-active-element/);
    expect(calls.filter(call => call.page.nodes.some(node => node.label === 'Terms'))).toHaveLength(1);

    // 全站权限覆盖这个同域标签，浏览器没有把它关联到当前引导的页面。
    const unrelated = await context.newPage();
    await unrelated.goto(origin + '/unrelated');
    await unrelated.bringToFront();
    await expect(panel.getByRole('button', { name: '回到原页继续' })).toBeVisible();
    await site.bringToFront();
    await expect(site.getByRole('region', { name: 'Choose account' })).toHaveClass(/driver-active-element/);
    expect(calls.some(call => call.page.nodes.some(node => node.label === 'Unrelated tab'))).toBe(false);

    const [selectedTab] = await Promise.all([context.waitForEvent('page'), site.getByRole('link', { name: 'Beta' }).click()]);
    await expect(selectedTab).toHaveURL(form + '?authuser=1');
    await expect(panel.getByText('申请表当前使用的是你想用的 Google 账号。')).toBeVisible();
    const afterChoice = calls.find(call => call.page.nodes.some(node => node.label === 'Current account: Beta'));
    expect(afterChoice?.recentAction).toBe('在这里选择你要使用的账号。');
    expect(afterChoice?.feedback).toContain('由侧栏确认');
    await panel.getByRole('button', { name: '确认这项已完成' }).click();
    await expect(panel.getByRole('status')).toHaveText('已完成。用所选账号打开申请表（由你确认）。');
    await expect(selectedTab.locator('body')).not.toHaveAttribute('data-submitted');
  } finally {
    await closeMock();
  }
});

for (const source of ['用户给出的地址', '当前网页的链接']) {
  test(`直接打开${source}后读取目的页并核对到达`, async ({ extension: { panel } }) => {
    const initial = 'https://workspace.example/start';
    const destination = 'https://handbook.example/guide?view=full';
    const token = 'webguide-test-token-000000';
    const byLink = source === '当前网页的链接';
    const goal = '打开入门手册' + (byLink ? '' : ' ' + destination);
    const closeMock = await mockModel(panel, token, async input => {
      if (input.page.site === 'workspace.example') {
        const link = input.page.nodes.find(node => node.role === 'link' && node.label === '入门手册');
        if (byLink) expect(JSON.stringify(input.page)).not.toContain(destination);
        const reference = byLink ? { targetId: link?.id } : { destinationId: 'user-url-1' };
        return { kind: 'openPage', ...reference, requirements: [{ quote: goal, result: '打开入门手册', source: 'arrival' }] };
      }
      return { kind: 'keep', proofs: [{ index: 0, checks: input.page.nodes
        .filter(node => ['入门手册', '第一章'].includes(node.label)).map(({ id, label }) =>
          ({ id, field: 'label', equals: label })) }] };
    });
    try {
      const context = panel.context();
      await context.route(initial, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body:
        '<main><h1>工作台</h1>' + (byLink ? `<a href="${destination}">入门手册</a>` : '') + '</main>' }));
      await context.route(destination, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body:
        '<main><h1>入门手册</h1><button>第一章</button></main>' }));
      const site = await context.newPage();
      await site.goto(initial);
      await site.bringToFront();
      await panel.getByText('模型设置', { exact: true }).click();
      await panel.getByLabel('允许引导直接打开网页').check();
      await panel.getByLabel('我想做什么').fill(goal);
      await panel.getByLabel('模型 API 密钥').fill(token);
      await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

      await expect(site).toHaveURL(destination);
      await expect(panel.getByRole('status')).toHaveText('已完成。打开入门手册。');
    } finally {
      await closeMock();
    }
  });
}

for (const canceled of [false, true]) {
  test(`最后一次判断直接开页，${canceled ? '取消后重新读原页' : '到达后核对目的页'}`, async ({ extension: { panel } }) => {
    const initial = 'https://workspace.example/library';
    const destination = 'https://handbook.example/guide';
    const token = 'webguide-test-token-000000';
    const goal = '带我打开入门手册';
    const site = await panel.context().newPage();
    const calls: { title: string; finishOnly: boolean; waiting: boolean }[] = [];
    let waiting = false;
    const closeMock = await mockModel(panel, token, async input => {
      calls.push({ title: input.page.title, finishOnly: input.finishOnly, waiting });
      const entry = input.page.nodes.find(node => node.role === 'link' && node.label === '入门手册');
      if (calls.length === 1) return { kind: 'observe', queries: [{ type: 'search', query: '入门手册' }] };
      if (calls.length === 2) return { kind: 'observe', queries: [{ type: 'inspect', id: entry?.id }] };
      if (calls.length === 3) {
        // 旧文档在等待响应时仍会有更新，例如后台刷新了工具栏。
        await site.evaluate(() => setTimeout(() => { document.getElementById('tools')!.textContent = '工具已更新'; }, 400));
        return { kind: 'openPage', targetId: entry?.id,
          requirements: [{ start: null, result: '入门手册已打开', source: 'arrival' }] };
      }
      if (input.page.title === '资料库') return { kind: 'message', instruction: '仍在资料库，请重新打开手册。' };
      const checks = input.page.nodes.filter(node => ['入门手册', '第一章'].includes(node.label))
        .map(({ id, label }) => ({ id, field: 'label', equals: label }));
      return { kind: 'keep', proofs: [{ index: 0, checks }] };
    });
    try {
      const context = site.context();
      await context.route(initial, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body:
        `<main><h1>资料库</h1><a href="${destination}">入门手册</a><button id="tools">工具</button></main>` }));
      await context.route(destination, async route => {
        waiting = true;
        await new Promise(resolve => setTimeout(resolve, 1000));
        waiting = false;
        await route.fulfill(canceled ? { status: 204 } : { contentType: 'text/html; charset=utf-8', body:
          '<main><h1>入门手册</h1><button>第一章</button></main>' });
      });
      await site.goto(initial);
      await site.bringToFront();
      await panel.getByLabel('我想做什么').fill(goal);
      await panel.getByLabel('模型 API 密钥').fill(token);
      await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

      await expect(site).toHaveURL(canceled ? initial : destination);
      await expect(panel.getByRole('status')).toHaveText(canceled ? '仍在资料库，请重新打开手册。' : '已完成。入门手册已打开。');
      expect(calls).toEqual([
        { title: '资料库', finishOnly: false, waiting: false },
        { title: '资料库', finishOnly: false, waiting: false },
        { title: '资料库', finishOnly: true, waiting: false },
        { title: canceled ? '资料库' : '入门手册', finishOnly: false, waiting: false },
      ]);
    } finally {
      await closeMock();
    }
  });
}

test('模型判断期间页面换了链接地址时，先重读并保留原页', async ({ extension: { panel } }) => {
  const context = panel.context();
  const initial = 'https://workspace.example/start';
  const site = await context.newPage();
  const token = 'webguide-test-token-000000';
  const goal = '打开入门手册';
  const closeMock = await mockModel(panel, token, async input => {
    if (input.feedback) return { kind: 'blocked', instruction: '入口有变化，请核对后继续。' };
    const link = input.page.nodes.find(node => node.label === '入门手册')!;
    // 保持文本、控件 ID 和页面不变，只换掉模型引用的链接地址。
    await site.getByRole('link', { name: '入门手册' }).evaluate(el => el.setAttribute('href', '/other'));
    return { kind: 'openPage', targetId: link.id, requirements: [{ quote: goal, result: '打开入门手册', source: 'arrival' }] };
  });
  try {
    await context.route('https://workspace.example/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body:
      '<main><h1>工作台</h1><a href="/handbook">入门手册</a></main>' }));
    await site.goto(initial);
    await site.bringToFront();
    await panel.getByText('模型设置', { exact: true }).click();
    await panel.getByLabel('允许引导直接打开网页').check();
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(panel.getByRole('status')).toHaveText('入口有变化，请核对后继续。');
    await expect(site).toHaveURL(initial);
  } finally {
    await closeMock();
  }
});

test('在网页搜索框打字时保留高亮，按回车实际提交后才推进', async ({ extension: { panel } }) => {
  const url = 'https://workspace.example/catalog-search';
  const key = 'webguide-test-token-000000';
  const goal = '带我打开搜索结果页';
  const calls: GuideRequest[] = [];
  const closeMock = await mockModel(panel, key, async input => {
    calls.push(input);
    const heading = input.page.nodes.find(node => node.label === '搜索结果');
    const result = input.page.nodes.find(node => node.label === '共 1 条匹配记录');
    if (!heading || !result) {
      const searchBox = input.page.nodes.find(node => node.role === 'searchbox')!;
      return { kind: 'highlight', targetId: searchBox.id, instruction: '输入关键词，然后按回车提交。',
        requirements: [{ quote: goal, result: '已进入搜索结果页', source: 'arrival' }] };
    }
    return { kind: 'keep', proofs: [{ index: 0, checks: [heading, result]
      .map(node => ({ id: node.id, field: 'label', equals: node.label })) }] };
  });
  try {
    const context = panel.context();
    await context.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
      <main><h1>词条索引</h1><form><label>搜词条 <input type="search" required></label></form></main>
      <script>
        document.querySelector('form').addEventListener('submit', event => {
          event.preventDefault();
          document.querySelector('main').innerHTML = '<h1>搜索结果</h1><p>共 1 条匹配记录</p>';
        });
      </script>` }));
    const site = await context.newPage();
    await site.goto(url);
    await site.bringToFront();

    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(key);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    const field = site.getByRole('searchbox');
    await expect(field).toHaveClass(/driver-active-element/);

    // 模拟慢一些的连续输入，跨过页面操作的合并窗口。
    await field.click();
    await field.press('Enter');
    await field.pressSequentially('Atlas', { delay: 250 });
    expect(calls).toHaveLength(1);
    await expect(field).toHaveClass(/driver-active-element/);
    await field.press('Enter');

    await expect(panel.getByRole('status')).toHaveText('已完成。已进入搜索结果页。');
    expect(calls).toHaveLength(2);
  } finally {
    await closeMock();
  }
});

test('屏外条目的终点可从同名容器定位实际链接，直接滚动并高亮', async ({ extension: { panel } }) => {
  const url = 'https://workspace.example/recommended-entries';
  const key = 'webguide-test-token-000000';
  const goal = '推荐词条里有没有松林步道？';
  const calls: GuideRequest[] = [];
  const closeMock = await mockModel(panel, key, async input => {
    calls.push(input);
    if (!input.reads.length) return { kind: 'observe', queries: [{ type: 'search', query: '松林步道' }] };
    const entry = input.reads[0]!.nodes.find(node => node.role === 'article' && node.label === '松林步道')!;
    return { kind: 'point', targetId: entry.id,
      requirements: [{ start: null, result: '推荐词条里有松林步道', source: 'point' }] };
  });
  try {
    const context = panel.context();
    await context.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
      <main>
        <nav aria-label="页内目录">
          <a id="overview" href="#overview" aria-current="location">概览</a>
          <a id="details" href="#entries">词条详情</a>
        </nav>
        <section aria-label="推荐词条" id="entries" style="height: 180px; overflow: auto">
          <h2>推荐词条</h2>
          <div role="tree"><div role="treeitem" aria-selected="true">户外分类</div></div>
          <div style="height: 400px"></div>
          <article aria-label="松林步道"><h3><a href="/atlas">松林步道</a></h3><p>一处徒步线路。</p></article>
        </section>
      </main>
      <script>
        document.querySelector('#entries').addEventListener('scroll', event => {
          if (!event.target.scrollTop) return;
          document.querySelector('#overview').removeAttribute('aria-current');
          document.querySelector('#details').setAttribute('aria-current', 'location');
        });
      </script>` }));
    const site = await context.newPage();
    await site.goto(url);
    await site.bringToFront();
    const target = site.getByRole('link', { name: '松林步道' });
    await expect(target).not.toBeInViewport();

    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(key);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    await expect(target).toBeInViewport();
    await expect(target).toHaveClass(/driver-active-element/);
    await expect(panel.getByRole('status')).toHaveText('已完成。推荐词条里有松林步道。');
    expect(await site.locator('#entries').evaluate(section => section.scrollTop)).toBeGreaterThan(0);
    // 目录跟着滚动换了当前小节，真正选中的对象只是离开视口。
    await expect(site.locator('#details')).toHaveAttribute('aria-current', 'location');
    const selected = site.getByRole('treeitem', { name: '户外分类' });
    await expect(selected).not.toBeInViewport();
    await expect(selected).toHaveAttribute('aria-selected', 'true');
    expect(calls).toHaveLength(2);
    expect(calls[1]?.reads[0]?.nodes[0]).toMatchObject({ role: 'link', label: '松林步道', viewport: false });
  } finally {
    await closeMock();
  }
});

test('模型服务缺少联网能力时，搜索决定不会发出外部请求', async ({ extension: { panel } }) => {
  const home = 'https://workspace.example/start';
  const query = 'Google country association change form';
  const goal = '联网查找并打开 Google 账号归属地更改申请表';
  const token = 'webguide-test-token-000000';
  let searches = 0;
  let decisions = 0;
  const closeMock = await mockModel(panel, token, async () => ++decisions === 1 ? { kind: 'searchWeb', query }
    : { kind: 'blocked', instruction: '当前模型接口未提供联网搜索。' }, undefined, false,
  'https://agi.tongji.edu.cn/v1/chat/completions');
  try {
    const context = panel.context();
    await context.route(home, route => route.fulfill({ contentType: 'text/html', body:
      '<main><h1>Workspace</h1></main>' }));
    await context.route(url => url.searchParams.get('q') === query, async route => {
      searches++;
      await route.fulfill({ contentType: 'text/html', body: '<main>No results</main>' });
    });
    const site = await context.newPage();
    await site.goto(home);
    await site.bringToFront();
    await panel.getByText('模型设置', { exact: true }).click();
    await expect(panel.getByLabel('联网搜索')).not.toBeChecked();
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((element: HTMLFormElement) => element.requestSubmit());

    await expect(panel.getByRole('status')).toHaveText('当前模型接口未提供联网搜索。');
    await expect(site).toHaveURL(home);
    expect(searches).toBe(0);
    expect(context.pages()).toEqual([panel, site]);
  } finally {
    await closeMock();
  }
});

for (const scenario of ['详情页头的当前标签', '按选中状态引用详情标签', '外层导航的当前标签', '指向其他地址的标签'] as const) {
  test(`到达证据核对${scenario}`, async ({ extension: { panel, activate } }) => {
    const url = 'https://workspace.example/work/39';
    const goal = '打开第 39 条变更的详情';
    const token = 'webguide-test-token-000000';
    const title = '更新帮助说明 - #39';
    const correct = scenario === '详情页头的当前标签' || scenario === '按选中状态引用详情标签';
    const calls: GuideRequest[] = [];
    const closeMock = await mockModel(panel, token, async input => {
      calls.push(input);
      if (input.feedback) return { kind: 'blocked', instruction: '当前证据还不能确认已进入详情。' };
      const heading = input.page.nodes.find(node => node.role === 'heading' && node.label === title)!;
      const tab = input.page.nodes.find(node => node.role === 'link' && node.label === '概览')!;
      expect(tab.selected).toBe(true);
      const tabCheck = scenario === '详情页头的当前标签' || scenario === '外层导航的当前标签'
        ? { id: tab.id, field: 'label', equals: tab.label } : { id: tab.id, field: 'selected', equals: true };
      return { kind: 'keep', requirements: [{ start: null, result: '已打开第 39 条变更的详情', source: 'arrival' }],
        proofs: [{ index: 0, checks: [{ id: heading.id, field: 'label', equals: heading.label }, tabCheck] }] };
    });
    try {
      const context = panel.context();
      const nav = `<nav aria-label="变更导航"><a aria-current="page" href="${scenario === '指向其他地址的标签' ? '/work/40' : '/work/39'}">概览</a></nav>`;
      const details = `<header><h1>${title}</h1>${scenario === '外层导航的当前标签' ? '' : nav}</header>`;
      const siteNav = scenario === '外层导航的当前标签' ? `<header aria-label="站点导航">${nav}</header>` : '';
      await context.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><main>${siteNav}<article>${details}</article></main>` }));
      const site = await context.newPage();
      await site.goto(url);
      await site.bringToFront();
      await activate(site);
      await panel.getByLabel('我想做什么').fill(goal);
      await panel.getByLabel('模型 API 密钥').fill(token);
      await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

      const status = panel.getByRole('status');
      await expect(status).toHaveText(correct ? '已完成。已打开第 39 条变更的详情。' : '当前证据还不能确认已进入详情。');
      expect(calls).toHaveLength(correct ? 1 : 2);
      if (!correct) expect(calls[1].feedback).toContain('到达证据未通过');
    } finally {
      await closeMock();
    }
  });
}

test('DeepSeek 仅在首条模型请求可联网，来源用于开页并核对到达', async ({ extension: { panel } }) => {
  const initial = 'https://workspace.example/start';
  const destination = 'https://developer.mozilla.org/en-US/docs/Web/CSS/:has';
  const endpoint = 'https://api.deepseek.com/v1/chat/completions';
  const token = 'webguide-test-token-000000';
  const goal = '联网打开 MDN 的 :has() 参考文档';
  let searches = 0;
  let separateSearchRequests = 0;
  const closeMock = await mockModel(panel, token, async (input, _signal, destinations) => {
    if (input.page.site === 'workspace.example') {
      const found = destinations.find(entry => entry.url === destination);
      if (!found) throw new Error('缺少 DeepSeek 返回的来源');
      expect(found.snippet).toBe('The CSS :has() selector reference.');
      return { kind: 'openPage', destinationId: found.id,
        requirements: [{ quote: goal, result: '打开 MDN 参考文档', source: 'arrival' }] };
    }
    const checks = input.page.nodes.filter(node => node.role !== 'main').map(({ id, label }) => ({ id, field: 'label', equals: label }));
    return { kind: 'keep', proofs: [{ index: 0, checks }] };
  }, undefined, false, endpoint);
  try {
    const context = panel.context();
    await context.route(initial, route => route.fulfill({ contentType: 'text/html', body: '<main><h1>Workspace</h1></main>' }));
    await context.route(endpoint, async route => {
      const body = route.request().postDataJSON();
      if (!body.tools) return route.fallback();
      searches++;
      expect(body.tools).toEqual([{ type: 'deepseek_web_search' }]);
      expect(body.thinking).toEqual({ type: 'disabled' });
      expect(body.response_format).toEqual({ type: 'text' });
      expect(await route.request().headerValue('authorization')).toBe('Bearer ' + token);
      await route.fulfill({ json: { choices: [{ message: { content: '已找到官方 MDN 参考文档。',
        server_tool_calls: [{ calls: [{ type: 'deepseek_web_search', status: 'completed',
          sources: [{ title: 'MDN', url: destination, snippet: 'The CSS :has() selector reference.' }] }] }],
      } }] } });
    });
    await context.route('https://api.deepseek.com/v1/tools/search', async route => {
      separateSearchRequests++;
      await route.abort();
    });
    await context.route(destination, route => route.fulfill({ contentType: 'text/html', body:
      '<main style="display:contents"><header><h1>:has() CSS pseudo-class</h1></header>'
      + '<p>Reference for the functional pseudo-class.</p><button>See examples</button></main>' }));
    const site = await context.newPage();
    await site.goto(initial);
    await site.bringToFront();
    await panel.getByText('模型设置', { exact: true }).click();
    await panel.getByLabel('联网搜索').check();
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((element: HTMLFormElement) => element.requestSubmit());
    await expect(site).toHaveURL(destination);
    await expect(panel.getByRole('status')).toHaveText('已完成。打开 MDN 参考文档。');
    expect(searches).toBe(1);
    expect(separateSearchRequests).toBe(0);
    expect(context.pages()).toEqual([panel, site]);
  } finally {
    await closeMock();
  }
});
