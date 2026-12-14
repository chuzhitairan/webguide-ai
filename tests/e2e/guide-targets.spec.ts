import { expect, mockModel, test } from './fixtures.js';
import type { GuideRequest } from '@webguide/shared/guide-protocol';
import { correctVisible, evalTag, reportEval } from './eval-evidence.js';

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

test('被拒绝的控件编号触发本地补看，选中图层后核对自己的导出入口', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/recover-frame-export';
  const token = 'webguide-test-token-000000';
  const goal = '找到「练习卡片」图层自己的 Export 加号';
  const calls: GuideRequest[] = [];
  const closeMock = await mockModel(panel, token, async input => {
    calls.push(input);
    if (calls.length === 1) return { kind: 'highlight', targetId: 9999, instruction: '选中图层。' };
    const nodes = [...input.page.nodes, ...input.reads.flatMap(read => read.nodes)];
    const properties = nodes.find(node => node.label === '练习卡片属性');
    const target = nodes.find(node => node.label === 'Export settings' && node.region === properties?.id);
    if (target && properties) return { kind: 'point', targetId: target.id, scopeId: properties.id,
      requirements: [{ quote: goal, result: '找到练习卡片图层的 Export 加号', source: 'point' }] };
    if (input.previous?.target?.label === '练习卡片') return { kind: 'keep' };
    const layer = input.reads.flatMap(read => read.nodes).find(node => node.label === '练习卡片');
    if (layer) return { kind: 'highlight', targetId: layer.id, instruction: '先选中「练习卡片」图层。' };
    return { kind: 'blocked', instruction: '当前页面没有读到指定图层。' };
  });
  try {
    await panel.context().route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
      <style>#layers{padding-top:1200px} main{min-height:1800px}</style>
      <main>
        <section aria-label="页面属性"><button id="page-export" aria-label="Export settings">＋</button></section>
        <section id="layers" aria-label="图层列表">
          <button role="treeitem" id="frame" aria-selected="false"
            onclick="this.setAttribute('aria-selected', 'true'); document.querySelector('#properties').hidden = false">练习卡片</button>
        </section>
        <section id="properties" aria-label="练习卡片属性" hidden>
          <button id="frame-export" aria-label="Export settings">＋</button>
        </section>
      </main>` }));
    const site = await panel.context().newPage();
    await site.goto(url);
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

    const frame = site.getByRole('treeitem', { name: '练习卡片' });
    await expect(frame).toHaveClass(/driver-active-element/);
    expect(calls[0].page.nodes.some(node => node.label === '练习卡片')).toBe(false);
    expect(calls[1].feedback).toContain('targetId 引用了当前证据中没有的编号 9999');
    expect(calls[1].reads).toContainEqual(expect.objectContaining({
      query: { type: 'search', query: '练习卡片' }, status: 'ok',
      nodes: expect.arrayContaining([expect.objectContaining({ label: '练习卡片' })]),
    }));
    await expect(site.locator('#page-export')).not.toHaveClass(/driver-active-element/);

    await frame.click();
    await expect(site.locator('#frame-export')).toHaveClass(/driver-active-element/);
    await expect(site.locator('#page-export')).not.toHaveClass(/driver-active-element/);
    await expect(panel.getByRole('status')).toHaveText('已完成。找到练习卡片图层的 Export 加号。');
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

test('高亮控件重绘期间不询问模型，稍等后根据新控件指路', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/redrawing';
  const key = 'webguide-test-key-for-redraw';
  const calls: string[][] = [];
  const closeMock = await mockModel(panel, key, async input => {
    calls.push(input.page.nodes.map(node => node.label));
    const target = input.page.nodes.find(node => node.label === 'Layer options' || node.label === 'Export options');
    return target ? { kind: 'highlight', targetId: target.id, instruction: target.label, needsNewEvidence: true }
      : { kind: 'blocked', instruction: '属性栏未就绪。' };
  });
  try {
    const context = panel.context();
    await context.route(url, route => route.fulfill({ contentType: 'text/html',
      body: '<main id="inspector"><button>Layer options</button></main>' }));
    const site = await context.newPage();
    await site.goto(url);
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill('导出选中的图层');
    await panel.getByLabel('模型 API 密钥').fill(key);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(site.getByRole('button', { name: 'Layer options' })).toHaveClass(/driver-active-element/);
    await site.evaluate(() => {
      const inspector = document.querySelector('#inspector')!;
      const removed = new MutationObserver(() => {
        if (document.querySelector('.webguide-popover')) return;
        removed.disconnect();
        // 模拟旧控件撤下后，右栏仍需一小段时间才能填充。
        setTimeout(() => { inspector.innerHTML = '<button>Export options</button>'; }, 100);
      });
      removed.observe(document.body, { childList: true, subtree: true });
      inspector.textContent = 'Loading…';
    });
    await expect(site.getByRole('button', { name: 'Export options' })).toHaveClass(/driver-active-element/);
    expect(calls).toEqual([expect.arrayContaining(['Layer options']), expect.arrayContaining(['Export options'])]);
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
  test(`屏外或被裁剪的控件只滚动所属面板，使用原判断高亮（${kind}）`, kind === 'point' ? evalTag : {},
    async ({ extension: { panel, activate } }, info) => {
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
      const start = performance.now();
      await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());

      await expect(target).toBeInViewport();
      await expect(target).toHaveClass(/driver-active-element/);
      const highlightMs = Math.round(performance.now() - start);
      await expect(panel.getByRole('status')).toHaveText(kind === 'point'
        ? '已完成。找到 Frame 1 的导出设置。' : '点击 Frame 1 的导出设置。');
      await expect(site.locator('#wrong')).not.toHaveClass(/driver-active-element/);
      await expect(target).not.toHaveAttribute('data-overlay-at-click');
      expect(await site.locator('#frame-properties').evaluate(panel => panel.scrollTop)).toBeGreaterThan(0);
      expect(await site.locator('#page-tools').evaluate(panel => panel.scrollTop)).toBe(0);
      expect(await site.evaluate(() => window.scrollY)).toBe(0);
      if (kind === 'point') {
        await reportEval(info, { caseId: 'offscreen-target', strategy: 'off', panel, highlightMs, calls: calls.length,
          truth: await correctVisible(target) && !await correctVisible(site.locator('#wrong')) });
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
