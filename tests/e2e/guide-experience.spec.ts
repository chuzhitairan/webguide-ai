import { expect, mockModel, test } from './fixtures.js';
import type { GuideRequest } from '../../apps/api/src/guide-protocol.js';
import type { ExperienceHint } from '../../apps/api/src/experience-catalog.js';
import type { ExperienceMap } from '../../apps/extension/src/guide/experience-map.js';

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
    await panel.getByRole('checkbox', { name: '使用导航经验' }).uncheck();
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
    await panel.getByRole('checkbox', { name: '使用导航经验' }).check();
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
