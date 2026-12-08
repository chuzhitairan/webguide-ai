import { expect, mockModel, test } from './fixtures.js';
import type { GuideRequest } from '../../apps/api/src/guide-protocol.js';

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
