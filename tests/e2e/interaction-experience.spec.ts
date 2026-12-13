import type { Page } from '@playwright/test';
import { expect, mockModel, test } from './fixtures.js';

const key = 'webguide-test-interactions-00000';
const url = 'https://reader.example/preferences';

async function startGuide(panel: Page, activate: (site: Page) => Promise<void>, address: string, goal: string) {
  const site = await panel.context().newPage();
  await site.goto(address);
  await site.bringToFront();
  await activate(site);
  await panel.getByLabel('我想做什么').fill(goal);
  await panel.getByLabel('模型 API 密钥').fill(key);
  await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
  return site;
}

function storedInteractions(panel: Page) {
  return panel.evaluate(async () => {
    const key = 'guide-experience-map-v2';
    return (await Reflect.get(globalThis, 'chrome').storage.local.get(key))[key]?.interactions;
  });
}

test('从受控面板的真实变化学习打开、设置和关闭三步', async ({ extension: { panel, activate } }) => {
  const address = 'https://settings.example/panels';
  const goal = '打开 Compact 视图，然后收起 Preferences';
  const requirements = [
    { quote: '打开 Compact 视图，', source: 'page', result: 'Compact 已开启' },
    { quote: '然后收起 Preferences', source: 'disclosure', result: 'Preferences 已收起' },
  ];
  let calls = 0;
  let triedWrongClose = false;
  let rejectedWrongClose = false;
  const closeMock = await mockModel(panel, key, async input => {
    calls++;
    const opener = input.page.nodes.find(node => node.label === 'Preferences' && node.role === 'button')!;
    const option = input.page.nodes.find(node => node.label === 'Compact' && node.role === 'checkbox');
    const closes = input.page.nodes.filter(node => node.label === 'Close' && node.role === 'button');
    const declared = input.requirements?.length ? {} : { requirements };
    expect(opener.panel).toBe('Appearance settings');
    if (option?.checked) {
      const checked = { index: 0, checks: [{ id: option.id, field: 'checked', equals: true }] };
      if (!opener.expanded) return { kind: 'keep', ...declared, proofs: [checked,
        { index: 1, checks: [{ id: opener.id, field: 'expanded', equals: false }] }] };
      if (!triedWrongClose) {
        triedWrongClose = true;
        return { kind: 'highlight', targetId: closes.find(node => !node.panel)!.id,
          instruction: '关闭偏好面板。', ...declared, proofs: [checked] };
      }
      rejectedWrongClose ||= Boolean(input.feedback);
      return { kind: 'highlight', targetId: closes.find(node => node.panel === opener.panel)!.id,
        instruction: '关闭偏好面板。', ...declared, proofs: [checked] };
    }
    return { kind: 'highlight', targetId: option?.id ?? opener.id, instruction: '继续设置 Compact。', ...declared };
  }, undefined, true);
  await panel.context().route(address, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
    <main>
      <button id="other-close">Close</button>
      <button id="opener" aria-controls="prefs">Preferences</button>
      <section id="prefs" aria-label="Appearance settings" hidden>
        <button id="close" aria-controls="prefs">Close</button>
        <label for="compact">Compact</label>
        <input id="compact" type="checkbox" style="position: absolute; opacity: 0; pointer-events: none">
      </section>
    </main>
    <script>
      const prefs = document.querySelector('#prefs');
      document.querySelector('#opener').onclick = () => { prefs.hidden = false; };
      document.querySelector('#close').onclick = () => { prefs.hidden = true; };
    </script>` }));
  async function follow(site: Page, beforeModel?: number) {
    for (const selector of ['#opener', 'label[for="compact"]', '#close']) {
      const target = site.locator(selector);
      await expect(target).toHaveClass(/driver-active-element/);
      if (beforeModel !== undefined) expect(calls).toBe(beforeModel);
      await target.click();
    }
    await expect(site.locator('#prefs')).toBeHidden();
    await expect(site.locator('#compact')).toBeChecked();
    await expect(panel.getByRole('status')).toHaveText(/^已完成/);
  }
  try {
    const first = await startGuide(panel, activate, address, goal);
    await follow(first);
    expect(rejectedWrongClose).toBe(true);
    await expect.poll(() => storedInteractions(panel)).toMatchObject([{ steps: [
      { control: { label: 'Preferences' }, panel: 'Appearance settings', field: 'expanded', before: false, after: true },
      { control: { label: 'Compact' }, field: 'checked', before: false, after: true },
      { control: { label: 'Close' }, panel: 'Appearance settings', field: 'expanded', before: true, after: false },
    ] }]);
    const firstCalls = calls;
    await first.close();
    const repeat = await startGuide(panel, activate, address, goal);
    await follow(repeat, firstCalls);
    expect(calls - firstCalls).toBe(1);
    await repeat.close();
  } finally { await closeMock(); }
});

test('地址片段和 History API 改址保留操作路线，并按第一步的地址复用', async ({ extension: { panel, activate } }) => {
  const address = 'https://settings.example/start';
  const goal = '打开 Compact，并启用 Contrast';
  const requirements = [
    { quote: '打开 Compact，', source: 'page', result: 'Compact 已启用' },
    { quote: '并启用 Contrast', source: 'page', result: 'Contrast 已启用' },
  ];
  let calls = 0;
  const closeMock = await mockModel(panel, key, async input => {
    calls++;
    const choices = ['Compact', 'Contrast'].map(label => input.page.nodes.find(node => node.label === label && node.role === 'checkbox')!);
    const next = choices.find(node => !node.checked);
    const declared = input.requirements?.length ? {} : { requirements };
    const proofs = choices.flatMap((node, index) => node.checked ? [{ index,
      checks: [{ id: node.id, field: 'checked' as const, equals: true }] }] : []);
    return next ? { kind: 'highlight', targetId: next.id, instruction: `启用 ${next.label}。`, ...declared, proofs }
      : { kind: 'keep', ...declared, proofs };
  }, undefined, true);
  await panel.context().route(address, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
    <main>
      <label><input id="compact" type="checkbox"> Compact</label>
      <label><input id="contrast" type="checkbox"> Contrast</label>
    </main>
    <script>
      document.querySelector('#compact').addEventListener('change', () => { location.hash = 'compact'; });
      document.querySelector('#contrast').addEventListener('change', () => { history.replaceState(null, '', '/preview?contrast=on'); });
    </script>` }));

  async function follow(site: Page, firstRequestCount?: number) {
    const originalDocument = await site.evaluate(() => performance.timeOrigin);
    for (const id of ['compact', 'contrast']) {
      const target = site.locator(`label:has(#${id}).driver-active-element, #${id}.driver-active-element`);
      await expect(target).toHaveCount(1);
      if (firstRequestCount !== undefined) expect(calls).toBe(firstRequestCount);
      await target.click();
      await expect(site.locator(`#${id}`)).toBeChecked();
    }
    await expect(site).toHaveURL('https://settings.example/preview?contrast=on');
    expect(await site.evaluate(() => performance.timeOrigin)).toBe(originalDocument);
    await expect(panel.getByRole('status')).toHaveText(/^已完成/);
  }

  try {
    const first = await startGuide(panel, activate, address, goal);
    await follow(first);
    await expect.poll(() => storedInteractions(panel)).toMatchObject([{ steps: [
      { control: { label: 'Compact' }, field: 'checked', before: false, after: true },
      { control: { label: 'Contrast' }, field: 'checked', before: false, after: true },
    ] }]);
    const firstCalls = calls;
    expect(firstCalls).toBeGreaterThanOrEqual(3);
    await first.close();
    const replay = await startGuide(panel, activate, address, goal);
    await follow(replay, firstCalls);
    expect(calls - firstCalls).toBeLessThan(firstCalls);
    await replay.close();
  } finally { await closeMock(); }
});

