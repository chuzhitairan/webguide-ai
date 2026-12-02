import { expect, mockModel, test } from './fixtures.js';

test.use({ launchInDock: true });

test('拖动悬浮球会贴边而不误展开，卡片沿用位置，刷新后仍记得', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/dock-drag';
  const context = panel.context();
  await context.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main>练习页面</main>' }));
  const page = await context.newPage();
  await page.setViewportSize({ width: 900, height: 640 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(url);
  await page.bringToFront();
  await activate(page);
  const host = page.locator('webguide-dock');
  const card = page.frameLocator('webguide-dock iframe');
  const ball = page.getByRole('button', { name: '展开 WebGuide AI' });
  await card.getByRole('button', { name: '暂不开启' }).click();
  await card.getByLabel('我想做什么').fill('草稿仍会保留');
  await card.getByRole('button', { name: '收起卡片' }).click();
  await expect(ball).toBeVisible();
  await expect(host.locator('.morph')).toBeHidden();

  const start = (await ball.boundingBox())!;
  await page.mouse.move(start.x + 21, start.y + 21);
  await page.mouse.down();
  await page.mouse.move(150, 255, { steps: 9 });
  await expect(host).toHaveCSS('left', '129px');
  await page.mouse.up();
  await expect(host).toHaveCSS('left', '12px');
  await expect(host).toHaveCSS('top', '234px');
  await expect(host.locator('iframe')).toBeHidden();
  await ball.press('ArrowDown');
  await expect(host).toHaveCSS('top', '282px');
  await ball.press('Enter');
  await expect(card.getByLabel('我想做什么')).toHaveValue('草稿仍会保留');
  await expect(host).toHaveCSS('left', '12px');
  await expect(host.locator('.morph')).toBeHidden();

  await page.goto(url);
  await activate(page);
  await card.getByRole('button', { name: '收起卡片' }).click();
  await expect(host).toHaveCSS('left', '12px');
  await expect(host).toHaveCSS('top', '282px');
  await page.setViewportSize({ width: 300, height: 360 });
  await expect.poll(async () => (await ball.boundingBox())?.y).toBeCloseTo(150.3, 0);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const touch = await context.newCDPSession(page);
  const beforeTouch = (await ball.boundingBox())!;
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: beforeTouch.x + 21, y: beforeTouch.y + 21 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 245, y: 198 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(host).toHaveCSS('left', '246px');
  await expect(host.locator('iframe')).toBeHidden();
  await expect.poll(() => host.evaluate(element => element.getAnimations().length)).toBe(0);
  const morph = host.locator('.morph');
  await morph.evaluate(layer => {
    // 定格展开的中间一帧，检查轮廓实际在变形。
    const pause = new MutationObserver(() => {
      const animation = layer.getAnimations()[0];
      if (!animation) return;
      animation.pause();
      animation.currentTime = 110;
      pause.disconnect();
    });
    pause.observe(layer, { attributeFilter: ['hidden'] });
  });
  const afterTouch = (await ball.boundingBox())!;
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: afterTouch.x + 21, y: afterTouch.y + 21 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(morph).toBeVisible();
  expect(await morph.evaluate(layer => getComputedStyle(layer).clipPath)).toContain('inset(');
  await morph.evaluate(layer => layer.getAnimations()[0]?.finish());
  await expect(morph).toBeHidden();
  expect((await host.boundingBox())?.width).toBeLessThanOrEqual(276);
});

test('从工具栏打开卡片，收起后继续，查看结果再开始下一项', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/dock';
  const goal = '找到布局菜单里的导出按钮';
  const token = 'test-model-key-for-dock';
  const context = panel.context();
  await context.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main>'
    + '<button style="position:fixed;right:24px;bottom:24px" onclick="document.querySelector(\'button[hidden]\').hidden = false">Layout</button>'
    + '<button hidden>Export</button></main>' }));
  const page = await context.newPage();
  await page.goto(url);
  await page.bringToFront();
  const width = await page.evaluate(() => innerWidth);
  await activate(page);
  const host = page.locator('webguide-dock');
  const card = page.frameLocator('webguide-dock iframe');
  const ball = page.getByRole('button', { name: '展开 WebGuide AI' });
  await card.getByRole('button', { name: '暂不开启' }).click();
  expect(await page.evaluate(() => innerWidth)).toBe(width);
  expect((await host.boundingBox())?.width).toBeLessThanOrEqual(330);
  await expect(card.getByRole('status')).toHaveCount(0);

  const closeMock = await mockModel(page, token, async input => {
    expect(input.page.nodes.some(node => node.label.includes('开始引导'))).toBe(false);
    const target = input.page.nodes.find(node => node.label === 'Export');
    if (target) return { kind: 'point', targetId: target.id,
      requirements: [{ quote: goal, result: '找到导出按钮', source: 'point' }] };
    const layout = input.page.nodes.find(node => node.label === 'Layout');
    return { kind: 'highlight', targetId: layout?.id, instruction: '打开 Layout 菜单。' };
  }, undefined, false, undefined, card);
  try {
    await card.getByLabel('我想做什么').fill(goal);
    await card.getByLabel('模型 API 密钥').fill(token);
    await card.getByRole('button', { name: '收起卡片' }).click();
    await expect(host.locator('iframe')).toBeHidden();
    await expect(ball).toBeVisible();
    const ballBounds = await ball.boundingBox();
    expect(ballBounds?.width).toBe(42);
    expect(ballBounds?.height).toBe(42);
    await ball.click();
    await expect(card.getByLabel('我想做什么')).toHaveValue(goal);
    await expect(card.getByLabel('模型 API 密钥')).toHaveValue(token);
    await card.getByRole('button', { name: '开始引导' }).click();
    const compact = page.getByRole('group', { name: 'WebGuide AI 引导状态' });
    await expect(compact.getByRole('status')).toHaveText('等你操作');
    await expect(host.locator('iframe')).toBeHidden();
    await expect(ball).toBeHidden();
    const target = page.getByRole('button', { name: 'Layout' });
    // 目标就在默认停靠角，状态条给它留出点击空间。
    await expect.poll(async () => {
      const [bar, button] = await Promise.all([compact.boundingBox(), target.boundingBox()]);
      return Boolean(bar && button && (bar.x + bar.width <= button.x || button.x + button.width <= bar.x
        || bar.y + bar.height <= button.y || button.y + button.height <= bar.y));
    }).toBe(true);
    await target.click();
    await expect(compact.getByRole('status')).toHaveText('已完成');
    await compact.getByRole('button', { name: '查看结果' }).click();
    await expect(card.getByRole('status')).toHaveText('已完成。找到导出按钮。');
    await expect(card.getByLabel('我想做什么')).toHaveCount(0);
    await card.getByRole('button', { name: '记录本次试用' }).click();
    await expect(card.getByRole('region', { name: '试用记录' })).toBeVisible();
    await card.getByRole('button', { name: '取消' }).click();
    await card.getByRole('button', { name: '新任务' }).click();
    await expect(card.getByLabel('我想做什么')).toHaveValue('');
    await expect(card.getByRole('button', { name: '开始引导' })).toBeDisabled();
    await card.getByLabel('我想做什么').press('Escape');
    await expect(ball).toBeVisible();
    expect(await page.evaluate(() => innerWidth)).toBe(width);
  } finally {
    await closeMock();
  }
});

