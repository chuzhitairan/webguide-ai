import { writeFile } from 'node:fs/promises';
import { hostedGuidePath, hostedOrigin } from '@webguide/shared/hosted';
import { isTraceBatch, traceBatchPath } from '@webguide/shared/navigation-trace';
import type { TraceBatch } from '@webguide/shared/navigation-trace';
import type { GuideRequest } from '@webguide/shared/guide-protocol';
import { expect, test } from './fixtures.js';

test('托管降级后的真实浏览器高亮与 DOM 核验生成可发布的阶段记录', async ({ extension: { panel } }, info) => {
  const context = panel.context();
  const batches: TraceBatch[] = [];
  const accessToken = 'D'.repeat(43);
  const gatewayToken = 'H'.repeat(43);
  const url = 'https://trace-fixture.example/settings';
  const goal = '找到导出设置入口';
  await panel.evaluate(({ accessToken, gatewayToken }) => Reflect.get(globalThis, 'chrome').storage.session.set({
    'webguide-trace-session': { accessToken, expiresAt: Date.now() + 600_000 },
    'webguide-hosted-session': { accessToken: gatewayToken, expiresAt: Date.now() + 600_000 },
  }), { accessToken, gatewayToken });
  await context.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8',
    body: '<main><h1>设置</h1><button id="export">导出设置</button><p>fixture-sensitive-body</p></main>' }));
  await context.route(hostedOrigin + traceBatchPath, async route => {
    expect(await route.request().headerValue('authorization')).toBe('Bearer ' + accessToken);
    const payload: unknown = route.request().postDataJSON();
    if (!isTraceBatch(payload)) throw new Error('扩展发送了无效的诊断结构。');
    expect(JSON.stringify(payload)).not.toContain(goal);
    expect(JSON.stringify(payload)).not.toContain('fixture-sensitive-body');
    batches.push(payload);
    return route.fulfill({ status: 204 });
  });
  await context.route(hostedOrigin + hostedGuidePath, async route => {
    expect(await route.request().headerValue('authorization')).toBe('Bearer ' + gatewayToken);
    const { requestId, guide } = route.request().postDataJSON() as { requestId: string; guide: GuideRequest };
    const target = guide.page.nodes.find(node => node.label === '导出设置' && node.role === 'button')!;
    const events = [{ kind: 'accepted' }, { kind: 'progress', stage: 'model' }, { kind: 'progress', stage: 'fallback' },
      { kind: 'progress', stage: 'checking' }, { kind: 'decision', decision: { kind: 'point', targetId: target.id,
        requirements: [{ quote: goal, source: 'point', result: '找到导出设置入口' }] } }, { kind: 'done' }];
    return route.fulfill({ contentType: 'text/event-stream', body: events.map((event, index) =>
      `data: ${JSON.stringify({ ...event, requestId, sequence: index + 1 })}\n\n`).join('') });
  });
  const site = await context.newPage();
  await site.goto(url);
  await site.bringToFront();
  await panel.getByLabel('模型服务').selectOption('hosted');
  await panel.getByLabel('我想做什么').fill(goal);
  await expect(panel.getByRole('button', { name: '开始引导' })).toBeEnabled();
  await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
  await expect(site.locator('#export')).toHaveClass(/driver-active-element/);
  await expect(panel.getByRole('status')).toContainText('已完成');
  await expect.poll(() => batches.flatMap(batch => batch.events).map(event => `${event.stage}:${event.outcome}`)).toEqual(
    expect.arrayContaining(['observe:ok', 'fallback:ok', 'model:ok', 'verify:ok', 'result:complete']));
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format();
  await writeFile(info.outputPath('trace-batches.json'), JSON.stringify({ source: 'browser-fixture', date, batches }, null, 2));
});