test('已核验的真实操作自动学成多步经验，重复任务逐步复查并沿用原有收尾', async ({ extension: { panel, activate } }) => {
  const goal = '开启紧凑视图，然后收起偏好设置';
  const paraphrase = '换成紧凑视图，最后关上偏好面板';
  const openOnly = '只打开偏好设置面板';
  const requirements = [
    { quote: '开启紧凑视图，', source: 'page', result: '紧凑视图已开启' },
    { quote: '然后收起偏好设置', source: 'disclosure', result: '偏好设置已收起' },
  ];
  let duplicate = false;
  let openingWorks = true;
  let initiallyOpen = false;
  let initiallyChecked = false;
  let appliesOnOpen = false;
  let resetOnClose = false;
  let sawResetAfterClosing = false;
  let otherPage = false;
  let calls = 0;
  const closeMock = await mockModel(panel, key, async input => {
    calls++;
    const routes = input.reads.filter(read => read.interaction);
    if (otherPage) {
      expect(routes).toHaveLength(0);
      return { kind: 'blocked', instruction: '正在查看另一份偏好设置。' };
    }
    if (duplicate) return { kind: 'blocked', instruction: '有两个同名的设置入口。' };
    if (!openingWorks) return { kind: 'blocked', instruction: '点击后设置面板仍未展开。' };
    const prefs = input.page.nodes.find(node => node.label === 'Preferences')!;
    const compact = input.page.nodes.find(node => node.label === 'Compact view');
    if (resetOnClose && !prefs.expanded && compact?.checked === false && compact.stateOnly) {
      sawResetAfterClosing = true;
      return { kind: 'blocked', instruction: '收起面板后紧凑视图已重置。' };
    }
    if (input.goal === openOnly) {
      const only = [{ quote: openOnly, source: 'disclosure', result: '偏好设置已展开' }];
      if (!prefs.expanded) {
        expect(routes).toHaveLength(1);
        return { kind: 'highlight', targetId: prefs.id, instruction: '展开偏好设置。', requirements: only };
      }
      return { kind: 'keep', proofs: [{ index: 0, checks: [{ id: prefs.id, field: 'expanded', equals: true }] }] };
    }
    const declared = input.requirements?.length ? {} : { requirements: input.goal === paraphrase
      ? [{ ...requirements[0], quote: '换成紧凑视图，' }, { ...requirements[1], quote: '最后关上偏好面板' }] : requirements };
    if (input.goal === paraphrase && routes.length) {
      expect(routes).toHaveLength(1);
      const [read] = routes;
      expect(read.interaction).toMatchObject({ next: 0, steps: [
        { control: { label: 'Preferences' }, field: 'expanded', before: false, after: true },
        { control: { label: 'Compact view' }, field: 'checked', before: false, after: true },
        { control: { label: 'Preferences' }, field: 'expanded', before: true, after: false },
      ] });
      expect(read.query).toMatchObject({ id: prefs.id });
      return { kind: 'highlight', targetId: prefs.id, routeId: read.interaction!.id, instruction: '展开偏好设置。', ...declared };
    }
    if (compact?.checked) {
      const proof = { index: 0, checks: [{ id: compact.id, field: 'checked', equals: true }] };
      return prefs.expanded ? { kind: 'highlight', targetId: prefs.id, instruction: '收起偏好设置。', proofs: [proof], ...declared }
        : { kind: 'keep', proofs: [proof, { index: 1, checks: [{ id: prefs.id, field: 'expanded', equals: false }] }], ...declared };
    }
    return { kind: 'highlight', targetId: compact?.id ?? prefs.id, instruction: '继续设置紧凑视图。', ...declared };
  }, undefined, true);

  const context = panel.context();
  await context.route(url + '*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
    <main aria-label="Workspace">
      <button id="toggle" aria-expanded="${initiallyOpen}" aria-controls="prefs">Preferences</button>
      ${duplicate ? '<button aria-expanded="true">Preferences</button>' : ''}
      <section id="prefs" role="region" aria-label="Appearance" ${initiallyOpen ? '' : 'hidden'}>
        <input id="compact" type="checkbox" ${initiallyChecked ? 'checked' : ''}
          style="opacity: 0; position: absolute; pointer-events: none">
        <label for="compact">Compact view</label>
      </section>
    </main>
    <script>
      const toggle = document.querySelector('#toggle');
      toggle.onclick = () => {
        if (!${openingWorks}) return;
        const prefs = document.querySelector('#prefs');
        prefs.hidden = !prefs.hidden;
        toggle.setAttribute('aria-expanded', String(!prefs.hidden));
        if (!prefs.hidden && ${appliesOnOpen}) document.querySelector('#compact').checked = true;
        if (prefs.hidden && ${resetOnClose}) document.querySelector('#compact').checked = false;
      };
    </script>` }));

  const start = () => startGuide(panel, activate, url, goal);
  const fullRoute = ['#toggle', 'label[for="compact"]', '#toggle'];
  async function follow(site: Page, requests?: number, route = fullRoute) {
    for (const selector of route) {
      const target = site.locator(selector);
      await expect(target).toHaveClass(/driver-active-element/);
      if (requests !== undefined) expect(calls).toBe(requests);
      await target.click();
    }
    await expect(panel.getByRole('status')).toHaveText('已完成。紧凑视图已开启，偏好设置已收起。');
    await expect(site.locator('#compact')).toBeChecked();
    await expect(site.locator('#prefs')).toBeHidden();
  }

  try {
    const first = await start();
    await follow(first);
    expect(calls).toBe(4);
    const stored = () => storedInteractions(panel);
    await expect.poll(stored).toMatchObject([{ site: 'reader.example', steps: [
      { field: 'expanded', before: false, after: true },
      { field: 'checked', before: false, after: true },
      { field: 'expanded', before: true, after: false },
    ] }]);
    expect(JSON.stringify(await stored())).not.toMatch(/https:\/\/reader\.example\/preferences|开启紧凑视图/);
    await first.close();

    const repeat = await start();
    await follow(repeat, 4);
    expect(calls).toBe(5);
    expect(await stored()).toHaveLength(1);
    await repeat.close();

    initiallyOpen = true;
    const open = await start();
    await follow(open, 5, fullRoute.slice(1));
    expect(calls).toBe(6);
    expect(await stored()).toHaveLength(1);
    await open.close();

    initiallyChecked = true;
    const readyToClose = await start();
    await follow(readyToClose, 6, fullRoute.slice(2));
    expect(calls).toBe(7);
    expect(await stored()).toHaveLength(1);
    await readyToClose.close();

    resetOnClose = true;
    const resets = await start();
    await expect(resets.locator('#toggle')).toHaveClass(/driver-active-element/);
    expect(calls).toBe(7);
    await resets.locator('#toggle').click();
    await expect(panel.getByRole('status')).toHaveText('收起面板后紧凑视图已重置。');
    expect(sawResetAfterClosing).toBe(true);
    expect(calls).toBe(8);
    await resets.close();

    resetOnClose = false;
    initiallyOpen = false;
    initiallyChecked = false;
    appliesOnOpen = true;
    const changedWhileOpening = await start();
    await follow(changedWhileOpening, 8, ['#toggle', '#toggle']);
    expect(calls).toBe(9);
    expect(await stored()).toHaveLength(1);
    await changedWhileOpening.close();

    appliesOnOpen = false;
    openingWorks = false;
    const changed = await start();
    await expect(changed.locator('#toggle')).toHaveClass(/driver-active-element/);
    expect(calls).toBe(9);
    await changed.locator('#toggle').click();
    await expect(panel.getByRole('status')).toHaveText('点击后设置面板仍未展开。');
    await expect(changed.locator('.driver-active-element')).toHaveCount(0);
    expect(calls).toBe(10);
    await changed.close();

    duplicate = true;
    const ambiguous = await start();
    await expect(panel.getByRole('status')).toHaveText('有两个同名的设置入口。');
    await expect(ambiguous.locator('.driver-active-element')).toHaveCount(0);
    expect(calls).toBe(11);
    await ambiguous.close();

    duplicate = false;
    openingWorks = true;
    const rephrased = await startGuide(panel, activate, url, paraphrase);
    await follow(rephrased, 12);
    expect(calls).toBe(13);
    await expect.poll(stored).toMatchObject([{ aliases: [expect.any(String)] }]);
    await rephrased.close();

    const repeatedParaphrase = await startGuide(panel, activate, url, paraphrase);
    await follow(repeatedParaphrase, 13);
    expect(calls).toBe(14);
    await repeatedParaphrase.close();

    const originalWording = await start();
    await follow(originalWording, 14);
    expect(calls).toBe(15);
    await originalWording.close();

    const onlyOpening = await startGuide(panel, activate, url, openOnly);
    await expect(onlyOpening.locator('#toggle')).toHaveClass(/driver-active-element/);
    await onlyOpening.locator('#toggle').click();
    await expect(panel.getByRole('status')).toHaveText('已完成。偏好设置已展开。');
    await expect(onlyOpening.locator('#compact')).not.toBeChecked();
    await expect(onlyOpening.locator('.driver-active-element')).toHaveCount(0);
    expect(calls).toBe(17);
    await onlyOpening.close();

    otherPage = true;
    const anotherPage = await startGuide(panel, activate, url + '?profile=other', paraphrase);
    await expect(panel.getByRole('status')).toHaveText('正在查看另一份偏好设置。');
    await expect(anotherPage.locator('.driver-active-element')).toHaveCount(0);
    expect(calls).toBe(18);
  } finally {
    await closeMock();
  }
});

test('用户自行切换标签后，核验结果也能产生经验', async ({ extension: { panel, activate } }) => {
  const address = 'https://reports.example/activity';
  const goal = '把 Alpha 项目的活动报告切到每周视图';
  let report = 'Alpha';
  let firstRequest!: () => void;
  const started = new Promise<void>(resolve => { firstRequest = resolve; });
  let calls = 0;
  const closeMock = await mockModel(panel, key, async (input, signal) => {
    calls++;
    if (report === 'Beta') return { kind: 'blocked', instruction: '当前显示的是 Beta 项目。' };
    const tab = input.page.nodes.find(node => node.label === 'Weekly')!;
    if (!tab.selected) {
      firstRequest();
      return new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }
    return { kind: 'keep', requirements: [{ quote: goal, source: 'page', result: '每周视图已选中' }],
      proofs: [{ index: 0, checks: [{ id: tab.id, field: 'selected', equals: true }] }] };
  }, undefined, true);
  try {
    await panel.context().route(address, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
      <main aria-label="Activity"><div role="treeitem" aria-label="${report}"><div role="tablist" aria-label="Period">
        <button id="daily" role="tab" aria-selected="true">Daily</button>
        <button id="weekly" role="tab" aria-selected="false">Weekly</button>
      </div></div></main><script>
        document.querySelector('#weekly').onclick = () => {
          document.querySelector('#daily').setAttribute('aria-selected', 'false');
          document.querySelector('#weekly').setAttribute('aria-selected', 'true');
        };
      </script>` }));
    const first = await startGuide(panel, activate, address, goal);
    await started;
    await expect(first.locator('.driver-active-element')).toHaveCount(0);
    await first.getByRole('tab', { name: 'Weekly' }).click();
    await expect(panel.getByRole('status')).toHaveText('已完成。每周视图已选中。');
    await expect.poll(() => storedInteractions(panel)).toMatchObject([{ site: 'reports.example',
      steps: [{ control: { label: 'Weekly', role: 'tab' }, object: { label: 'Alpha', role: 'treeitem' },
        field: 'selected', before: false, after: true }] }]);
    await first.close();

    const repeat = await startGuide(panel, activate, address, goal);
    const tab = repeat.getByRole('tab', { name: 'Weekly' });
    await expect(tab).toHaveClass(/driver-active-element/);
    expect(calls).toBe(2);
    await tab.click();
    await expect(panel.getByRole('status')).toHaveText('已完成。每周视图已选中。');
    expect(calls).toBe(3);
    await repeat.close();

    report = 'Beta';
    const anotherReport = await startGuide(panel, activate, address, goal);
    await expect(panel.getByRole('status')).toHaveText('当前显示的是 Beta 项目。');
    await expect(anotherReport.locator('.driver-active-element')).toHaveCount(0);
    expect(calls).toBe(4);
  } finally {
    await closeMock();
  }
});

