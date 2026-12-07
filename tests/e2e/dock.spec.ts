import { expect, mockModel, test } from './fixtures.js';

test.use({ launchInDock: true });

test('窗口里的卡片和悬浮球随普通标签切换，关闭后不会重新出现', async ({ extension: { panel, activate } }) => {
  const context = panel.context();
  await context.route('https://workspace.example/tabs/*', route => route.fulfill({ contentType: 'text/html', body: '<main>Workspace</main>' }));
  const first = await context.newPage();
  const second = await context.newPage();
  await first.goto('https://workspace.example/tabs/first');
  await second.goto('https://workspace.example/tabs/second');
  await first.bringToFront();
  await activate(first);
  const firstCard = first.frameLocator('webguide-dock iframe');
  const secondCard = second.frameLocator('webguide-dock iframe');
  await firstCard.getByRole('button', { name: '暂不开启' }).click();

  await second.bringToFront();
  await expect(secondCard.getByLabel('我想做什么')).toBeVisible();
  await secondCard.getByRole('button', { name: '收起卡片' }).click();
  await first.bringToFront();
  await first.getByRole('button', { name: '展开 WebGuide AI' }).click();
  await expect(first.locator('webguide-dock iframe')).toHaveCSS('clip-path', 'none');
  await firstCard.getByRole('button', { name: '更多操作' }).click();
  const close = firstCard.getByRole('button', { name: '关闭 WebGuide AI' });
  await expect(close).toBeVisible();
  await close.click();

  await second.bringToFront();
  await expect(second.locator('webguide-dock')).toBeHidden();
});

test('切到无关标签时保留暂停的任务，可回原页或从当前页开始新任务', async ({ extension: { panel, activate } }) => {
  const context = panel.context();
  await context.route('https://workspace.example/task/*', route => route.fulfill({
    contentType: 'text/html', body: '<main><button>Layout</button></main>',
  }));
  const original = await context.newPage();
  const other = await context.newPage();
  const firstGoal = '找到原页面的布局设置';
  const nextGoal = '找到当前页面的布局设置';
  const token = 'webguide-test-switch-task';
  await original.goto('https://workspace.example/task/original');
  await other.goto('https://workspace.example/task/other');
  await original.bringToFront();
  await activate(original);
  const card = original.frameLocator('webguide-dock iframe');
  const otherCard = other.frameLocator('webguide-dock iframe');
  await card.getByRole('button', { name: '暂不开启' }).click();
  const goals: string[] = [];
  const closeMock = await mockModel(original, token, async input => {
    goals.push(input.goal);
    return { kind: 'highlight', targetId: input.page.nodes.find(node => node.label === 'Layout')?.id, instruction: '打开 Layout。' };
  }, undefined, false, undefined, card);
  try {
    await card.getByLabel('我想做什么').fill(firstGoal);
    await card.getByLabel('模型 API 密钥').fill(token);
    await card.getByRole('button', { name: '开始引导' }).click();
    await expect(original.getByRole('button', { name: '引导操作' })).toBeVisible();

    await other.bringToFront();
    const pausedBall = other.getByRole('button', { name: '展开 WebGuide AI' });
    await expect(pausedBall).toHaveAttribute('data-task-paused', '');
    await pausedBall.click();
    await expect(otherCard.getByText(firstGoal, { exact: true })).toBeVisible();
    await expect(other.locator('.driver-active-element')).toHaveCount(0);
    expect(goals).toEqual([firstGoal]);

    // 暂停的标签没有持续的页面连接，浏览器可以在此时停掉扩展后台。
    const worker = context.serviceWorkers()[0];
    const diagnostics = await context.newPage();
    await diagnostics.goto('chrome://serviceworker-internals/');
    const commands = await context.newCDPSession(diagnostics);
    try {
      const { targetInfos } = await commands.send('Target.getTargets');
      const target = targetInfos.find(info => info.url === worker.url());
      if (!target) throw new Error('找不到扩展后台。');
      await commands.send('Target.closeTarget', { targetId: target.targetId });
      await expect(diagnostics.locator('body')).toContainText('Running Status: STOPPED');
    } finally {
      await commands.detach();
    }
    await other.bringToFront();
    await diagnostics.close();
    await otherCard.getByRole('button', { name: '回到原页继续' }).click();
    await expect(original.getByRole('button', { name: 'Layout' })).toHaveClass(/driver-active-element/);
    await expect(other.locator('webguide-dock')).toBeHidden();

    await other.bringToFront();
    await otherCard.getByRole('button', { name: '在此页开始新任务' }).click();
    await expect(otherCard.getByText(`开始新任务会结束「${firstGoal}」。`)).toBeVisible();
    await otherCard.getByLabel('我想做什么').fill(nextGoal);
    await otherCard.getByRole('button', { name: '开始引导' }).click();
    await expect(other.getByRole('button', { name: 'Layout' })).toHaveClass(/driver-active-element/);
    expect(goals.at(-1)).toBe(nextGoal);
  } finally {
    await closeMock();
  }
});

