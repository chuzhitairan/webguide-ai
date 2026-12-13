import { expect, mockModel, test } from './fixtures.js';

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

test('DeepSeek 仅在首条模型请求可联网，来源用于开页并核对到达', async ({ extension: { panel } }) => {
  const initial = 'https://workspace.example/start';
  const destination = 'https://developer.mozilla.org/en-US/docs/Web/CSS/:has';
  const endpoint = 'https://api.deepseek.com/v1/chat/completions';
  const token = 'webguide-test-token-000000';
  const goal = '联网打开 MDN 的 :has() 参考文档';
  let searches = 0;
  let separateSearchRequests = 0;
  let formatChecks = 0;
  const closeMock = await mockModel(panel, token, async (input, _signal, destinations) => {
    if (input.page.site === 'workspace.example') {
      const found = destinations.find(entry => entry.url === destination);
      if (!found) throw new Error('缺少 DeepSeek 返回的来源');
      expect(found.snippet).toBe('The CSS :has() selector reference.');
      return { kind: 'openPage', destinationId: found.id,
        requirements: [{ quote: goal, result: '打开 MDN 参考文档', source: 'arrival' }] };
    }
    expect(destinations).toEqual([]);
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
          sources: [{ title: 'MDN', url: destination + '.md', snippet: 'The CSS :has() selector reference.' },
            { title: 'MDN example', url: destination + '.md#examples' }] }] }],
      } }] } });
    });
    await context.route('https://api.deepseek.com/v1/tools/search', async route => {
      separateSearchRequests++;
      await route.abort();
    });
    await context.route(destination, async route => {
      if (route.request().method() === 'HEAD') {
        formatChecks++;
        expect(await route.request().headerValue('authorization')).toBeNull();
        expect(await route.request().headerValue('cookie')).toBeNull();
        return route.fulfill({ contentType: 'text/html' });
      }
      return route.fulfill({ contentType: 'text/html', body:
        '<main style="display:contents"><header><h1>:has() CSS pseudo-class</h1></header>'
        + '<p>Reference for the functional pseudo-class.</p><button>See examples</button></main>' });
    });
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
    expect(formatChecks).toBe(1);
    expect(separateSearchRequests).toBe(0);
    expect(context.pages()).toEqual([panel, site]);
  } finally {
    await closeMock();
  }
});