test('从列表点到详情后学习跨页路线，链接改址或重定向时重新判断', async ({ extension: { panel, activate } }) => {
  const origin = 'https://library.example';
  const listAddress = origin + '/projects';
  const goal = '打开 Alpha 报告，并设为紧凑视图';
  let wrongLink = false;
  let redirects = false;
  let differentReport = false;
  let lateContent = false;
  let firstRun = true;
  let calls = 0;
  const closeMock = await mockModel(panel, key, async input => {
    calls++;
    const link = input.page.nodes.find(node => node.role === 'link' && node.label === 'Alpha report');
    if (link && wrongLink) return { kind: 'blocked', instruction: 'Alpha 报告的链接需要重新核对。' };
    if (link) return { kind: 'highlight', targetId: link.id, instruction: '打开 Alpha 报告。' };
    if (input.page.nodes.some(node => node.role === 'heading' && node.label === 'Beta report')) {
      return { kind: 'blocked', instruction: '当前打开的是 Beta 报告。' };
    }
    const title = input.page.nodes.find(node => node.role === 'heading' && node.label === 'Alpha report')!;
    const compact = input.page.nodes.find(node => node.label === 'Compact view');
    if (!compact) return { kind: 'blocked', instruction: '当前报告没有紧凑视图选项。' };
    const requirements = [
      { start: null, source: 'arrival', result: '已打开 Alpha 报告' },
      { start: '并设为紧凑视图', source: 'page', result: '紧凑视图已开启' },
    ];
    const arrival = { index: 0, checks: [title, compact].map(node => ({ id: node.id, field: 'label', equals: node.label })) };
    if (!compact.checked) return { kind: 'highlight', requirements, targetId: compact.id, instruction: '勾选紧凑视图。', proofs: [arrival] };
    // 首次跟随高亮后，模型只需要核对最后的勾选状态。复用时之前没有模型请求，仍提交完整结果。
    if (firstRun) expect(input.verifiedRequirements).toEqual([0]);
    return { kind: 'keep', requirements,
      proofs: [...(firstRun ? [] : [arrival]), { index: 1, checks: [{ id: compact.id, field: 'checked', equals: true }] }] };
  }, undefined, true);
  try {
    await panel.context().route(origin + '/**', route => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/report/alpha' && redirects) return route.fulfill({ status: 302, headers: { location: origin + '/report/beta' } });
      const body = pathname === '/projects' ? `<h1>Reports</h1><ul><li><a href="/report/${wrongLink ? 'beta' : 'alpha'}">Alpha report</a>
        — A detailed description of the report’s scope, its published results, and the ways readers can explore the data.</li></ul>`
        : `<h1>${pathname === '/report/alpha' && !differentReport ? 'Alpha' : 'Beta'} report</h1><label><input type="checkbox">Compact view</label>`;
      const html = lateContent && pathname === '/report/alpha'
        ? '<title>Opening report</title><main></main>' : `<main>${body}</main>`;
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html>' + html });
    });

    const start = () => startGuide(panel, activate, listAddress, goal);
    const linkFor = (site: Page) => site.getByRole('link', { name: 'Alpha report' });
    async function follow(site: Page, atLink: number, atSetting: number) {
      const link = linkFor(site);
      await expect(link).toHaveClass(/driver-active-element/);
      expect(calls).toBe(atLink);
      await link.click();
      await expect(site).toHaveURL(origin + '/report/alpha');
      const choice = site.getByRole('checkbox', { name: 'Compact view' });
      await expect(choice).toHaveClass(/driver-active-element/);
      expect(calls).toBe(atSetting);
      await choice.click();
      await expect(panel.getByRole('status')).toHaveText('已完成。已打开 Alpha 报告，紧凑视图已开启。');
      await expect(choice).toBeChecked();
    }

    const first = await start();
    await follow(first, 1, 3);
    expect(calls).toBe(4);
    firstRun = false;
    const stored = () => storedInteractions(panel);
    await expect.poll(stored).toEqual(expect.arrayContaining([expect.objectContaining({
      navigation: [expect.objectContaining({ control: { label: 'Alpha report', role: 'link' },
        destinationKey: expect.stringMatching(/^[a-f0-9]{64}$/), titleKey: expect.stringMatching(/^[a-f0-9]{64}$/) })],
      steps: [expect.objectContaining({ field: 'checked', after: true })],
    })]));
    expect(JSON.stringify(await stored())).not.toMatch(/https:\/\/library\.example|\/report\/alpha|\/projects|its published results/);
    await first.close();

    // 老版本把单次跳转存为一个对象。升级后应能直接读回这条路线。
    await panel.evaluate(async () => {
      const key = 'guide-experience-map-v2';
      const storage = Reflect.get(globalThis, 'chrome').storage.local;
      const map = (await storage.get(key))[key];
      const crossPage = map.interactions.find((entry: { navigation?: object[] }) => entry.navigation?.length);
      crossPage.navigation = crossPage.navigation[0];
      await storage.set({ [key]: map });
    });

    const repeat = await start();
    await follow(repeat, 4, 4);
    expect(calls).toBe(5);
    await repeat.close();

    lateContent = true;
    const late = await start();
    await expect(linkFor(late)).toHaveClass(/driver-active-element/);
    await linkFor(late).click();
    await expect(panel.getByRole('status')).toHaveText('正在等待页面显示下一步…');
    expect(calls).toBe(5);
    await late.evaluate(() => {
      const main = document.querySelector('main')!;
      main.innerHTML = '<h1>Alpha report</h1>';
      setTimeout(() => main.insertAdjacentHTML('beforeend', '<label><input type="checkbox">Compact view</label>'), 500);
    });
    const choice = late.getByRole('checkbox', { name: 'Compact view' });
    await expect(choice).toHaveClass(/driver-active-element/);
    expect(calls).toBe(5);
    await choice.click();
    await expect(panel.getByRole('status')).toHaveText('已完成。已打开 Alpha 报告，紧凑视图已开启。');
    expect(calls).toBe(6);
    await late.close();

    const missing = await start();
    await expect(linkFor(missing)).toHaveClass(/driver-active-element/);
    await linkFor(missing).click();
    await expect(panel.getByRole('status')).toHaveText('正在等待页面显示下一步…');
    await missing.locator('main').evaluate(main => { main.innerHTML = '<h1>Alpha report</h1>'; });
    await expect(panel.getByRole('status')).toHaveText('当前报告没有紧凑视图选项。');
    expect(calls).toBe(7);
    await expect(missing.locator('.driver-active-element')).toHaveCount(0);
    await missing.close();
    lateContent = false;

    wrongLink = true;
    const changed = await start();
    await expect(panel.getByRole('status')).toHaveText('Alpha 报告的链接需要重新核对。');
    await expect(changed.locator('.driver-active-element')).toHaveCount(0);
    expect(calls).toBe(8);
    await changed.close();

    wrongLink = false;
    redirects = true;
    const redirected = await start();
    await expect(linkFor(redirected)).toHaveClass(/driver-active-element/);
    expect(calls).toBe(8);
    await linkFor(redirected).click();
    await expect(redirected).toHaveURL(origin + '/report/beta');
    await expect(panel.getByRole('status')).toHaveText('当前打开的是 Beta 报告。');
    await expect(redirected.locator('.driver-active-element')).toHaveCount(0);
    expect(calls).toBe(9);
    await redirected.close();

    redirects = false;
    differentReport = true;
    const sameAddress = await start();
    await expect(linkFor(sameAddress)).toHaveClass(/driver-active-element/);
    expect(calls).toBe(9);
    await linkFor(sameAddress).click();
    await expect(sameAddress).toHaveURL(origin + '/report/alpha');
    await expect(panel.getByRole('status')).toHaveText('当前打开的是 Beta 报告。');
    await expect(sameAddress.locator('.driver-active-element')).toHaveCount(0);
    expect(calls).toBe(10);
  } finally {
    await closeMock();
  }
});