test('卡片内容就绪后淡入，不显示未就绪的窗口', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/dock-entrance';
  const page = await panel.context().newPage();
  await page.context().route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main>Workspace</main>' }));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(url);
  await page.bringToFront();
  await page.evaluate(() => {
    const detectDock = new MutationObserver(() => {
      const frame = document.querySelector('webguide-dock')?.shadowRoot?.querySelector('iframe');
      if (!frame) return;
      detectDock.disconnect();
      function inspectFrame() {
        if (!frame || !frame.getClientRects().length || getComputedStyle(frame).visibility === 'hidden') return;
        if (!frame.style.height) document.documentElement.dataset.dockFlashed = 'true';
        if (frame.getAnimations().length) document.documentElement.dataset.dockAnimated = 'true';
      }
      new MutationObserver(inspectFrame).observe(frame, { attributes: true });
      inspectFrame();
    });
    detectDock.observe(document.documentElement, { childList: true });
  });
  await activate(page);
  const card = page.frameLocator('webguide-dock iframe');
  await expect(card.getByRole('button', { name: '暂不开启' })).toBeVisible();
  const html = page.locator('html');
  await expect(html).not.toHaveAttribute('data-dock-flashed', 'true');
  await expect(html).toHaveAttribute('data-dock-animated', 'true');
});

test('从窄窗口的卡片打开使用指南，返回后保留目标草稿', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/quick-guide';
  const page = await panel.context().newPage();
  await page.context().route(url, route => route.fulfill({ contentType: 'text/html', body: '<main>Workspace</main>' }));
  await page.setViewportSize({ width: 320, height: 420 });
  await page.goto(url);
  await page.bringToFront();
  await activate(page);

  const card = page.frameLocator('webguide-dock iframe');
  const goal = card.getByLabel('我想做什么');
  const help = card.getByRole('button', { name: '使用指南' });
  const guide = card.getByRole('dialog', { name: '使用指南' });
  const consent = card.getByRole('dialog', { name: '分享试用记录' });
  await consent.getByRole('button', { name: '暂不开启' }).click();
  await expect(consent).toBeHidden();
  await goal.fill('找到这个仓库的 Releases');
  await expect(goal).toHaveValue('找到这个仓库的 Releases');
  await expect(guide).toBeHidden();
  await help.click();
  await expect(guide.getByRole('listitem')).toHaveCount(3);
  await guide.getByRole('button', { name: '返回引导' }).click();
  await expect(goal).toHaveValue('找到这个仓库的 Releases');

  await help.press('Enter');
  await guide.getByRole('button', { name: '返回引导' }).press('Escape');
  await expect(guide).toBeHidden();
  await expect(help).toBeFocused();
  await expect(goal).toBeVisible();
});

