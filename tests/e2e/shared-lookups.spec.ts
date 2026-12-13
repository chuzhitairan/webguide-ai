import type { Page } from '@playwright/test';
import { createApp } from '../../apps/api/src/app.js';
import { experienceEvidencePath, experienceEvidenceUrl } from '../../apps/api/src/experience-evidence.js';
import type { ExperienceEvidence } from '../../apps/api/src/experience-evidence.js';
import { openSharedLookupStore } from '../../apps/api/src/shared-lookup-store.js';
import { openExperienceEvidenceStore } from '../../apps/api/src/experience-evidence-store.js';
import { sharedInteractionCapability, sharedLookupPath, sharedLookupUrl, sharedLookupVersion } from '../../apps/api/src/shared-lookup.js';
import type { SharedInteraction } from '../../apps/api/src/shared-lookup.js';
import type { GuideRequest } from '../../apps/api/src/guide-protocol.js';
import { expect, mockModel, test } from './fixtures.js';

const key = 'shared-lookups-test-key';
const focusOption = 'Focus contrast';
const focusGoal = '开启 Focus contrast，再收起偏好设置';
const query = 'Windows installer';
const site = 'downloads.example.test';
const origin = 'https://' + site;
const submitted: unknown[] = [];
const sharedRequests: string[] = [];
let server: ReturnType<typeof createApp>;

function connectDirectory(panel: Page, directory: ReturnType<typeof createApp>, track?: (method: string, body?: unknown) => void) {
  return panel.context().route(sharedLookupUrl + '*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const payload = request.postData() ?? undefined;
    track?.(request.method(), payload && request.postDataJSON());
    const reply = await directory.inject({
      method: request.method() === 'POST' ? 'POST' : 'GET', url: url.pathname + url.search,
      headers: payload ? { 'content-type': 'application/json' } : {}, payload,
    });
    await route.fulfill({ status: reply.statusCode, contentType: 'application/json', body: reply.body });
  });
}