test('状态条沿用原任务换页，在新页面展开并回答追问', async ({ extension: { panel, activate } }) => {
  const origin = 'https://workspace.example';
  const token = 'test-model-key-for-navigation';
  const goal = '找到报告的导出入口';
  const context = panel.context();
  await context.route(origin + '/**', route => route.fulfill({ contentType: 'text/html',
    body: route.request().url().endsWith('/reports') ? '<!doctype html><main><a href="/report">Open report</a></main>'
      : '<!doctype html><main><button>Export</button></main>' }));
  const page = await context.newPage();
  await page.goto(origin + '/reports');
  await page.bringToFront();
  await activate(page);
  const card = page.frameLocator('webguide-dock iframe');
  await card.getByRole('button', { name: '暂不开启' }).click();
  const closeMock = await mockModel(page, token, async input => {
    const link = input.page.nodes.find(node => node.label === 'Open report');
    if (link) return { kind: 'highlight', targetId: link.id, instruction: '打开报告。' };
    if (!input.userAnswer) return { kind: 'ask', instruction: '你要导出当前报告吗？' };
    const target = input.page.nodes.find(node => node.label === 'Export');
    return { kind: 'point', targetId: target?.id,
      requirements: [{ quote: goal, result: '找到报告的导出入口', source: 'point' }] };
  }, undefined, false, undefined, card);
  try {
    await card.getByLabel('我想做什么').fill(goal);
    await card.getByLabel('模型 API 密钥').fill(token);
    await card.getByRole('button', { name: '开始引导' }).click();
    await expect(page.locator('webguide-dock iframe')).toBeHidden();
    await page.getByRole('link', { name: 'Open report' }).click();
    await expect(page).toHaveURL(origin + '/report');
    const compact = page.getByRole('group', { name: 'WebGuide AI 引导状态' });
    await expect(compact.getByRole('status')).toHaveText('待补充');
    await compact.getByRole('button', { name: '补充' }).click();
    await expect(card.getByRole('heading', { name: goal })).toBeVisible();
    await card.getByLabel('补充说明').fill('是的，导出当前报告');
    await card.getByRole('button', { name: '回答并继续' }).click();
    await expect(card.getByRole('status')).toHaveText('已完成。找到报告的导出入口。');
  } finally {
    await closeMock();
  }
});