test('关闭需要先展开更多操作，收起和拖动球时不会误关', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/close-dock';
  const page = await panel.context().newPage();
  await page.context().route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main>Workspace</main>' }));
  await page.goto(url);
  await page.bringToFront();
  const host = page.locator('webguide-dock');
  const card = host.locator('iframe').contentFrame();
  const more = card.getByRole('button', { name: '更多操作' });
  const close = card.getByRole('button', { name: '关闭 WebGuide AI' });
  await activate(page);
  await card.getByRole('button', { name: '暂不开启' }).click();
  await expect(close).toBeHidden();
  await card.getByRole('button', { name: '收起卡片' }).click();
  const ball = page.getByRole('button', { name: '展开 WebGuide AI' });
  await ball.hover();
  await expect(page.getByRole('button', { name: '关闭 WebGuide AI' })).toBeHidden();
  await ball.click();
  await expect(host.locator('iframe')).toHaveCSS('clip-path', 'none');
  await more.click();
  await expect(close).toBeVisible();
  await more.press('Escape');
  await expect(close).toBeHidden();
  await expect(more).toBeVisible();
  await more.click();
  await close.click();
  await expect(host).toBeHidden();

  await activate(page);
  await expect(card.getByRole('button', { name: '开始引导' })).toBeVisible();
});

test('关闭运行中的悬浮球会结束引导并撤掉网页高亮', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/close-running-dock';
  const token = 'test-close-running-dock';
  const page = await panel.context().newPage();
  await page.context().route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main><button>Layout</button></main>' }));
  await page.goto(url);
  await page.bringToFront();
  await activate(page);
  const host = page.locator('webguide-dock');
  const card = host.locator('iframe').contentFrame();
  await card.getByRole('button', { name: '暂不开启' }).click();
  const closeMock = await mockModel(page, token, async input => ({ kind: 'highlight',
    targetId: input.page.nodes.find(node => node.label === 'Layout')?.id, instruction: '打开 Layout。' }), undefined, false, undefined, card);
  try {
    await card.getByLabel('我想做什么').fill('找到布局里的导出入口');
    await card.getByLabel('模型 API 密钥').fill(token);
    await card.getByRole('button', { name: '开始引导' }).click();
    const compact = page.getByRole('group', { name: 'WebGuide AI 引导状态' });
    await expect(page.getByRole('button', { name: 'Layout' })).toHaveClass(/driver-active-element/);
    await compact.getByRole('button', { name: '引导操作' }).click();
    await compact.getByRole('button', { name: '关闭并结束引导' }).click();
    await expect(compact).toHaveCount(0);
    await expect(host).toBeHidden();
    await expect(page.locator('.driver-active-element')).toHaveCount(0);
    await activate(page);
    await expect(card.getByRole('status')).toHaveText('已停止引导。');
  } finally {
    await closeMock();
  }
});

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
  const frame = host.locator('iframe');
  const card = frame.contentFrame();
  const ball = page.getByRole('button', { name: '展开 WebGuide AI' });
  await card.getByRole('button', { name: '暂不开启' }).click();
  const goalEditor = card.getByLabel('我想做什么');
  // 直接在卡片里准备草稿，避免并行浏览器的键盘输入争抢焦点。
  await goalEditor.evaluate((element: HTMLTextAreaElement, text) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    setter.call(element, text);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }, '草稿仍会保留');
  await expect(goalEditor).toHaveValue('草稿仍会保留');
  await card.getByRole('button', { name: '收起卡片' }).click();
  await expect(ball).toBeVisible();
  await expect(frame).toBeHidden();

  // 用停靠容器的实际位置作为拖动起点，按钮自身可能还有按压或收起动画。
  await expect.poll(() => ball.evaluate(element => element.getAnimations().length)).toBe(0);
  const start = (await host.boundingBox())!;
  await page.mouse.move(start.x + 21, start.y + 21);
  await page.mouse.down();
  await page.mouse.move(150, 255, { steps: 9 });
  await expect.poll(async () => Math.abs((await host.boundingBox())!.x - 129)).toBeLessThan(6);
  await page.mouse.up();
  await expect(host).toHaveCSS('left', '12px');
  const pinnedTop = (await host.boundingBox())!.y;
  expect(Math.abs(pinnedTop - 234)).toBeLessThan(6);
  await expect(host.locator('iframe')).toBeHidden();
  await ball.press('ArrowDown');
  await expect.poll(async () => (await host.boundingBox())?.y).toBeCloseTo(pinnedTop + 48, 0);
  // 模拟卡片所在框架被重建，确认恢复的是会话草稿而非上一份组件内存。
  await frame.evaluate((element: HTMLIFrameElement) => new Promise<void>(resolve => {
    const address = element.src;
    element.addEventListener('load', () => {
      element.addEventListener('load', () => resolve(), { once: true });
      element.src = address;
    }, { once: true });
    element.src = 'about:blank';
  }));
  await ball.press('Enter');
  await expect(card.getByLabel('我想做什么')).toHaveValue('草稿仍会保留');
  await expect(host).toHaveCSS('left', '12px');
  await expect.poll(() => frame.evaluate(element => element.getAnimations().length)).toBe(0);

  await page.goto(url);
  await activate(page);
  await card.getByRole('button', { name: '收起卡片' }).click();
  await expect(host).toHaveCSS('left', '12px');
  await expect.poll(async () => (await host.boundingBox())?.y).toBeCloseTo(pinnedTop + 48, 0);
  await page.setViewportSize({ width: 300, height: 360 });
  await expect.poll(async () => (await ball.boundingBox())?.y).toBeCloseTo(12 + (pinnedTop + 48 - 12) * 294 / 574, 0);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const touch = await context.newCDPSession(page);
  const beforeTouch = (await ball.boundingBox())!;
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: beforeTouch.x + 21, y: beforeTouch.y + 21 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 245, y: 198 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(host).toHaveCSS('left', '246px');
  await expect(host.locator('iframe')).toBeHidden();
  await expect.poll(() => host.evaluate(element => element.getAnimations().length)).toBe(0);
  await frame.evaluate(layer => {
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
  await expect(frame).toBeVisible();
  expect(await frame.evaluate(layer => getComputedStyle(layer).clipPath)).toContain('inset(');
  await frame.evaluate(layer => layer.getAnimations()[0]?.finish());
  await expect(frame).toHaveCSS('clip-path', 'none');
  expect((await host.boundingBox())?.width).toBeLessThanOrEqual(276);
});