async function prepare(panel: Page, calls: GuideRequest[]) {
  const context = panel.context();
  await panel.getByText('模型设置', { exact: true }).click();
  await expect(panel.getByRole('checkbox', { name: '使用导航经验' })).toBeChecked();
  await panel.getByText('模型设置', { exact: true }).click();
  await connectDirectory(panel, server, (method, body) => {
    sharedRequests.push(method);
    if (method === 'POST') submitted.push(body);
  });
  await context.route(origin + '/downloads/release/**', route => {
    const pathname = new URL(route.request().url()).pathname;
    const columns = pathname.includes('31312') ? '<th>SHA-256</th>' : '<th>MD5</th>';
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><main aria-label="Download page"><h1>Python downloads</h1>
      <div style="height:1400px"></div><table aria-label="Release files">
        <thead><tr><th>File</th><th>Platform</th>${columns}</tr></thead><tbody>
        <tr><td><a id="x64" href="/ftp/python/x64.exe">Windows installer (x64)</a></td><td>Windows</td><td></td></tr>
        <tr><td><a id="arm64" href="/ftp/python/arm64.exe">Windows installer (ARM64)</a></td><td>Windows</td><td></td></tr>
        </tbody></table></main>` });
  });
  return mockModel(panel, key, async input => {
    calls.push(input);
    const platform = input.goal.includes('ARM64') ? 'ARM64' : 'x64';
    const nodes = input.reads.flatMap(read => read.nodes);
    const target = nodes.find(node => node.role === 'link' && node.label.includes(platform));
    const requirements = [{ quote: input.goal, source: 'point', result: `找到 ${platform} 安装链接` }];
    if (target && input.goal.includes('31313') && calls.length === 1) {
      // 模型思考期间布局切换。表格和链接仍在，祖先区域有了新的现场编号。
      const site = context.pages().find(page => page.url().endsWith('/python-31313/'))!;
      await site.locator('main').evaluate(main => main.setAttribute('aria-label', 'Release information'));
    }
    return target ? { kind: 'point', targetId: target.id, scopeId: target.region, requirements }
      : { kind: 'observe', queries: [{ type: 'search', query: `${query} (${platform})` }], requirements };
  }, undefined, true);
}

async function setSharedExperience(panel: Page, enabled: boolean) {
  const settings = panel.getByRole('button', { name: '管理经验共享' });
  if (!await settings.isVisible()) await panel.getByText('经验共享', { exact: true }).click();
  await settings.click();
  const dialog = panel.getByRole('dialog', { name: '共享导航经验' });
  await dialog.getByRole('button', { name: enabled ? '开启经验共享' : '关闭经验共享' }).click();
  await expect(dialog).toBeHidden();
}

async function recordEvidence(panel: Page, directory?: ReturnType<typeof createApp>) {
  const evidence: ExperienceEvidence[] = [];
  await panel.context().route(experienceEvidenceUrl, async route => {
    const payload = route.request().postDataJSON() as ExperienceEvidence;
    evidence.push(payload);
    if (!directory) return route.fulfill({ status: 204 });
    const reply = await directory.inject({ method: 'POST', url: experienceEvidencePath, payload });
    return route.fulfill({ status: reply.statusCode, body: reply.body });
  });
  await panel.getByRole('button', { name: '开启经验共享' }).click();
  return evidence;
}

async function guide(panel: Page, activate: (page: Page) => Promise<void>, version: string, platform: string) {
  const page = await panel.context().newPage();
  await page.goto(`${origin}/downloads/release/python-${version}/`);
  await page.bringToFront();
  await activate(page);
  await panel.getByLabel('我想做什么').fill(`指出 ${version} 的 ${query} 中的 ${platform} 安装包`);
  await panel.getByLabel('模型 API 密钥').fill(key);
  await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
  await expect(page.locator('#' + platform.toLowerCase())).toHaveClass(/driver-active-element/);
  await expect(panel.getByRole('status')).toContainText('已完成');
  await page.close();
}

test.describe('两份独立的浏览器配置自动共享搜索经验', () => {
  test.describe.configure({ mode: 'serial' });
  test.use({ showSharingPrompt: true });
  test.beforeAll(() => { server = createApp(undefined, undefined, undefined, openSharedLookupStore(':memory:')); });
  test.afterAll(async () => { await server.close(); });

  test('A 找对安装包后自动提交目录条目', async ({ extension: { panel, activate } }) => {
    await panel.getByRole('button', { name: '开启经验共享' }).click();
    const calls: GuideRequest[] = [];
    const closeMock = await prepare(panel, calls);
    try {
      await guide(panel, activate, '31310', 'x64');
      expect(calls).toHaveLength(2);
      const list = () => server.inject(`${sharedLookupPath}?site=${site}&version=${sharedLookupVersion}`);
      await expect.poll(async () => (await list()).json().entries).toMatchObject([{ term: query, query,
        panel: { role: 'table', label: 'File / Platform / MD5' } }]);
      expect(submitted).toEqual([{ site, term: query, query, panel: { role: 'table', label: 'File / Platform / MD5' } }]);
      const previous = (await list()).json().entries[0].id;
      const retry = await server.inject({ method: 'POST', url: sharedLookupPath, payload: submitted[0] as object });
      expect(retry.json()).toEqual({ id: previous });
      expect((await list()).json().entries).toHaveLength(1);
    } finally { await closeMock(); }
  });

  test('B 自动命中，表头变化后回退，布局切换时重新应用查找方法', async ({ extension: { panel, activate } }) => {
    const evidence = await recordEvidence(panel);
    const calls: GuideRequest[] = [];
    const closeMock = await prepare(panel, calls);
    try {
      await guide(panel, activate, '31311', 'ARM64');
      expect(calls).toHaveLength(1);
      expect(calls[0].reads[0]?.query).toMatchObject({ type: 'search', query, region: expect.any(Number) });
      await expect.poll(() => evidence).toEqual([{ kind: 'outcome', site, outcome: 'matched',
        id: expect.stringMatching(/^[a-f0-9]{64}$/), runId: expect.any(String) }]);
      calls.length = 0;
      await guide(panel, activate, '31312', 'ARM64');
      expect(calls).toHaveLength(2);
      expect(calls[0].reads).toEqual([]);
      calls.length = 0;
      await guide(panel, activate, '31313', 'ARM64');
      expect(calls).toHaveLength(2);
      const getScope = (call: GuideRequest) => call.reads[0]?.query;
      expect(getScope(calls[0])).toMatchObject({ type: 'search', query, region: expect.any(Number) });
      expect(getScope(calls[1])).toMatchObject({ type: 'search', query, region: expect.any(Number) });
      expect(getScope(calls[1])).not.toEqual(getScope(calls[0]));
    } finally { await closeMock(); }
  });

  test('显式关闭共享后仍可使用本机导航', async ({ extension: { panel, activate } }) => {
    await panel.getByRole('button', { name: '开启经验共享' }).click();
    const calls: GuideRequest[] = [];
    const closeMock = await prepare(panel, calls);
    try {
      await setSharedExperience(panel, false);
      const before = sharedRequests.length;
      await guide(panel, activate, '31311', 'ARM64');
      expect(calls).toHaveLength(2);
      expect(sharedRequests).toHaveLength(before);
    } finally { await closeMock(); }
  });
});

test.describe('两份独立浏览器配置自动共享状态路线', () => {
  test.describe.configure({ mode: 'serial' });
  test.use({ showSharingPrompt: true });
  const host = 'portal.example.test';
  const base = 'https://' + host;
  const unchangedGoal = '把紧凑视图打开，然后收起外观偏好';
  let directory: ReturnType<typeof createApp>;
  let trials: ReturnType<typeof openExperienceEvidenceStore>;
  let sharedId: string;
  const catalog = () => directory.inject({ url: sharedLookupPath,
    query: { site: host, version: String(sharedLookupVersion), include: sharedInteractionCapability } });
  test.beforeAll(() => {
    trials = openExperienceEvidenceStore(':memory:');
    directory = createApp(undefined, undefined, trials, openSharedLookupStore(':memory:'));
  });
  test.afterAll(async () => { await directory.close(); });

  async function prepareRoute(panel: Page, calls: GuideRequest[], posted?: unknown[]) {
    await connectDirectory(panel, directory, (method, body) => { if (method === 'POST') posted?.push(body); });
    await panel.context().route(base + '/**', route => {
      const path = new URL(route.request().url()).pathname;
      const workspace = path === '/changed' ? 'New workspace' : 'Workspace';
      const option = path === '/catalog' ? focusOption : path === '/changed-later' ? 'Dense view' : 'Compact view';
      const branches = path === '/branches';
      const scroll = path === '/scroll';
      const delayed = path === '/delay';
      const checkbox = `<label><input type="checkbox">${option}</label>`;
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
        <main aria-label="${workspace}">
          <div ${scroll ? 'style="max-height: 80px; overflow: auto"' : ''}>
          <button id="toggle" aria-controls="appearance" aria-expanded="false">Preferences</button>
          <section id="appearance" aria-label="Appearance" hidden>
            ${scroll ? '<div style="height: 190px"></div>' : ''}
            ${delayed ? '' : checkbox}
            ${branches ? '<label><input type="checkbox">Dense view</label>' : ''}
          </section>
          </div>
        </main><script>
          document.querySelector('#toggle').onclick = event => {
            if (${path === '/no-effect'}) return;
            const panel = document.querySelector('#appearance');
            panel.hidden = !panel.hidden;
            event.currentTarget.setAttribute('aria-expanded', String(!panel.hidden));
            if (${delayed} && !panel.hidden && !panel.firstElementChild) {
              setTimeout(() => { panel.innerHTML = ${JSON.stringify(checkbox)}; }, 500);
            }
          };
        </script>` });
    });
    return mockModel(panel, key, async input => {
      calls.push(input);
      const button = input.page.nodes.find(node => node.label === 'Preferences')!;
      const dense = input.goal.includes('密集视图');
      const label = input.goal === focusGoal ? focusOption : dense ? 'Dense view' : 'Compact view';
      const viewName = label === focusOption ? focusOption : dense ? '密集视图' : '紧凑视图';
      const choices = input.page.nodes.filter(node => node.role === 'checkbox');
      const choice = choices.find(node => node.label === label) ?? choices[0];
      const requirements = [{ quote: input.goal, source: 'page', result: `${viewName}已开启，设置已收起` }];
      // 回退试次也会贡献经验。按本次任务中的选项目标选路线，目录顺序由服务自行决定。
      const candidate = input.reads.find(read => read.interaction?.steps.some(step => step.control.label === label));
      if (candidate) {
        expect(candidate.interaction?.steps).toHaveLength(3);
        return { kind: 'highlight', targetId: button.id, routeId: candidate.interaction!.id, instruction: '展开偏好设置。', requirements };
      }
      if (input.goal === unchangedGoal && input.recentAction) return { kind: 'blocked', instruction: '设置面板未展开。' };
      if (choice?.checked && button.expanded === false) return { kind: 'keep', requirements,
        proofs: [{ index: 0, checks: [{ id: choice.id, field: 'checked', equals: true }, { id: button.id, field: 'expanded', equals: false }] }] };
      return { kind: 'highlight', targetId: choice && !choice.checked ? choice.id : button.id,
        instruction: `继续设置${viewName}。`, requirements };
    }, undefined, true);
  }

  async function startRoute(panel: Page, activate: (page: Page) => Promise<void>, path: string, goal: string) {
    const page = await panel.context().newPage();
    page.on('console', message => { if (message.text().startsWith('[wg-linux]')) console.log(message.text()); });
    await page.goto(base + path);
    await page.bringToFront();
    await activate(page);
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(key);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    return page;
  }

  async function followRoute(panel: Page, activate: (page: Page) => Promise<void>, path: string, goal: string, option?: string) {
    const page = await startRoute(panel, activate, path, goal);
    const toggle = page.locator('#toggle');
    const choice = page.getByRole('checkbox', { name: option, exact: true });
    for (const target of [toggle, choice, toggle]) {
      try {
        await expect(target).toHaveClass(/driver-active-element/);
      } catch (error) {
        console.log('[wg-linux] failed', path, await panel.getByRole('status').textContent(), await page.evaluate(() => {
          const input = document.querySelector('input');
          const button = document.querySelector('#toggle');
          return { input: input?.checked, button: button?.getBoundingClientRect().toJSON(), scroll: button?.parentElement?.scrollTop };
        }));
        throw error;
      }
      await target.click();
    }
    const viewName = option === focusOption ? focusOption : option === 'Dense view' ? '密集视图' : '紧凑视图';
    await expect(panel.getByRole('status')).toHaveText(`已完成。${viewName}已开启，设置已收起。`);
    const checked = page.locator('#appearance input:checked');
    await expect(checked).toHaveCount(1);
    if (option) await expect(page.locator('#appearance label').filter({ hasText: option }).locator('input')).toBeChecked();
    await expect(page.locator('#appearance')).toBeHidden();
    await page.close();
  }

  test('A 核验操作结果后自动贡献步骤，不上传网页地址和目标', async ({ extension: { panel, activate } }) => {
    await panel.getByRole('button', { name: '开启经验共享' }).click();
    const calls: GuideRequest[] = [];
    const posted: unknown[] = [];
    const closeMock = await prepareRoute(panel, calls, posted);
    try {
      await followRoute(panel, activate, '/preferences-a', '开启紧凑视图，然后收起偏好设置');
      expect(calls).toHaveLength(4);
      await expect.poll(async () => (await catalog()).json().entries).toMatchObject([{ kind: 'interaction', site: host, steps: [
        { field: 'expanded', before: false, after: true },
        { field: 'checked', before: false, after: true },
        { field: 'expanded', before: true, after: false },
      ] }]);
      sharedId = (await catalog()).json().entries[0].id;
      expect(posted).toEqual([{ kind: 'interaction', site: host, steps: expect.any(Array) }]);
      expect(JSON.stringify(posted)).not.toMatch(/preferences-a|开启紧凑视图|pageKey|aliases|goal/);
    } finally { await closeMock(); }
  });

  test('B 在另一页复用路线，范围变更则回退，后续步骤失配不算命中', async ({ extension: { panel, activate } }) => {
    const evidence = await recordEvidence(panel, directory);
    const calls: GuideRequest[] = [];
    const closeMock = await prepareRoute(panel, calls);
    try {
      const goal = '换成紧凑视图，再关上偏好面板';
      await followRoute(panel, activate, '/preferences-b', goal);
      expect(calls).toHaveLength(2);
      expect(calls[0].reads.some(read => read.interaction)).toBe(true);
      const outcome = (result: 'matched' | 'mismatch') => expect.objectContaining({ kind: 'outcome', id: sharedId, outcome: result });
      await expect.poll(() => evidence).toEqual([outcome('matched')]);
      await expect.poll(() => trials.experienceOutcomes(host).get(sharedId)).toEqual({ matched: 1, mismatch: 0 });
      expect((await catalog()).json().entries).toMatchObject([{ id: sharedId }]);

      const stopGoal = '开紧凑显示并合上设置';
      const stopped = await startRoute(panel, activate, '/stopped', stopGoal);
      await expect(stopped.locator('#toggle')).toHaveClass(/driver-active-element/);
      await panel.getByRole('button', { name: '停止', exact: true }).click();
      await expect(panel.getByRole('status')).toHaveText('已停止引导。');
      expect(evidence).toEqual([outcome('matched')]);
      expect(trials.experienceOutcomes(host).get(sharedId)).toEqual({ matched: 1, mismatch: 0 });
      await stopped.close();

      const noEffect = await startRoute(panel, activate, '/no-effect', unchangedGoal);
      await expect(noEffect.locator('#toggle')).toHaveClass(/driver-active-element/);
      await noEffect.locator('#toggle').click();
      await expect(panel.getByRole('status')).toHaveText('设置面板未展开。');
      await expect.poll(() => trials.experienceOutcomes(host).get(sharedId)).toEqual({ matched: 1, mismatch: 1 });
      await noEffect.close();

      calls.length = 0;
      await followRoute(panel, activate, '/changed', '开启这个页面的紧凑视图，完成后关闭设置');
      expect(calls).toHaveLength(4);
      expect(calls[0].reads.some(read => read.interaction)).toBe(false);

      calls.length = 0;
      const changedGoal = '启用紧凑视图后合上设置面板';
      await followRoute(panel, activate, '/changed-later', changedGoal);
      expect(calls).toHaveLength(4);
      await expect.poll(() => evidence).toEqual([outcome('matched'), outcome('mismatch'), outcome('mismatch')]);
      await expect.poll(() => trials.experienceOutcomes(host).get(sharedId)).toEqual({ matched: 1, mismatch: 2 });
    } finally { await closeMock(); }
  });

  test('已采用的路线接续屏外和稍后渲染的控件', async ({ extension: { panel, activate } }) => {
    const evidence = await recordEvidence(panel, directory);
    const calls: GuideRequest[] = [];
    const closeMock = await prepareRoute(panel, calls);
    try {
      for (const [path, goal] of [
        ['/scroll', '打开紧凑视图，再合上偏好设置'],
        ['/delay', '开启紧凑视图，再收起设置面板'],
      ]) {
        calls.length = 0;
        await followRoute(panel, activate, path, goal);
        expect(calls).toHaveLength(2);
        expect(calls[0].reads.some(read => read.interaction)).toBe(true);
        await expect.poll(() => evidence.at(-1)).toMatchObject({ id: sharedId, outcome: 'matched' });
        evidence.length = 0;
      }
    } finally { await closeMock(); }
  });

  test('本机相似路线和共享分支共用起点，按本次目标选择', async ({ extension: { panel, activate } }) => {
    const evidence = await recordEvidence(panel, directory);
    const calls: GuideRequest[] = [];
    const closeMock = await prepareRoute(panel, calls);
    const shared = (await catalog()).json().entries as SharedInteraction[];
    const compact = shared.find(entry => entry.id === sharedId)!;
    const dense = { kind: 'interaction', site: host, steps: compact.steps.map(step => step.control.label === 'Compact view'
      ? { ...step, control: { ...step.control, label: 'Dense view' } } : step) };
    const saved = await directory.inject({ url: sharedLookupPath, method: 'POST', payload: dense });
    expect(saved.statusCode).toBe(200);
    const denseId = saved.json().id;
    try {
      await setSharedExperience(panel, false);
      await followRoute(panel, activate, '/branches', '开启紧凑视图并关闭偏好', 'Compact view');
      expect(calls).toHaveLength(4);
      await expect.poll(() => panel.evaluate(async () => {
        const key = 'guide-experience-map-v2';
        return (await Reflect.get(globalThis, 'chrome').storage.local.get(key))[key]?.interactions?.length;
      })).toBe(1);
      await setSharedExperience(panel, true);

      calls.length = 0;
      const goal = '开启密集视图，再关闭偏好';
      await followRoute(panel, activate, '/branches', goal, 'Dense view');
      expect(calls).toHaveLength(2);
      const routes = calls[0].reads.filter(read => read.interaction);
      expect(routes.map(read => read.interaction?.steps[1].control.label)).toEqual(['Compact view', 'Dense view']);
      expect(new Set(routes.map(read => read.query.type === 'inspect' && read.query.id)).size).toBe(1);
      await expect.poll(() => evidence).toEqual([expect.objectContaining({ id: denseId, outcome: 'matched' })]);
    } finally { await closeMock(); }
  });

  test('三十条路线共用入口时，排在目录末尾的目标路线也能进入候选', async ({ extension: { panel, activate } }) => {
    const evidence = await recordEvidence(panel, directory);
    const calls: GuideRequest[] = [];
    const closeMock = await prepareRoute(panel, calls);
    try {
      const shared = (await catalog()).json().entries as SharedInteraction[];
      const compact = shared.find(entry => entry.id === sharedId)!;
      async function saveVariant(label: string) {
        const steps = compact.steps.map(step => step.control.label === 'Compact view'
          ? { ...step, control: { ...step.control, label } } : step);
        const saved = await directory.inject({ url: sharedLookupPath, method: 'POST', payload: { kind: 'interaction', site: host, steps } });
        expect(saved.statusCode).toBe(200);
        return saved.json().id as string;
      }
      const focusId = await saveVariant(focusOption);
      // 把其他路线排到前面。隔开写入时间，目录不会按哈希编号打破同一毫秒的并列。
      await new Promise(resolve => setTimeout(resolve, 5));
      for (let index = 1; index < 30; index++) await saveVariant(`Preset option ${index}`);
      const entries = (await catalog()).json().entries as SharedInteraction[];
      expect(entries).toHaveLength(30);
      expect(entries.at(-1)?.id).toBe(focusId);

      await followRoute(panel, activate, '/catalog', focusGoal, focusOption);
      expect(calls).toHaveLength(2);
      expect(calls[0].reads.flatMap(read => read.interaction ? [read.interaction.steps[1].control.label] : []))
        .toEqual([focusOption, ...entries.slice(0, 2).map(entry => entry.steps[1].control.label)]);
      await expect.poll(() => evidence).toEqual([expect.objectContaining({ id: focusId, outcome: 'matched' })]);
    } finally { await closeMock(); }
  });
});
