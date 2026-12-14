import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, expect, test as base } from '@playwright/test';
import type { FrameLocator, Locator, Page, Request, Route } from '@playwright/test';
import { ModelRequestError } from '@webguide/model-client/guide';
import type { GuideRequest } from '@webguide/shared/guide-protocol';
import type { ExperienceHint, VerifiedDestination } from '@webguide/shared/experience-catalog';
import { sharedLookupUrl } from '@webguide/shared/shared-lookup';
import { arrivalHintUrl } from '@webguide/shared/arrival-hint';
import { experienceEvidenceUrl } from '@webguide/shared/experience-evidence';
import { trialRecordUrl } from '../../apps/api/src/legacy/trial-record.js';

const extension = resolve('apps/extension/.output/chrome-mv3');
const mockOrigin = 'https://webguide-model.example';
const mockEndpoint = mockOrigin + '/v1/chat/completions';

async function setFixtureInput(input: Locator, value: string) {
  // 测试配置可能在另一个标签页获得焦点时写入。直接派发输入事件，让 React 收到新值。
  await input.evaluate((element: HTMLInputElement, nextValue) => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('输入框缺少原生 value setter。');
    setValue.call(element, nextValue);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  await expect(input).toHaveValue(value);
}

export async function mockModel(panel: Page, key: string,
  decide: (input: GuideRequest, signal: AbortSignal, destinations: VerifiedDestination[], experience: ExperienceHint[]) => Promise<unknown>,
  report?: (outcome: 'replied' | 'client-disconnected') => void, useExperience = false, endpoint = mockEndpoint,
  controls: Page | FrameLocator = panel) {
  const context = panel.context();
  const pending = new Map<Request, AbortController>();
  function disconnected(request: Request) {
    const controller = pending.get(request);
    if (!controller) return;
    controller.abort();
    report?.('client-disconnected');
  }
  async function reply(route: Route) {
    const request = route.request();
    if (await request.headerValue('authorization') !== 'Bearer ' + key) return route.fulfill({ status: 401 });
    const controller = new AbortController();
    pending.set(request, controller);
    try {
      // 只替代模型的 HTTPS 接口，浏览器照常拼消息、发送和验证回复。
      const { messages } = request.postDataJSON();
      const focus = JSON.parse(messages[1].content);
      const { page, reads, previous, feedback, recentAction, recentClick, destinations = [], experience = [] } = JSON.parse(messages[2].content);
      const result = await decide({ ...focus, page, reads, previous, feedback,
        ...(recentAction === undefined ? {} : { recentAction }),
        ...(recentClick === undefined ? {} : { recentClick }) }, controller.signal, destinations, experience);
      if (controller.signal.aborted) return;
      await route.fulfill({ json: { choices: [{ message: { content: JSON.stringify(result) } }] } });
      report?.('replied');
    } catch (error) {
      if (controller.signal.aborted) return;
      if (!(error instanceof ModelRequestError)) throw error;
      await route.fulfill({ status: error.failure.outcome === 'model-http' ? error.failure.upstreamStatus : 502 });
    } finally {
      pending.delete(request);
    }
  }
  context.on('requestfailed', disconnected);
  await context.route(endpoint, reply);
  await controls.getByLabel('模型服务').selectOption('custom');
  // 配置模拟接口时直接展开设置，卡片调整高度时也能准备好用例。
  const details = controls.locator('details.settings');
  await details.evaluate((element: HTMLDetailsElement) => { element.open = true; });
  await setFixtureInput(controls.getByLabel('模型 API 地址'), endpoint.replace(/\/chat\/completions$/, ''));
  await setFixtureInput(controls.getByLabel('模型名称'), 'test-model');
  const experience = controls.getByRole('checkbox', { name: '使用导航经验' });
  await experience.evaluate((checkbox: HTMLInputElement, checked) => {
    if (checkbox.checked !== checked) checkbox.click();
  }, useExperience);
  await expect(experience).toBeChecked({ checked: useExperience });
  await details.evaluate((element: HTMLDetailsElement) => { element.open = false; });
  return async () => {
    for (const controller of pending.values()) controller.abort();
    context.off('requestfailed', disconnected);
    await context.unroute(endpoint, reply);
  };
}

// 只让测试副本的嵌入卡片跳过启动。独立小窗口仍加载同一份生产入口。
async function skipEmbeddedDockStartup(testExtension: string) {
  const file = resolve(testExtension, 'dock.html');
  const html = await readFile(file, 'utf8');
  const script = html.match(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"[^>]*><\/script>/);
  if (!script) throw new Error('Could not find the built dock entry in dock.html');
  await writeFile(file, html.replace(script[0], '<script type="module" src="/test-dock-entry.js"></script>'));
  await writeFile(resolve(testExtension, 'test-dock-entry.js'), `if (window.top === window) void import(${JSON.stringify(script[1])});\n`);
}

export const test = base.extend<{ showSharingPrompt: boolean; launchInDock: boolean; embeddedDockUnavailable: boolean;
  extension: { panel: Page; activate(site: Page): Promise<void> } }>({
  showSharingPrompt: [false, { option: true }],
  launchInDock: [false, { option: true }],
  embeddedDockUnavailable: [false, { option: true }],
  extension: async ({ showSharingPrompt, launchInDock, embeddedDockUnavailable }, use, testInfo) => {
    const root = resolve(testInfo.outputDir);
    await mkdir(root, { recursive: true });
    const profile = await mkdtemp(resolve(root, 'chromium-'));
    try {
      const testExtension = resolve(profile, 'extension');
      await cp(extension, testExtension, { recursive: true });
      if (embeddedDockUnavailable) await skipEmbeddedDockStartup(testExtension);
      const context = await chromium.launchPersistentContext(profile, {
        channel: 'chromium',
        args: ['--disable-extensions-except=' + testExtension, '--load-extension=' + testExtension,
          '--enable-unsafe-extension-debugging', '--remote-debugging-port=0'],
        headless: true,
      });
      try {
        // 后登记的用例路由优先。漏配模拟响应时也不会访问真实站点或发送测试密钥。
        await context.route(/^https?:\/\//, route => route.abort('blockedbyclient'));
        // 只有专项场景替换这些拦截并连接独立测试库，浏览器不接触线上的经验服务。
        await context.route(sharedLookupUrl + '*', route => route.fulfill({ status: 503 }));
        await context.route(arrivalHintUrl + '*', route => route.fulfill({ status: 503 }));
        await context.route(experienceEvidenceUrl, route => route.fulfill({ status: 503 }));
        await context.route(trialRecordUrl, route => route.abort());
        const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
        const extensionId = new URL(worker.url()).hostname;
        // Chromium can expose a newly started worker before it registers the toolbar listener.
        await expect.poll(() => worker.evaluate(() => Reflect.get(globalThis, 'chrome').action.onClicked.hasListeners())).toBe(true);
        const panel = context.pages()[0] ?? await context.newPage();
        if (!launchInDock) {
          await panel.goto('chrome-extension://' + extensionId + '/sidepanel.html');
          if (!showSharingPrompt) await panel.getByRole('button', { name: '暂不开启' }).click();
        }
        let debuggingBrowser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
        try {
          await use({
            panel,
            async activate(site) {
              // 用 Chromium 本身触发工具栏动作，复现用户打开侧栏。
              const port = (await readFile(resolve(profile, 'DevToolsActivePort'), 'utf8')).split(/\s+/)[0];
              debuggingBrowser ??= await chromium.connectOverCDP('http://127.0.0.1:' + port);
              const commands = await debuggingBrowser.newBrowserCDPSession();
              try {
                const { targetInfos } = await commands.send('Target.getTargets', { filter: [{ type: 'tab' }] });
                const target = targetInfos.find(info => info.url === site.url());
                if (!target) throw new Error('Could not find current browser tab');
                await commands.send('Extensions.triggerAction', { id: extensionId, targetId: target.targetId });
              } finally {
                await commands.detach();
              }
            },
          });
        } finally {
          await debuggingBrowser?.close();
        }
      } finally {
        await context.close();
      }
    } finally {
      // This is the profile created for this test, within Playwright's own output directory.
      if (pathToFileURL(profile).href.startsWith(pathToFileURL(root).href + '/')) {
        await rm(profile, { recursive: true, force: true, maxRetries: 3 });
      }
    }
  },
});
export { expect };