test('进行中的引导手动收成悬浮球，换页后仍能展开同一任务', async ({ extension: { panel, activate } }) => {
  const origin = 'https://workspace.example';
  const token = 'test-model-key-for-fold';
  const goal = '找到报告的导出入口';
  const context = panel.context();
  await context.route(origin + '/**', route => route.fulfill({ contentType: 'text/html',
    body: route.request().url().endsWith('/reports') ? '<!doctype html><main><a href="/report">Open report</a></main>'
      : '<!doctype html><main><button>Export</button></main>' }));
  const page = await context.newPage();
  await page.goto(origin + '/reports');
  await page.bringToFront();
  await activate(page);
  const card = page.frameLocator('webguide-dock iframe');
  const compact = page.getByRole('group', { name: 'WebGuide AI 引导状态' });
  const ball = page.getByRole('button', { name: '展开 WebGuide AI' });
  await card.getByRole('button', { name: '暂不开启' }).click();
  const closeMock = await mockModel(page, token, async input => {
    const link = input.page.nodes.find(node => node.label === 'Open report');
    return link ? { kind: 'highlight', targetId: link.id, instruction: '打开报告。' }
      : { kind: 'ask', instruction: '你要导出当前报告吗？' };
  }, undefined, false, undefined, card);
  try {
    await card.getByLabel('我想做什么').fill(goal);
    await card.getByLabel('模型 API 密钥').fill(token);
    await card.getByRole('button', { name: '开始引导' }).click();
    await compact.getByRole('button', { name: '展开' }).click();
    await card.getByRole('button', { name: '收起卡片' }).click();
    await expect(ball).toBeVisible();
    await expect(compact).toBeHidden();
    await page.getByRole('link', { name: 'Open report' }).click();
    await expect(page).toHaveURL(origin + '/report');
    await ball.click();
    await expect(card.getByRole('heading', { name: goal })).toBeVisible();
    await expect(card.getByLabel('补充说明')).toBeVisible();
  } finally {
    await closeMock();
  }
});

test('网页内的卡片未能加载时可以打开 WebGuide 小窗口', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/no-frames';
  const context = panel.context();
  await context.route(url, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><main>Example</main><script>
    new MutationObserver(() => {
      const frame = document.querySelector('webguide-dock')?.shadowRoot?.querySelector('iframe');
      if (frame?.src.startsWith('chrome-extension://')) frame.src = 'about:blank';
    }).observe(document.documentElement, { childList: true, subtree: true });
  </script>` }));
  const page = await context.newPage();
  await page.goto(url);
  await page.bringToFront();
  await activate(page);
  const popupReady = context.waitForEvent('page');
  await page.getByRole('button', { name: '打开小窗口' }).click();
  const popup = await popupReady;
  await expect(popup.getByRole('button', { name: '暂不开启' })).toBeVisible();
  await popup.getByRole('button', { name: '暂不开启' }).click();
  await expect(popup.getByLabel('我想做什么')).toBeVisible();
  await expect(page.locator('webguide-dock')).toBeHidden();

  await popup.getByLabel('我想做什么').fill('保留这段草稿');
  await popup.getByRole('button', { name: '收起卡片' }).click();
  const ball = page.getByRole('button', { name: '展开 WebGuide AI' });
  await expect(ball).toBeVisible();
  await ball.click();
  await expect(ball).toBeHidden();
  await expect(popup.getByLabel('我想做什么')).toHaveValue('保留这段草稿');
});
