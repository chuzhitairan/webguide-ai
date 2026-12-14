import { expect, mockModel, test } from './fixtures.js';
import { ModelRequestError } from '@webguide/model-client/guide';
import type { GuideRequest } from '@webguide/shared/guide-protocol';
import { evalTag, reportEval } from './eval-evidence.js';

for (const variant of ['definition', 'wrong-object', 'missing-description', 'duplicate-id', 'extra-condition'] as const) {
  test(`本地收尾核对文档锚点和原目标（${variant}）`, async ({ extension: { panel, activate } }) => {
    const url = 'https://docs.example/manual';
    const id = 'guide.walk';
    const key = 'definition-fixture-model-key';
    const goal = `打开 ${id}() 小节${variant === 'extra-condition' ? '并开启通知' : ''}`;
    const title = variant === 'wrong-object' ? 'guide.walk_extra' : id;
    const description = variant === 'missing-description' ? '' : '<dd><p>Walk over every item in the document tree.</p></dd>';
    const duplicate = variant === 'duplicate-id' ? `<span id="${id}">Same anchor</span>` : '';
    const context = panel.context();
    await context.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><main><h1>Manual</h1><dl><dt id="${id}">${title}(node)</dt>${description}</dl>${duplicate}</main>` }));
    let calls = 0;
    const stop = await mockModel(panel, key, async () => {
      calls++;
      return { kind: 'blocked', instruction: '仍需核对页面。' };
    });
    try {
      const page = await context.newPage();
      await page.goto(url + '#' + id);
      await page.bringToFront();
      await activate(page);
      await panel.getByLabel('我想做什么').fill(goal);
      await panel.getByLabel('模型 API 密钥').fill(key);
      await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
      await expect(panel.getByRole('status')).toHaveText(variant === 'definition'
        ? `已完成。已打开 ${id} 小节。` : '仍需核对页面。');
      expect(calls).toBe(variant === 'definition' ? 0 : 1);
    } finally { await stop(); }
  });
}

for (const sameDocument of [false, true]) {
  test(`跟随网页链接到达定义后省去最终模型调用（${sameDocument ? '文档内' : '跨文档'}）`,
    async ({ extension: { panel, activate } }) => {
      const origin = 'https://manual.example';
      const id = 'guide.walk';
      const goal = `请打开 ${id}() 小节。`;
      const key = 'definition-route-model-key';
      const context = panel.context();
      const link = `<a href="${sameDocument ? '' : '/reference'}#${id}">行走定义</a>`;
      const definition = `<dl><dt id="${id}">${id}(root)</dt><dd><p>Walk the tree from the specified root.</p></dd></dl>`;
      await context.route(origin + '/**', route => {
        const path = new URL(route.request().url()).pathname;
        const content = path === '/reference' ? definition : link + (sameDocument ? definition : '');
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><main><h1>Manual</h1>${content}</main>` });
      });
      let calls = 0;
      const stop = await mockModel(panel, key, async input => {
        calls++;
        const target = input.page.nodes.find(node => node.label === '行走定义');
        return target ? { kind: 'highlight', targetId: target.id, instruction: '打开定义。',
          requirements: [{ quote: goal, source: 'arrival', result: '已打开定义' }] }
          : { kind: 'blocked', instruction: '仍需核对页面。' };
      });
      try {
        const page = await context.newPage();
        await page.goto(origin);
        await page.bringToFront();
        await activate(page);
        await panel.getByLabel('我想做什么').fill(goal);
        await panel.getByLabel('模型 API 密钥').fill(key);
        await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
        const entry = page.getByRole('link', { name: '行走定义' });
        await expect(entry).toHaveClass(/driver-active-element/);
        await entry.click();
        await expect(panel.getByRole('status')).toHaveText(`已完成。已打开 ${id} 小节。`);
        expect(calls).toBe(1);
      } finally { await stop(); }
    });
}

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

