import { expect, mockModel, test } from './fixtures.js';
import { trialRecordUrl } from '../../apps/api/src/trial-record.js';
import type { TrialRecord } from '../../apps/api/src/trial-record.js';

test('生产扩展启动后台并加载侧栏页面', async ({ extension: { panel } }) => {
  await expect(panel.getByRole('heading', { name: 'WebGuide AI' })).toBeVisible();
  await expect(panel.getByLabel('我想做什么')).toBeVisible();
});

test('组员核对并提交试用记录，网络重试沿用编号', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/export?project=private';
  const modelKey = 'test-model-key';
  const trialCode = 'trial-code-in-browser-test';
  const goal = '打开私有项目的导出设置';
  const records: TrialRecord[] = [];
  const context = panel.context();
  await context.route(trialRecordUrl, async route => {
    expect(await route.request().headerValue('authorization')).toBe('Bearer ' + trialCode);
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
    await form.getByLabel('组内试用码').fill(trialCode);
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
