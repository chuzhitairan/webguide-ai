import { expect, mockModel, test } from './fixtures.js';
import { trialRecordUrl } from '../../apps/api/src/legacy/trial-record.js';

test.use({ showSharingPrompt: true });

test('首次选择经验共享之后可重开卡片或修改设置', async ({ extension: { panel } }) => {
  const sharing = panel.getByRole('dialog', { name: '共享导航经验' });
  await expect(sharing).toBeVisible();
  await sharing.getByRole('button', { name: '暂不开启' }).click();
  await expect(sharing).toBeHidden();
  await panel.reload();
  await expect(panel.getByRole('heading', { name: 'WebGuide AI' })).toBeVisible();
  await expect(panel.getByLabel('我想做什么')).toBeVisible();
  await expect(sharing).toBeHidden();
  await panel.getByText('经验共享', { exact: true }).click();
  await expect(panel.getByText('已关闭。引导时使用本机经验。')).toBeVisible();
  await panel.getByRole('button', { name: '管理经验共享' }).click();
  await sharing.getByRole('button', { name: '开启经验共享' }).click();
  await expect(panel.getByText('已开启。引导时会使用并贡献共享经验。')).toBeVisible();
  await panel.getByRole('button', { name: '使用指南' }).click();
  const guide = panel.getByRole('dialog', { name: '使用指南' });
  await expect(guide).toBeVisible();
  await guide.getByRole('button', { name: '返回引导' }).click();
  await expect(guide).toBeHidden();
});

test('沿用旧版共享选择，正常引导时不再发送试用记录', async ({ extension: { panel, activate } }) => {
  await panel.evaluate(async () => {
    await Reflect.get(globalThis, 'chrome').storage.local.set({
      'guide-shared-lookups-enabled': true,
      'webguide-trial-consent': true,
    });
  });
  await panel.reload();
  const summary = panel.getByText('经验共享', { exact: true });
  await summary.click();
  await expect(panel.getByText('已开启。引导时会使用并贡献共享经验。')).toBeVisible();
  const context = panel.context();
  const legacyRequests: string[] = [];
  await context.route(trialRecordUrl, route => {
    legacyRequests.push(route.request().method());
    return route.abort();
  });
  const url = 'https://workspace.example/export';
  const modelKey = 'model-key-for-sharing-test';
  const closeMock = await mockModel(panel, modelKey, async () => ({ kind: 'blocked', instruction: '未找到导出设置。' }));
  try {
    await context.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main><button>Layout</button></main>' }));
    const site = await context.newPage();
    await site.goto(url);
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('我想做什么').fill('打开导出设置');
    await panel.getByLabel('模型 API 密钥').fill(modelKey);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(panel.getByRole('status')).toHaveText('未找到导出设置。');
    await panel.getByRole('button', { name: '停止', exact: true }).click();
    await expect(panel.getByRole('status')).toHaveText('已停止引导。');
    await expect(panel.getByText(/组内试用|试用记录/)).toHaveCount(0);
    expect(legacyRequests).toEqual([]);
  } finally {
    await closeMock();
  }
});

test('收起并关闭侧栏页面后，网页状态球仍跟随同一次引导', async ({ extension: { panel, activate } }) => {
  await panel.getByRole('button', { name: '暂不开启' }).click();
  const url = 'https://workspace.example/compact';
  const token = 'model-key-for-compact-test';
  const goal = '打开布局菜单并找到导出设置';
  let modelCalls = 0;
  const closeMock = await mockModel(panel, token, async input => {
    modelCalls++;
    expect(input.goal).toBe(goal);
    expect(input.page.nodes.some(node => node.label === '展开' || node.label === '停止')).toBe(false);
    const target = input.page.nodes.find(node => node.label === 'Layout');
    if (target && input.recentClick?.label !== 'Layout') return { kind: 'highlight', targetId: target.id, instruction: '点击 Layout。' };
    return { kind: 'blocked', instruction: '布局菜单里没有导出设置。' };
  });
  try {
    const context = panel.context();
    await context.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main><button>Layout</button></main>' }));
    const site = await context.newPage();
    await site.goto(url);
    await site.bringToFront();
    await activate(site);
    const panelUrl = panel.url();
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(token);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(panel.getByRole('status')).toHaveText('点击 Layout。');
    await panel.getByRole('button', { name: '收起侧栏' }).evaluate(button => (button as HTMLButtonElement).click());
    const compact = site.getByRole('group', { name: 'WebGuide AI 引导状态' });
    await expect(compact.getByRole('status')).toHaveText('等你操作');
    await panel.goto('about:blank');
    await site.getByRole('button', { name: 'Layout' }).click();
    await expect(compact.getByRole('status')).toHaveText('已暂停');
    expect(modelCalls).toBe(2);
    await compact.getByRole('button', { name: '引导操作' }).click();
    await compact.getByRole('button', { name: '展开' }).click();
    await expect(compact).toHaveCount(0);
    await panel.goto(panelUrl);
    await expect(panel.getByLabel('我想做什么')).toHaveValue(goal);
    await expect(panel.getByRole('status')).toHaveText('布局菜单里没有导出设置。');
    expect(modelCalls).toBe(2);
    await panel.getByRole('button', { name: '收起侧栏' }).evaluate(button => (button as HTMLButtonElement).click());
    await compact.getByRole('button', { name: '引导操作' }).click();
    await compact.getByRole('button', { name: '停止' }).click();
    await expect(compact).toHaveCount(0);
    await expect(panel.getByRole('status')).toHaveText('已停止引导。');
  } finally {
    await closeMock();
  }
});

test('重开设置保留开页选择，引导中可以重新允许打开网页', async ({ extension: { panel } }) => {
  await panel.getByRole('button', { name: '暂不开启' }).click();
  await expect(panel.getByRole('dialog', { name: '共享导航经验' })).toBeHidden();
  const start = 'https://workspace.example/start';
  const destination = 'https://workspace.example/settings';
  const goal = `通过入口打开设置 ${destination}`;
  const key = 'model-key-for-page-permission';
  const context = panel.context();
  await context.route(start, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<main><button>显示入口</button></main>'
    + '<script>document.querySelector("button").onclick = event => { event.target.outerHTML = "<h1>入口已显示</h1>"; };</script>' }));
  await context.route(destination, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<main><h1>设置</h1></main>' }));
  const closeMock = await mockModel(panel, key, async (input, _signal, destinations) => {
    if (input.page.nodes.some(node => node.label === '设置')) return { kind: 'message', instruction: '已到设置页。' };
    const button = input.page.nodes.find(node => node.label === '显示入口');
    if (button) {
      expect(destinations).toEqual([]);
      return { kind: 'highlight', targetId: button.id, instruction: '点击显示入口。' };
    }
    expect(destinations).toContainEqual(expect.objectContaining({ id: 'user-url-1', url: destination }));
    return { kind: 'openPage', destinationId: 'user-url-1',
      requirements: [{ start: null, result: '打开设置页', source: 'arrival' }] };
  });
  try {
    const site = await context.newPage();
    await site.goto(start);
    await site.bringToFront();
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(key);
    await panel.getByText('模型设置', { exact: true }).click();
    const allow = panel.getByLabel('允许引导直接打开网页');
    await allow.uncheck();
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(panel.getByRole('status')).toHaveText('点击显示入口。');

    await panel.reload();
    await panel.getByText('模型设置', { exact: true }).click();
    await expect(allow).not.toBeChecked();
    await allow.check();
    await site.getByRole('button', { name: '显示入口' }).click();
    await expect(site).toHaveURL(destination);
  } finally {
    await closeMock();
  }
});