for (const hasArticle of [true, false]) {
  test(`到达证明缺正文时补看标题所属内容区（${hasArticle ? '含正文' : '只有旁栏'}）`, async ({ extension: { panel, activate } }) => {
    const url = 'https://workspace.example/handbook';
    const title = '部署手册';
    const goal = '打开部署手册，切换到精简模式。';
    const description = '本手册说明如何准备项目环境和发布应用。';
    const token = 'webguide-test-token-000000';
    let sawContent = false;
    const closeMock = await mockModel(panel, token, async input => {
      const compact = input.page.nodes.find(node => node.label === '精简模式')!;
      const header = input.page.nodes.find(node => node.role === 'banner' && node.label === title)!;
      const main = input.page.nodes.find(node => node.role === 'main')!;
      const requirements = [
        { start: null, result: '已打开部署手册', source: 'arrival' },
        { start: '切换到精简模式', result: '已切换到精简模式', source: 'page' },
      ];
      if (!compact.checked) return { kind: 'highlight', targetId: compact.id, requirements, instruction: '选择精简模式。' };

      const checkLabel = (node: typeof header) => ({ id: node.id, field: 'label', equals: node.label });
      const reading = input.reads?.find(read => read.query.type === 'inspect' && read.query.property === 'content');
      if (reading) {
        sawContent = true;
        if (!hasArticle) {
          expect(reading.nodes).toEqual([]);
          return { kind: 'blocked', instruction: '当前页面未显示手册正文。' };
        }
        expect(input.feedback).toContain('扩展已补看标题');
        expect(input.verifiedRequirements).toEqual([1]);
        expect(reading.nodes.map(node => node.label)).toEqual([title, description]);
        return { kind: 'keep', proofs: [{ index: 0, checks: reading.nodes.map(checkLabel) }] };
      }
      return { kind: 'keep', proofs: [
        { index: 0, checks: [checkLabel(header), checkLabel(main)] },
        { index: 1, checks: [{ id: compact.id, field: 'checked', equals: true }] },
      ] };
    });
    try {
      const context = panel.context();
      await context.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
        <main><header aria-labelledby="title"><h1 id="title">${title}</h1></header>
        <aside><p>站点帮助和目录。</p></aside>
        <label><input type="checkbox">精简模式</label>
        ${hasArticle ? `<p>${description}</p>` : `<nav><p>${description}</p></nav>`}</main>` }));
      const site = await context.newPage();
      await site.goto(url);
      await site.bringToFront();
      await activate(site);
      await panel.getByLabel('我想做什么').fill(goal);
      await panel.getByLabel('模型 API 密钥').fill(token);
      await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

      const choice = site.getByRole('checkbox', { name: '精简模式' });
      await expect(choice).toHaveClass(/driver-active-element/);
      await choice.click();
      await expect(panel.getByRole('status')).toHaveText(hasArticle
        ? '已完成。已打开部署手册，已切换到精简模式。' : '当前页面未显示手册正文。');
      expect(sawContent).toBe(true);
    } finally {
      await closeMock();
    }
  });
}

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

test('选账号时自动续接新标签，用户自行打开的无关标签保持暂停', evalTag, async ({ extension: { panel, activate } }, info) => {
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
    const start = performance.now();
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    await expect(site).toHaveURL(form);
    await expect(site.getByRole('status')).toHaveText('Current account: Default');
    const avatar = site.getByRole('button', { name: 'Google Account' });
    await expect(panel.getByRole('status')).toHaveText('请确认下面这项结果。');
    expect(calls.some(call => call.feedback?.includes('不要再次请求同一入口'))).toBe(true);
    await avatar.click();
    await expect(site.getByRole('region', { name: 'Choose account' })).toHaveClass(/driver-active-element/);
    const highlightMs = Math.round(performance.now() - start);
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
    await reportEval(info, { caseId: 'opener-tab', strategy: 'off', panel, highlightMs, calls: calls.length,
      truth: selectedTab.url() === form + '?authuser=1'
        && await selectedTab.getByRole('status').textContent() === 'Current account: Beta'
        && await selectedTab.locator('body').getAttribute('data-submitted') === null });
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
