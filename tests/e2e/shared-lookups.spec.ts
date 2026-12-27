import type { Page } from '@playwright/test';
import { createApp } from '../../apps/api/src/app.js';
import {
  governedCandidatesPath, governedCatalogPath, governedOutcomesPath,
} from '@webguide/shared/shared-lookup';
import type { GovernedSharedExperience, SharedInteraction } from '@webguide/shared/shared-lookup';
import type { GuideRequest } from '@webguide/shared/guide-protocol';
import { expect, mockModel, test } from './fixtures.js';
import { connectV2Directory, createInMemoryGovernance } from './v2-directory-helper.js';

const key = 'shared-lookups-test-key';
const focusOption = 'Focus contrast';
const focusGoal = '开启 Focus contrast，再收起偏好设置';
const query = 'Windows installer';
const site = 'downloads.example.test';
const origin = 'https://' + site;
const submitted: unknown[] = [];
const submittedInstallIds: (string | undefined)[] = [];
const sharedRequests: string[] = [];
const uuidV4Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
let server: ReturnType<typeof createApp>;
let serverGov: ReturnType<typeof createInMemoryGovernance>;

async function prepare(panel: Page, calls: GuideRequest[]) {
  const context = panel.context();
  await panel.getByText('模型设置', { exact: true }).click();
  await expect(panel.getByRole('checkbox', { name: '使用导航经验' })).toBeChecked();
  await panel.getByText('模型设置', { exact: true }).click();
  await connectV2Directory(panel, server, (method, pathname, body, headers) => {
    sharedRequests.push(`${method} ${pathname}`);
    if (pathname === governedCandidatesPath && method === 'POST') {
      submitted.push(body);
      submittedInstallIds.push(headers?.['x-webguide-install-id']);
    }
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
      const active = context.pages().find(page => page.url().endsWith('/python-31313/'))!;
      await active.locator('main').evaluate(main => main.setAttribute('aria-label', 'Release information'));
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

test.describe('两份独立的浏览器配置通过 v2 治理目录共享搜索经验', () => {
  test.describe.configure({ mode: 'serial' });
  test.use({ showSharingPrompt: true });
  test.beforeAll(() => {
    serverGov = createInMemoryGovernance();
    server = createApp(undefined, undefined, undefined, serverGov.service);
  });
  test.afterAll(async () => { await server.close(); });

  test('A 找对安装包后自动提交候选池，审核发布后才进入在线目录', async ({ extension: { panel, activate } }) => {
    await panel.getByRole('button', { name: '开启经验共享' }).click();
    const calls: GuideRequest[] = [];
    const closeMock = await prepare(panel, calls);
    try {
      await guide(panel, activate, '31310', 'x64');
      expect(calls).toHaveLength(2);
      const list = () => server.inject({ url: governedCatalogPath, query: { site } });
      await expect.poll(() => serverGov.listCandidates(server, site)).toMatchObject([{
        status: 'pending',
        entry: { site, term: query, query, panel: { role: 'table', label: 'File / Platform / MD5' } },
      }]);
      // 未经审核发布前，公开目录不包含新提交候选。
      expect((await list()).json().entries).toEqual([]);
      expect(submitted).toEqual([{ site, term: query, query, panel: { role: 'table', label: 'File / Platform / MD5' } }]);
      const storedInstallId = await panel.evaluate(async () =>
        (await Reflect.get(globalThis, 'chrome').storage.local.get('guide-install-id'))['guide-install-id'] as string | undefined);
      expect(storedInstallId).toMatch(uuidV4Pattern);
      expect(submittedInstallIds).toEqual([storedInstallId]);

      const [pending] = await serverGov.listCandidates(server, site);
      const retry = await server.inject({ method: 'POST', url: governedCandidatesPath, payload: submitted[0] as object });
      expect(retry.statusCode).toBe(202);
      expect(retry.json()).toEqual({ id: pending.experienceId, candidateId: pending.id, status: 'pending' });

      await serverGov.approveAndPublishAll(server, site);
      expect((await list()).json().entries).toMatchObject([{
        id: pending.experienceId,
        versionId: pending.versionId,
        term: query,
        query,
        panel: { role: 'table', label: 'File / Platform / MD5' },
      }]);
    } finally { await closeMock(); }
  });

  test('B 自动命中并携带分发凭据上报核验，表头变化后回退，布局切换时重新应用查找方法', async ({ extension: { panel, activate } }) => {
    await panel.getByRole('button', { name: '开启经验共享' }).click();
    const calls: GuideRequest[] = [];
    const closeMock = await prepare(panel, calls);
    try {
      await guide(panel, activate, '31311', 'ARM64');
      expect(calls).toHaveLength(1);
      expect(calls[0].reads[0]?.query).toMatchObject({ type: 'search', query, region: expect.any(Number) });
      const [published] = (await server.inject({ url: governedCatalogPath, query: { site } })).json().entries as GovernedSharedExperience[];
      const bInstallId = await panel.evaluate(async () =>
        (await Reflect.get(globalThis, 'chrome').storage.local.get('guide-install-id'))['guide-install-id'] as string | undefined);
      expect(bInstallId).toMatch(uuidV4Pattern);
      await expect.poll(() => serverGov.outcomeLog).toEqual([expect.objectContaining({
        site, id: published.id, versionId: published.versionId, installId: bInstallId, outcome: 'matched',
      })]);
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

test.describe('两份独立浏览器配置通过 v2 治理目录共享状态路线', () => {
  test.describe.configure({ mode: 'serial' });
  test.use({ showSharingPrompt: true });
  const host = 'portal.example.test';
  const base = 'https://' + host;
  const unchangedGoal = '把紧凑视图打开，然后收起外观偏好';
  let directory: ReturnType<typeof createApp>;
  let dirGov: ReturnType<typeof createInMemoryGovernance>;
  let sharedId: string;
  const catalog = () => directory.inject({ url: governedCatalogPath, query: { site: host } });
  test.beforeAll(() => {
    dirGov = createInMemoryGovernance();
    directory = createApp(undefined, undefined, undefined, dirGov.service);
  });
  test.afterAll(async () => { await directory.close(); });

  async function prepareRoute(panel: Page, calls: GuideRequest[], posted?: unknown[], reportedOutcomes?: unknown[]) {
    await connectV2Directory(panel, directory, (method, pathname, body) => {
      if (method === 'POST' && pathname === governedCandidatesPath) posted?.push(body);
      if (method === 'POST' && pathname === governedOutcomesPath) reportedOutcomes?.push(body);
    });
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
      await expect(target).toHaveClass(/driver-active-element/);
      if (path === '/scroll' && target === toggle) await expect(toggle.locator('..')).toHaveCSS('overflow-y', 'auto');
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

  test('A 核验操作结果后自动提交候选步骤，不上传网页地址和目标', async ({ extension: { panel, activate } }) => {
    await panel.getByRole('button', { name: '开启经验共享' }).click();
    const calls: GuideRequest[] = [];
    const posted: unknown[] = [];
    const closeMock = await prepareRoute(panel, calls, posted);
    try {
      await followRoute(panel, activate, '/preferences-a', '开启紧凑视图，然后收起偏好设置');
      expect(calls).toHaveLength(4);
      await expect.poll(() => dirGov.listCandidates(directory, host)).toMatchObject([{
        status: 'pending',
        entry: {
          kind: 'interaction', site: host, steps: [
            { field: 'expanded', before: false, after: true },
            { field: 'checked', before: false, after: true },
            { field: 'expanded', before: true, after: false },
          ],
        },
      }]);
      await dirGov.approveAndPublishAll(directory, host);
      sharedId = (await catalog()).json().entries[0].id;
      expect(posted).toEqual([{ kind: 'interaction', site: host, steps: expect.any(Array) }]);
      expect(JSON.stringify(posted)).not.toMatch(/preferences-a|开启紧凑视图|pageKey|aliases|goal/);
    } finally { await closeMock(); }
  });

  test('B 在另一页复用路线，范围变更则回退，后续步骤失配不算命中', async ({ extension: { panel, activate } }) => {
    await panel.getByRole('button', { name: '开启经验共享' }).click();
    const calls: GuideRequest[] = [];
    const reportedOutcomes: unknown[] = [];
    const closeMock = await prepareRoute(panel, calls, undefined, reportedOutcomes);
    try {
      const goal = '换成紧凑视图，再关上偏好面板';
      await followRoute(panel, activate, '/preferences-b', goal);
      expect(calls).toHaveLength(2);
      expect(calls[0].reads.some(read => read.interaction)).toBe(true);
      const outcome = (result: 'matched' | 'mismatch') => expect.objectContaining({ id: sharedId, outcome: result });
      await expect.poll(() => reportedOutcomes).toEqual([outcome('matched')]);
      await expect.poll(() => dirGov.outcomesFor(host).get(sharedId)).toEqual({ matched: 1, mismatch: 0 });
      expect((await catalog()).json().entries).toMatchObject([{ id: sharedId }]);

      const stopGoal = '开紧凑显示并合上设置';
      const stopped = await startRoute(panel, activate, '/stopped', stopGoal);
      await expect(stopped.locator('#toggle')).toHaveClass(/driver-active-element/);
      await panel.getByRole('button', { name: '停止', exact: true }).click();
      await expect(panel.getByRole('status')).toHaveText('已停止引导。');
      expect(reportedOutcomes).toEqual([outcome('matched')]);
      expect(dirGov.outcomesFor(host).get(sharedId)).toEqual({ matched: 1, mismatch: 0 });
      await stopped.close();

      const noEffect = await startRoute(panel, activate, '/no-effect', unchangedGoal);
      await expect(noEffect.locator('#toggle')).toHaveClass(/driver-active-element/);
      await noEffect.locator('#toggle').click();
      await expect(panel.getByRole('status')).toHaveText('设置面板未展开。');
      await expect.poll(() => dirGov.outcomesFor(host).get(sharedId)).toEqual({ matched: 1, mismatch: 1 });
      await noEffect.close();

      calls.length = 0;
      await followRoute(panel, activate, '/changed', '开启这个页面的紧凑视图，完成后关闭设置');
      expect(calls).toHaveLength(4);
      expect(calls[0].reads.some(read => read.interaction)).toBe(false);

      calls.length = 0;
      const changedGoal = '启用紧凑视图后合上设置面板';
      await followRoute(panel, activate, '/changed-later', changedGoal);
      expect(calls).toHaveLength(4);
      await expect.poll(() => reportedOutcomes).toEqual([outcome('matched'), outcome('mismatch'), outcome('mismatch')]);
      await expect.poll(() => dirGov.outcomesFor(host).get(sharedId)).toEqual({ matched: 1, mismatch: 2 });
    } finally { await closeMock(); }
  });

  test('已采用的路线接续屏外和稍后渲染的控件', async ({ extension: { panel, activate } }) => {
    await panel.getByRole('button', { name: '开启经验共享' }).click();
    const calls: GuideRequest[] = [];
    const reportedOutcomes: unknown[] = [];
    const closeMock = await prepareRoute(panel, calls, undefined, reportedOutcomes);
    try {
      for (const [path, goal] of [
        ['/scroll', '打开紧凑视图，再合上偏好设置'],
        ['/delay', '开启紧凑视图，再收起设置面板'],
      ]) {
        calls.length = 0;
        await followRoute(panel, activate, path, goal);
        expect(calls).toHaveLength(2);
        expect(calls[0].reads.some(read => read.interaction)).toBe(true);
        await expect.poll(() => reportedOutcomes.at(-1)).toMatchObject({ id: sharedId, outcome: 'matched' });
        reportedOutcomes.length = 0;
      }
    } finally { await closeMock(); }
  });

  test('本机相似路线和共享分支共用起点，按本次目标选择', async ({ extension: { panel, activate } }) => {
    await panel.getByRole('button', { name: '开启经验共享' }).click();
    const calls: GuideRequest[] = [];
    const reportedOutcomes: unknown[] = [];
    const closeMock = await prepareRoute(panel, calls, undefined, reportedOutcomes);
    const shared = (await catalog()).json().entries as SharedInteraction[];
    const compact = shared.find(entry => entry.id === sharedId)!;
    const dense = { kind: 'interaction' as const, site: host, steps: compact.steps.map(step => step.control.label === 'Compact view'
      ? { ...step, control: { ...step.control, label: 'Dense view' } } : step) };
    const denseId = await dirGov.submitAndPublish(directory, dense);
    try {
      await setSharedExperience(panel, false);
      await followRoute(panel, activate, '/branches', '开启紧凑视图并关闭偏好', 'Compact view');
      expect(calls).toHaveLength(4);
      await expect.poll(() => panel.evaluate(async () => {
        const storageKey = 'guide-experience-map-v2';
        return (await Reflect.get(globalThis, 'chrome').storage.local.get(storageKey))[storageKey]?.interactions?.length;
      })).toBe(1);
      await setSharedExperience(panel, true);

      calls.length = 0;
      const goal = '开启密集视图，再关闭偏好';
      await followRoute(panel, activate, '/branches', goal, 'Dense view');
      expect(calls).toHaveLength(2);
      const routes = calls[0].reads.filter(read => read.interaction);
      expect(routes.map(read => read.interaction?.steps[1].control.label)).toEqual(['Compact view', 'Dense view']);
      expect(new Set(routes.map(read => read.query.type === 'inspect' && read.query.id)).size).toBe(1);
      await expect.poll(() => reportedOutcomes).toEqual([expect.objectContaining({ id: denseId, outcome: 'matched' })]);
    } finally { await closeMock(); }
  });

  test('三十条路线共用入口时，排在目录末尾的目标路线也能进入候选', async ({ extension: { panel, activate } }) => {
    await panel.getByRole('button', { name: '开启经验共享' }).click();
    const calls: GuideRequest[] = [];
    const reportedOutcomes: unknown[] = [];
    const closeMock = await prepareRoute(panel, calls, undefined, reportedOutcomes);
    try {
      const shared = (await catalog()).json().entries as SharedInteraction[];
      const compact = shared.find(entry => entry.id === sharedId)!;
      // 停用先前的测试条目，腾出完整的 30 条活跃配额。
      await dirGov.pauseAllActive(directory, host);
      async function saveVariant(label: string) {
        const steps = compact.steps.map(step => step.control.label === 'Compact view'
          ? { ...step, control: { ...step.control, label } } : step);
        return dirGov.submitAndPublish(directory, { kind: 'interaction', site: host, steps });
      }
      const focusId = await saveVariant(focusOption);
      // 后续发布的新条目会排在快照最前，使 focusId 自然落到第 30 位。
      for (let index = 1; index < 30; index++) await saveVariant(`Preset option ${index}`);
      const entries = (await catalog()).json().entries as SharedInteraction[];
      expect(entries).toHaveLength(30);
      expect(entries.at(-1)?.id).toBe(focusId);

      await followRoute(panel, activate, '/catalog', focusGoal, focusOption);
      expect(calls).toHaveLength(2);
      expect(calls[0].reads.flatMap(read => read.interaction ? [read.interaction.steps[1].control.label] : []))
        .toEqual([focusOption, ...entries.slice(0, 2).map(entry => entry.steps[1].control.label)]);
      await expect.poll(() => reportedOutcomes).toEqual([expect.objectContaining({ id: focusId, outcome: 'matched' })]);
    } finally { await closeMock(); }
  });
});