test('标题栏可以自由拖动，收起时旧位置立即可以点击，展开后回到原处', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/dock-card-drag';
  const context = panel.context();
  await context.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><main>'
    + '<button style="position:fixed;left:260px;top:140px" onclick="this.textContent=\'已点击原页面\'">原页面操作</button></main>' }));
  const page = await context.newPage();
  await page.setViewportSize({ width: 900, height: 640 });
  await page.goto(url);
  await page.bringToFront();
  await activate(page);
  const host = page.locator('webguide-dock');
  const frame = host.locator('iframe');
  const card = frame.contentFrame();
  const grip = page.getByRole('button', { name: '移动 WebGuide 卡片' });
  const ball = page.getByRole('button', { name: '展开 WebGuide AI' });
  await expect(grip).toBeHidden();
  await card.getByRole('button', { name: '暂不开启' }).click();
  await expect(card.getByRole('dialog')).toBeHidden();
  await card.getByLabel('我想做什么').fill('拖动后继续编辑');
  await expect(card.getByLabel('我想做什么')).toHaveValue('拖动后继续编辑');
  await expect(grip).toBeVisible();
  const start = (await host.boundingBox())!;
  const title = (await grip.boundingBox())!;
  await page.mouse.move(title.x + 10, title.y + 10);
  await page.mouse.down();
  await page.mouse.move(title.x + 10 + 220 - start.x, title.y + 10 + 100 - start.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await host.boundingBox())?.x).toBeCloseTo(220, 0);
  await expect.poll(async () => (await host.boundingBox())?.y).toBeCloseTo(100, 0);

  await card.getByRole('button', { name: '收起卡片' }).click();
  await expect(frame).toBeHidden();
  await expect(grip).toBeHidden();
  await expect(ball).toBeVisible();
  expect(await host.evaluate(element => [...element.shadowRoot!.children]
    .filter(child => child.getClientRects().length > 0).map(child => child.className))).toEqual(['ball']);
  await page.getByRole('button', { name: '原页面操作' }).click();
  await expect(page.getByRole('button', { name: '已点击原页面' })).toBeVisible();

  await ball.click();
  await expect(frame).toHaveCSS('clip-path', 'none');
  await expect(card.getByLabel('我想做什么')).toHaveValue('拖动后继续编辑');
  await expect.poll(async () => (await host.boundingBox())?.x).toBeCloseTo(220, 0);
  await expect.poll(async () => (await host.boundingBox())?.y).toBeCloseTo(100, 0);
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
  let calls = 0;
  await card.getByRole('button', { name: '暂不开启' }).click();
  expect(await page.evaluate(() => innerWidth)).toBe(width);
  expect((await host.boundingBox())?.width).toBeLessThanOrEqual(330);
  await expect(card.getByRole('status')).toHaveCount(0);

  const closeMock = await mockModel(page, token, async input => {
    calls++;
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
    await expect(ball).toHaveCSS('width', '42px');
    await expect(ball).toHaveCSS('height', '42px');
    await ball.click();
    await expect(host.locator('iframe')).toBeVisible();
    await expect(host.locator('iframe')).toHaveCSS('clip-path', 'none');
    await expect(card.getByLabel('我想做什么')).toHaveValue(goal);
    await expect(card.getByLabel('模型 API 密钥')).toHaveValue(token);
    await card.getByRole('button', { name: '开始引导' }).click();
    const compact = page.getByRole('group', { name: 'WebGuide AI 引导状态' });
    await expect(compact.getByRole('status')).toHaveText('等你操作');
    await expect(host.locator('iframe')).toBeHidden();
    await expect(ball).toBeHidden();
    await expect(compact.getByRole('button', { name: '暂停' })).toBeHidden();
    const target = page.getByRole('button', { name: 'Layout' });
    // 目标就在默认停靠角，状态条给它留出点击空间。
    await expect.poll(async () => {
      const [bar, button] = await Promise.all([compact.boundingBox(), target.boundingBox()]);
      return Boolean(bar && button && (bar.x + bar.width <= button.x || button.x + button.width <= bar.x
        || bar.y + bar.height <= button.y || button.y + button.height <= bar.y));
    }).toBe(true);
    const actions = compact.getByRole('button', { name: '引导操作' });
    await actions.click();
    await compact.getByRole('button', { name: '暂停' }).click();
    await expect(compact.getByRole('status')).toHaveText('已暂停');
    await expect(page.locator('.driver-active-element')).toHaveCount(0);
    const pauseCalls = calls;
    await target.click();
    await expect(compact.getByRole('status')).toHaveText('已暂停');
    expect(calls).toBe(pauseCalls);
    await actions.click();
    await compact.getByRole('button', { name: '继续' }).click();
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

test('状态球沿用原任务换页，在新页面展开并回答追问', async ({ extension: { panel, activate } }) => {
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
    await compact.getByRole('button', { name: '引导操作' }).click();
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
    await compact.getByRole('button', { name: '引导操作' }).click();
    await compact.getByRole('button', { name: '展开' }).click();
    await card.getByRole('button', { name: '收起卡片' }).click();
    await expect(compact.getByRole('status')).toHaveText('等你操作');
    await expect(card.getByRole('button', { name: '收起卡片' })).toBeHidden();
    await page.getByRole('link', { name: 'Open report' }).click();
    await expect(page).toHaveURL(origin + '/report');
    await expect(compact.getByRole('status')).toHaveText('待补充');
    await compact.getByRole('button', { name: '引导操作' }).click();
    await compact.getByRole('button', { name: '补充' }).click();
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
  // 同意状态写入存储后弹窗才会退场。等它退场再模拟用户填写草稿。
  await expect(popup.getByRole('dialog', { name: '分享试用记录' })).toBeHidden();
  await expect(page.locator('webguide-dock')).toBeHidden();

  const goal = popup.getByLabel('我想做什么');
  await goal.fill('保留这段草稿');
  await expect(goal).toHaveValue('保留这段草稿');
  await popup.getByRole('button', { name: '收起卡片' }).click();
  const ball = page.getByRole('button', { name: '展开 WebGuide AI' });
  await expect(ball).toBeVisible();
  await ball.click();
  await expect(ball).toBeHidden();
  await expect(goal).toHaveValue('保留这段草稿');
});
