import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { consoleApi, consolePath } from '@webguide/shared/console';
import { hostedOrigin } from '@webguide/shared/hosted';
import type { EvalReport, PublicEval } from '@webguide/shared/harness-eval';

const dist = resolve('apps/console/dist');
test.use({ channel: 'chromium' });

test.beforeEach(async ({ page }) => {
  // 浏览器跑实际构建物。Caddy 的 HTTP 配置另用容器验证。
  await page.route(hostedOrigin + consolePath + '**', async route => {
    const path = new URL(route.request().url()).pathname.slice(consolePath.length);
    if (!/^(?:assets|demo)\/[\w.-]+$/.test(path) && !['', 'trace', 'eval'].includes(path)) return route.fulfill({ status: 404 });
    const file = ['trace', 'eval', ''].includes(path) ? 'index.html' : path;
    const body = await readFile(resolve(dist, file)).catch(() => undefined);
    const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.js') ? 'text/javascript'
      : file.endsWith('.css') ? 'text/css' : 'application/json';
    return route.fulfill(body ? { body, contentType: type + '; charset=utf-8' } : { status: 404 });
  });
});

test('公开目录用构建快照显示，显式演示模式不会访问 API', async ({ page }) => {
  let apiCalls = 0;
  await page.route(hostedOrigin + '/api/**', route => { apiCalls++; return route.fulfill({ status: 503 }); });
  await page.goto(hostedOrigin + consolePath + '?mode=demo');
  await expect(page.getByRole('heading', { name: '经验治理' })).toBeVisible();
  await expect(page.getByText('docs.example.test')).toBeVisible();
  await expect(page.getByText('公开只读')).toBeVisible();
  await page.getByRole('link', { name: 'Agent Trace' }).click();
  await expect(page.getByRole('heading', { name: 'Agent Trace' })).toBeVisible();
  await expect(page.getByText('切换备用模型')).toBeVisible();
  await expect(page.getByText('DOM 核验')).toBeVisible();
  await page.getByRole('link', { name: 'Harness Eval' }).click();
  await expect(page.getByRole('heading', { name: '策略对比' })).toBeVisible();
  await expect(page.getByText(/已配对 [1-9] 组试次/)).toBeVisible();
  await expect(page.getByText(/Token 节省率 无实测数据/)).toBeVisible();
  await page.getByLabel('对比策略').selectOption('learn');
  await expect(page.getByText('未找到相同试次，分别展示统计。')).toBeVisible();
  expect(apiCalls).toBe(0);
});

test('维护者完成审核，公开入口和发布按钮之间的权限可见', async ({ page }) => {
  let reviewed = false;
  const site = 'docs.example.test';
  await page.route(hostedOrigin + consoleApi + '/session', route => route.fulfill({ json: { role: 'maintainer', csrf: 'fixture-csrf' } }));
  await page.route(hostedOrigin + '/api/v2/admin/experience/**', async route => {
    const path = new URL(route.request().url()).pathname.split('/').at(-1);
    if (path === 'sites') return route.fulfill({ json: { sites: [{ site, activeCount: 0, pendingCount: reviewed ? 0 : 1, generation: 0 }] } });
    if (path === 'site') return route.fulfill({ json: { site, generation: 0, entries: [], days: [], conflicts: [], paused: [] } });
    if (path === 'candidates') return route.fulfill({ json: [{ id: 'fixture', status: reviewed ? 'approved' : 'pending', receivedAt: 0,
      entry: { site, term: 'Export', query: 'Export', panel: { role: 'table', label: 'Results' } } }] });
    if (path === 'releases') return route.fulfill({ json: [] });
    if (path === 'review') {
      expect(await route.request().headerValue('x-webguide-csrf')).toBe('fixture-csrf');
      expect(route.request().postDataJSON()).toEqual({ site, reason: '页面核验通过', candidateId: 'fixture', status: 'approved' });
      reviewed = true;
      return route.fulfill({ json: { status: 'approved' } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto(hostedOrigin + consolePath);
  await expect(page.getByRole('heading', { name: '候选经验' })).toBeVisible();
  await page.getByRole('button', { name: '已批准' }).click();
  await page.getByLabel('原因').fill('页面核验通过');
  await page.getByRole('button', { name: '确认', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('已保存。');
  await expect(page.getByRole('button', { name: '预览发布' })).toHaveCount(0);
  expect(reviewed).toBe(true);
});

test('维护者能切换报告，真实站点抽样和模拟页分别展示统计', async ({ page }) => {
  const { report } = JSON.parse(await readFile(resolve(dist, 'demo/eval.json'), 'utf8')) as PublicEval;
  const id = 'a'.repeat(64);
  const sampling: EvalReport = { ...report, source: 'real-site', model: 'e2e-sampling-fixture',
    trials: report.trials.filter(trial => trial.strategy === 'reuse') };
  const { version, trials, ...metadata } = sampling;
  await page.route(hostedOrigin + consoleApi + '/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/session')) return route.fulfill({ json: { role: 'maintainer', csrf: 'fixture-csrf' } });
    if (url.pathname.endsWith('/evaluations')) return route.fulfill({ json: [{ ...metadata, id }] });
    if (url.pathname.endsWith('/evaluation') && url.searchParams.get('id') === id) {
      return route.fulfill({ json: { version, trials, ...metadata } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto(hostedOrigin + consolePath + 'eval');
  await page.getByLabel('对比报告').selectOption(id);
  await expect(page.getByText('评测来源或环境不同，分别展示统计。')).toBeVisible();
  await expect(page.getByRole('heading', { name: '对比报告逐项结果' })).toBeVisible();
  await expect(page.getByRole('paragraph').filter({ hasText: /真实站点抽样 ·/ })).toBeVisible();
  await expect(page.getByText(/Token 节省率/)).toHaveCount(0);
});
