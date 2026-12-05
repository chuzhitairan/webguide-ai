import { expect, mockModel, test } from './fixtures.js';
import { trialRecordUrl } from '../../apps/api/src/trial-record.js';

test('本机引导历史默认关闭，开启后可查看已核对与未知的结果，并持久删除', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/appearance';
  const token = 'history-test-key';
  const completedGoal = '把正文字号调成大号';
  const blockedGoal = '找到正文字体设置';
  const context = panel.context();
  let trialUploads = 0;
  await context.route(trialRecordUrl, route => { trialUploads++; return route.abort(); });
  const closeMock = await mockModel(panel, token, async input => {
    if (input.goal !== completedGoal) return { kind: 'blocked', instruction: '当前页找不到正文字体设置。' };
    const large = input.page.nodes.find(node => node.label === 'Large')!;
    const requirements = [{ quote: completedGoal, result: '正文字号已调成大号', source: 'page' }];
    return large.checked ? { kind: 'keep', requirements, proofs: [{ index: 0, checks: [{ id: large.id, field: 'checked', equals: true }] }] }
      : { kind: 'highlight', requirements, targetId: large.id, instruction: '选择 Large。' };
  });
  try {
    await context.route(url, route => route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><main><label><input type="radio" name="size" checked>Standard</label>'
        + '<label><input type="radio" name="size">Large</label></main>' }));
    const site = await context.newPage();
    await site.goto(url);
    await site.bringToFront();
    await activate(site);
    await panel.getByLabel('模型 API 密钥').fill(token);

    const history = panel.locator('.guide-history');
    const list = history.getByRole('list', { name: '引导记录' });
    async function start(goal: string) {
      await site.bringToFront();
      await panel.getByLabel('我想做什么').fill(goal);
      await panel.locator('.task-form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    }
    await panel.getByText('本机引导历史', { exact: true }).click();
    const consent = history.getByLabel('开启本机记录');
    await expect(consent).toBeEnabled();
    await expect(consent).not.toBeChecked();
    await start('不保存的任务');
    await expect(panel.getByRole('status')).toHaveText('当前页找不到正文字体设置。');
    await panel.getByRole('button', { name: '停止', exact: true }).click();
    await expect(panel.getByRole('status')).toHaveText('已停止引导。');
    await expect(history.getByText('还没有本机引导记录。')).toBeVisible();

    await consent.click();
    await expect(consent).toBeChecked();
    await start(completedGoal);
    await expect(panel.getByRole('status')).toHaveText('选择 Large。');
    await site.getByText('Large', { exact: true }).click();
    await expect(panel.getByRole('status')).toHaveText('已完成。正文字号已调成大号。');
    await expect(list.getByText(completedGoal, { exact: false })).toBeVisible();

    await start(blockedGoal);
    await expect(panel.getByRole('status')).toHaveText('当前页找不到正文字体设置。');
    await expect(list.getByText(blockedGoal, { exact: false })).toHaveCount(0);
    await panel.getByRole('button', { name: '停止', exact: true }).click();
    await expect(list.getByText(blockedGoal, { exact: false })).toBeVisible();

    await panel.reload();
    await panel.getByText('本机引导历史', { exact: true }).click();
    await expect(consent).toBeChecked();
    const completed = list.locator(':scope > li').filter({ hasText: completedGoal });
    await completed.locator('summary').click();
    await expect(completed.getByText('网页已核对')).toBeVisible();
    await expect(completed.getByText('提示 · 选择 Large。')).toBeVisible();
    await expect(completed.getByText('点击 · Large')).toBeVisible();
    const blocked = list.locator(':scope > li').filter({ hasText: blockedGoal });
    await blocked.locator('summary').click();
    await expect(blocked.getByText('结果未知')).toBeVisible();
    await expect(blocked.getByText('当前页找不到正文字体设置。')).toBeVisible();
    await completed.getByRole('button', { name: '删除记录' }).click();
    await completed.getByRole('button', { name: '确认删除' }).click();
    await expect(completed).toHaveCount(0);
    await panel.reload();
    await panel.getByText('本机引导历史', { exact: true }).click();
    await expect(blocked).toBeVisible();
    await expect(completed).toHaveCount(0);
    expect(trialUploads).toBe(0);
  } finally {
    await closeMock();
  }
});
