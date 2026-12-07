import type { Page } from '@playwright/test';
import { createApp } from '../../apps/api/src/app.js';
import { openSharedLookupStore } from '../../apps/api/src/shared-lookup-store.js';
import { sharedLookupPath, sharedLookupUrl, sharedLookupVersion } from '../../apps/api/src/shared-lookup.js';
import { trialRecordUrl } from '../../apps/api/src/trial-record.js';
import type { TrialSnapshot } from '../../apps/api/src/trial-record.js';
import type { GuideRequest } from '../../apps/api/src/guide-protocol.js';
import { expect, mockModel, test } from './fixtures.js';

const key = 'shared-lookups-test-key';
const query = 'Windows installer';
const site = 'downloads.example.test';
const origin = 'https://' + site;
const submitted: unknown[] = [];
const sharedRequests: string[] = [];
let server: ReturnType<typeof createApp>;

async function prepare(panel: Page, calls: GuideRequest[]) {
  const context = panel.context();
  await panel.getByText('模型设置', { exact: true }).click();
  await expect(panel.getByLabel('启用导航经验（试验）')).toBeChecked();
  await expect(panel.getByLabel('共享导航经验（试验）')).toBeChecked();
  await panel.getByText('模型设置', { exact: true }).click();
  await context.route(sharedLookupUrl + '*', async route => {
    const request = route.request();
    sharedRequests.push(request.method());
    const url = new URL(request.url());
    const payload = request.postData() ?? undefined;
    if (request.method() === 'POST') submitted.push(request.postDataJSON());
    const reply = await server.inject({
      method: request.method() === 'POST' ? 'POST' : 'GET', url: url.pathname + url.search,
      headers: payload ? { 'content-type': 'application/json' } : {}, payload,
    });
    await route.fulfill({ status: reply.statusCode, contentType: 'application/json', body: reply.body });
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
      const site = context.pages().find(page => page.url().endsWith('/python-31313/'))!;
      await site.locator('main').evaluate(main => main.setAttribute('aria-label', 'Release information'));
    }
    return target ? { kind: 'point', targetId: target.id, scopeId: target.region, requirements }
      : { kind: 'observe', queries: [{ type: 'search', query: `${query} (${platform})` }], requirements };
  }, undefined, true);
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

test.describe('两份独立的浏览器配置自动共享搜索经验', () => {
  test.describe.configure({ mode: 'serial' });
  test.use({ showTrialConsent: true });
  test.beforeAll(() => { server = createApp(undefined, undefined, undefined, openSharedLookupStore(':memory:')); });
  test.afterAll(async () => { await server.close(); });

  test('A 找对安装包后自动提交目录条目', async ({ extension: { panel, activate } }) => {
    await panel.getByRole('button', { name: '暂不开启' }).click();
    const calls: GuideRequest[] = [];
    const closeMock = await prepare(panel, calls);
    try {
      await guide(panel, activate, '31310', 'x64');
      expect(calls).toHaveLength(2);
      const list = () => server.inject(`${sharedLookupPath}?site=${site}&version=${sharedLookupVersion}`);
      await expect.poll(async () => (await list()).json().entries).toMatchObject([{ term: query, query,
        panel: { role: 'table', label: 'File / Platform / MD5' } }]);
      expect(submitted).toEqual([{ site, term: query, query, panel: { role: 'table', label: 'File / Platform / MD5' } }]);
      const previous = (await list()).json().entries[0].id;
      const retry = await server.inject({ method: 'POST', url: sharedLookupPath, payload: submitted[0] as object });
      expect(retry.json()).toEqual({ id: previous });
      expect((await list()).json().entries).toHaveLength(1);
    } finally { await closeMock(); }
  });

  test('B 自动命中，表头变化后回退，布局切换时重新应用查找方法', async ({ extension: { panel, activate } }) => {
    const traces: TrialSnapshot[] = [];
    await panel.context().route(trialRecordUrl, route => {
      const snapshot = route.request().postDataJSON() as TrialSnapshot;
      traces.push(snapshot);
      return route.fulfill({ json: { id: snapshot.id } });
    });
    await panel.getByLabel('我同意自动分享上述试用记录').check();
    await panel.getByRole('button', { name: '同意并开启' }).click();
    const calls: GuideRequest[] = [];
    const closeMock = await prepare(panel, calls);
    try {
      await guide(panel, activate, '31311', 'ARM64');
      expect(calls).toHaveLength(1);
      expect(calls[0].reads[0]?.query).toMatchObject({ type: 'search', query, region: expect.any(Number) });
      await expect.poll(() => traces.some(snapshot => snapshot.events?.some(event =>
        event.kind === 'experience' && JSON.parse(event.detail).outcome === 'matched'))).toBe(true);
      const complete = traces.find(snapshot => snapshot.guideStage === 'complete');
      expect(complete?.events?.filter(event => event.kind === 'experience').map(event => JSON.parse(event.detail).outcome))
        .toEqual(['received', 'used', 'matched']);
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
    await panel.getByRole('button', { name: '暂不开启' }).click();
    const calls: GuideRequest[] = [];
    const closeMock = await prepare(panel, calls);
    try {
      await panel.getByText('模型设置', { exact: true }).click();
      await panel.getByLabel('共享导航经验（试验）').uncheck();
      const before = sharedRequests.length;
      await guide(panel, activate, '31311', 'ARM64');
      expect(calls).toHaveLength(2);
      expect(sharedRequests).toHaveLength(before);
    } finally { await closeMock(); }
  });
});
