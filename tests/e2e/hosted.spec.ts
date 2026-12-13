import { createHash } from 'node:crypto';
import { hostedAuthPath, hostedGuidePath, hostedOrigin } from '@webguide/shared/hosted';
import type { GuideRequest } from '@webguide/shared/guide-protocol';
import { expect, test } from './fixtures.js';

test('邀请制托管登录后用流式判断高亮，退出后界面恢复到未登录', async ({ extension: { panel } }) => {
  const context = panel.context();
  const loginId = 'L'.repeat(43);
  const accessToken = 'S'.repeat(43);
  const authorize = `${hostedOrigin}${hostedAuthPath}/authorize?login=${loginId}`;
  const url = 'https://hosted-guide.example/start';
  let challenge = '';
  let authorized = false;
  let decisions = 0;
  let loggedOut = false;
  await context.route(hostedOrigin + hostedAuthPath + '/begin', route => {
    challenge = route.request().postDataJSON().challenge;
    return route.fulfill({ json: { loginId, authorizeUrl: authorize } });
  });
  await context.route(authorize, route => {
    authorized = true;
    return route.fulfill({ contentType: 'text/html', body: '<p>测试账号已登录。</p>' });
  });
  await context.route(hostedOrigin + hostedAuthPath + '/exchange', route => {
    const input = route.request().postDataJSON();
    expect(input.loginId).toBe(loginId);
    expect(createHash('sha256').update(input.verifier).digest('base64url')).toBe(challenge);
    return authorized ? route.fulfill({ json: { accessToken, expiresAt: Date.now() + 600_000 } }) : route.fulfill({ status: 202 });
  });
  await context.route(hostedOrigin + hostedAuthPath + '/logout', async route => {
    expect(await route.request().headerValue('authorization')).toBe('Bearer ' + accessToken);
    loggedOut = true;
    return route.fulfill({ status: 204 });
  });
  await context.route(url, route => route.fulfill({ contentType: 'text/html', body: '<main><button>Export</button></main>' }));
  await context.route(hostedOrigin + hostedGuidePath, async route => {
    decisions++;
    const { requestId, guide } = route.request().postDataJSON() as { requestId: string; guide: GuideRequest };
    expect(await route.request().headerValue('authorization')).toBe('Bearer ' + accessToken);
    const targetId = guide.page.nodes.find(node => node.label === 'Export')?.id;
    expect(targetId).toBeDefined();
    const events = [{ kind: 'accepted' }, { kind: 'progress', stage: 'fallback' },
      { kind: 'decision', decision: { kind: 'highlight', targetId, instruction: '点击 Export。' } }, { kind: 'done' }];
    return route.fulfill({ contentType: 'text/event-stream', body: events.map((event, index) =>
      `event: ${event.kind}\ndata: ${JSON.stringify({ ...event, requestId, sequence: index + 1 })}\n\n`).join('') });
  });
  const site = await context.newPage();
  await site.goto(url);
  await site.bringToFront();
  await expect(panel.getByLabel('模型服务')).toHaveValue('deepseek');
  await panel.getByLabel('模型服务').selectOption('hosted');
  await expect(panel.getByLabel('模型 API 密钥')).toHaveCount(0);
  await panel.getByLabel('我想做什么').fill('找到 Export 按钮');
  await expect(panel.getByRole('button', { name: '开始引导' })).toBeDisabled();
  await panel.getByRole('button', { name: '用 GitHub 登录' }).click();
  await expect.poll(() => authorized).toBe(true);
  await expect(panel.getByText('托管已登录')).toBeVisible();
  await site.bringToFront();
  await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
  await expect(panel.getByRole('status')).toHaveText('点击 Export。');
  expect(decisions).toBeGreaterThan(0);
  await panel.getByRole('button', { name: '退出托管' }).click();
  await expect(panel.getByRole('button', { name: '用 GitHub 登录' })).toBeVisible();
  expect(loggedOut).toBe(true);
});
