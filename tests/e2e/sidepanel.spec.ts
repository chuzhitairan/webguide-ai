import { expect, mockModel, test } from './fixtures.js';
import { trialRecordUrl } from '../../apps/api/src/trial-record.js';
import type { TrialRecord, TrialSnapshot } from '../../apps/api/src/trial-record.js';

test.use({ showTrialConsent: true });

test('生产扩展启动后台并加载侧栏页面', async ({ extension: { panel } }) => {
  await expect(panel.getByRole('dialog', { name: '分享试用记录' })).toBeVisible();
  await panel.getByRole('button', { name: '暂不开启' }).click();
  await expect(panel.getByRole('heading', { name: 'WebGuide AI' })).toBeVisible();
  await expect(panel.getByLabel('我想做什么')).toBeVisible();
});

test('组员核对并提交试用记录，网络重试沿用编号', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/export?project=private';
  const modelKey = 'test-model-key';
  const goal = '打开私有项目的导出设置';
  const records: TrialRecord[] = [];
  const context = panel.context();
  await panel.getByRole('button', { name: '暂不开启' }).click();
  await context.route(trialRecordUrl, async route => {
    expect(await route.request().headerValue('authorization')).toBeFalsy();
    const record = route.request().postDataJSON() as TrialRecord;
    records.push(record);
    if (records.length === 1) return route.abort('failed');
    return route.fulfill({ status: 201, json: { id: record.id } });
  });
  const closeMock = await mockModel(panel, modelKey, async () => ({ kind: 'blocked', instruction: '未找到导出设置。' }));
  try {
    await context.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main><button>Layout</button></main>' }));
    const page = await context.newPage();
    await page.goto(url);
    await page.bringToFront();
    await activate(page);
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(modelKey);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(panel.getByRole('status')).toHaveText('未找到导出设置。');
    await panel.getByRole('button', { name: '记录本次试用' }).click();
    const form = panel.getByRole('region', { name: '试用记录' });
    await expect(form.getByLabel('要分享的任务')).toHaveValue(goal);
    await expect(form.getByLabel('起始站点域名（可留空）')).toHaveValue('workspace.example');
    await form.getByLabel('要分享的任务').fill('查看导出设置');
    await form.getByLabel('实际结果').selectOption('blocked');
    await form.getByLabel('卡点或反馈（可留空）').fill('没找到导出面板');
    expect(records).toHaveLength(0);
    const submit = form.getByRole('button', { name: '提交试用记录' });
    await submit.click();
    await expect(form.getByRole('status')).toHaveText('暂未收到提交确认。可以再试一次。');
    await submit.click();
    await expect(form.getByRole('status')).toHaveText('试用记录已提交。');
    expect(records).toHaveLength(2);
    expect(records[0]).toEqual({ id: records[1].id, goal: '查看导出设置', site: 'workspace.example', outcome: 'blocked',
      guideStage: 'paused', modelCalls: 1, experienceEnabled: false, feedback: '没找到导出面板' });
    expect(records[1]).toEqual(records[0]);
  } finally {
    await closeMock();
  }
});

test('开启一次后后台自动记录进度，关闭后开始的新任务不再上传', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/export?project=private';
  const modelKey = 'test-model-key';
  const snapshots: TrialSnapshot[] = [];
  const context = panel.context();
  await context.route(trialRecordUrl, async route => {
    expect(await route.request().headerValue('authorization')).toBeFalsy();
    const snapshot = route.request().postDataJSON() as TrialSnapshot;
    expect(snapshot).toEqual({ kind: 'snapshot', id: expect.any(String), revision: expect.any(Number),
      site: 'workspace.example', guideStage: expect.any(String), modelCalls: expect.any(Number), experienceEnabled: false,
      goal: '打开私有项目的导出设置', events: expect.any(Array) });
    snapshots.push(snapshot);
    await route.fulfill({ json: { id: snapshot.id } });
  });
  const consent = panel.getByRole('button', { name: '同意并开启' });
  await expect(consent).toBeDisabled();
  await panel.getByLabel('我同意自动分享上述试用记录').check();
  await consent.click();
  await expect(panel.getByText('组内试用 · 自动记录已开启')).toBeVisible();
  await panel.getByText('组内试用 · 自动记录已开启').click();
  const closeMock = await mockModel(panel, modelKey, async () => ({ kind: 'blocked', instruction: '未找到导出设置。' }));
  try {
    await context.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main><button>Layout</button></main>' }));
    const page = await context.newPage();
    await page.goto(url);
    await page.bringToFront();
    await activate(page);
    await panel.getByLabel('我想做什么').fill('打开私有项目的导出设置');
    await panel.getByLabel('模型 API 密钥').fill(modelKey);
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(panel.getByRole('status')).toHaveText('未找到导出设置。');
    await expect(panel.getByText('最新进度已自动记录。')).toBeVisible();
    expect(snapshots).toEqual(expect.arrayContaining([
      expect.objectContaining({ guideStage: 'reading' }), expect.objectContaining({ guideStage: 'paused', modelCalls: 1 }),
    ]));
    expect(new Set(snapshots.map(snapshot => snapshot.id)).size).toBe(1);
    const latest = snapshots.reduce((a, b) => a.revision > b.revision ? a : b);
    expect(latest.events).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'model', detail: expect.stringContaining('Layout') }),
      expect.objectContaining({ kind: 'stage', detail: '未找到导出设置。' })]));
    const uploaded = snapshots.length;
    await panel.getByRole('button', { name: '关闭自动记录' }).click();
    await expect(panel.getByText('组内试用 · 开启自动记录')).toBeVisible();
    await panel.getByLabel('我想做什么').fill('查找另一个导出入口');
    await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(panel.getByRole('status')).toHaveText('未找到导出设置。');
    expect(snapshots).toHaveLength(uploaded);
  } finally {
    await closeMock();
  }
});