test('连续三次换页学成一条路线，中间一页的对象或链接变化时交回模型', async ({ extension: { panel, activate } }) => {
  const origin = 'https://workspace.example';
  const startAddress = origin + '/workspaces';
  const goal = '为 Alpha 项目开启紧凑视图';
  const links = ['Alpha workspace', 'Workspace settings', 'Appearance'];
  const paths = ['/workspaces', '/alpha', '/alpha/settings', '/alpha/settings/appearance'];
  let wrongWorkspace = false;
  let changedSettingsLink = false;
  let delaySettingsLink = false;
  let calls = 0;
  const closeMock = await mockModel(panel, key, async input => {
    calls++;
    if (input.page.title === 'Beta workspace') return { kind: 'blocked', instruction: '当前显示的是 Beta 项目。' };
    if (input.page.title === 'Alpha settings' && changedSettingsLink) {
      return { kind: 'blocked', instruction: '外观设置的去向已经变化。' };
    }
    const next = input.page.nodes.find(node => node.role === 'link' && links.includes(node.label));
    if (next) return { kind: 'highlight', targetId: next.id, instruction: `打开 ${next.label}。` };
    const choice = input.page.nodes.find(node => node.label === 'Compact view')!;
    const requirements = [{ quote: goal, source: 'page', result: 'Alpha 项目的紧凑视图已开启' }];
    return choice.checked
      ? { kind: 'keep', requirements, proofs: [{ index: 0, checks: [{ id: choice.id, field: 'checked', equals: true }] }] }
      : { kind: 'highlight', requirements, targetId: choice.id, instruction: '勾选紧凑视图。' };
  }, undefined, true);

  try {
    await panel.context().route(origin + '/**', route => {
      const index = paths.indexOf(new URL(route.request().url()).pathname);
      const headings = ['Workspaces', wrongWorkspace ? 'Beta workspace' : 'Alpha workspace', 'Alpha settings', 'Alpha appearance'];
      const href = index === 2 && changedSettingsLink ? '/alpha/account' : paths[index + 1];
      const content = delaySettingsLink && index === 1 ? '' : links[index]
        ? `<a href="${href}">${links[index]}</a>` : '<label><input type="checkbox">Compact view</label>';
      return route.fulfill({ contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><main><h1>${headings[index]}</h1>${content}</main>` });
    });
    const start = () => startGuide(panel, activate, startAddress, goal);
    async function clickLink(site: Page, index: number, expectedCalls: number) {
      const link = site.getByRole('link', { name: links[index] });
      await expect(link).toHaveClass(/driver-active-element/);
      expect(calls).toBe(expectedCalls);
      await link.click();
      await expect(site).toHaveURL(origin + paths[index + 1]);
    }
    async function finish(site: Page, expectedCalls: number) {
      const choice = site.getByRole('checkbox', { name: 'Compact view' });
      await expect(choice).toHaveClass(/driver-active-element/);
      expect(calls).toBe(expectedCalls);
      await choice.click();
      await expect(panel.getByRole('status')).toHaveText('已完成。Alpha 项目的紧凑视图已开启。');
      await expect(choice).toBeChecked();
    }

    const first = await start();
    for (const index of links.keys()) await clickLink(first, index, index + 1);
    await finish(first, 4);
    expect(calls).toBe(5);
    const stored = () => storedInteractions(panel);
    await expect.poll(stored).toEqual(expect.arrayContaining([expect.objectContaining({
      navigation: links.map(label => expect.objectContaining({ control: { role: 'link', label } })),
      steps: [expect.objectContaining({ field: 'checked', after: true })],
    })]));
    expect(JSON.stringify(await stored())).not.toMatch(/https:\/\/workspace\.example|\/alpha/);
    await first.close();

    delaySettingsLink = true;
    const repeat = await start();
    await clickLink(repeat, 0, 5);
    await expect(panel.getByRole('status')).toHaveText('正在等待页面显示下一步…');
    await repeat.locator('main').evaluate(main => {
      main.insertAdjacentHTML('beforeend', '<a href="/alpha/settings">Workspace settings</a>');
    });
    delaySettingsLink = false;
    for (const index of [1, 2]) await clickLink(repeat, index, 5);
    await finish(repeat, 5);
    expect(calls).toBe(6);
    await repeat.close();

    wrongWorkspace = true;
    const wrong = await start();
    await clickLink(wrong, 0, 6);
    await expect(panel.getByRole('status')).toHaveText('当前显示的是 Beta 项目。');
    await expect(wrong.locator('.driver-active-element')).toHaveCount(0);
    expect(calls).toBe(7);
    await wrong.close();

    wrongWorkspace = false;
    changedSettingsLink = true;
    const changed = await start();
    await clickLink(changed, 0, 7);
    await clickLink(changed, 1, 7);
    await expect(panel.getByRole('status')).toHaveText('外观设置的去向已经变化。');
    await expect(changed.locator('.driver-active-element')).toHaveCount(0);
    expect(calls).toBe(8);
  } finally {
    await closeMock();
  }
});
