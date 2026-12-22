import type { Page } from '@playwright/test';
import { createApp } from '../../apps/api/src/app.js';
import { governedCatalogPath } from '@webguide/shared/shared-lookup';
import type { SharedNavigation } from '@webguide/shared/shared-lookup';
import { expect, mockModel, test } from './fixtures.js';
import { connectV2Directory, createInMemoryGovernance } from './v2-directory-helper.js';

const host = 'workspace.example.test';
const origin = 'https://' + host;
const goal = '为 Alpha 项目开启紧凑视图';
const result = 'Alpha 项目的紧凑视图已开启';
const key = 'cross-page-route-test';
const links = ['Alpha workspace', 'Workspace settings'];
const paths = ['/projects', '/alpha', '/alpha/settings'];
const changed = '设置页面的去向已经变化。';

test.describe.configure({ mode: 'serial' });
test.use({ showSharingPrompt: true });
let directory: ReturnType<typeof createApp>;
let dirGov: ReturnType<typeof createInMemoryGovernance>;

test.beforeAll(() => {
  dirGov = createInMemoryGovernance();
  directory = createApp(undefined, undefined, undefined, dirGov.service);
});
test.afterAll(async () => { await directory?.close(); });

async function catalog() {
  const response = await directory.inject({ url: governedCatalogPath, query: { site: host } });
  return response.json().entries.filter((entry: SharedNavigation) => entry.kind === 'navigation') as SharedNavigation[];
}

async function start(panel: Page, activate: (page: Page) => Promise<void>,
  variant: 'normal' | 'offscreen' | 'changed-link' | 'extra-proof' | 'arrival' | 'arrival-offscreen' = 'normal') {
  const context = panel.context();
  const changedLink = variant === 'changed-link';
  const extraProof = variant === 'extra-proof';
  const includesArrival = variant === 'arrival' || variant === 'arrival-offscreen';
  const arrival = '打开 Alpha settings，';
  const task = includesArrival ? arrival + goal : extraProof ? goal + '，并确认这是 Alpha settings。' : goal;
  await connectV2Directory(panel, directory);
  await panel.getByRole('button', { name: '开启经验共享' }).click();
  await context.route(origin + '/**', route => {
    const index = paths.indexOf(new URL(route.request().url()).pathname);
    const title = ['Projects', 'Alpha workspace', 'Alpha settings'][index];
    const href = index === 1 && changedLink ? '/alpha/account' : paths[index + 1];
    const content = index === 0 ? `<ul><li><a href="${href}">${links[0]}</a> · internal project description</li></ul>`
      : index === 1 ? `<a href="${href}">${links[1]}</a>` : '<label><input type="checkbox">Compact view</label>';
    const spacing = variant === 'offscreen' || variant === 'arrival-offscreen' ? '<div style="height:1500px"></div>' : '';
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><main><h1>${title}</h1>${spacing}${content}</main>` });
  });
  let calls = 0;
  const closeMock = await mockModel(panel, key, async input => {
    calls++;
    if (changedLink && input.page.title === 'Alpha workspace') return { kind: 'blocked', instruction: changed };
    const link = input.page.nodes.find(node => node.role === 'link' && links.includes(node.label));
    if (link) return { kind: 'highlight', targetId: link.id, instruction: `打开 ${link.label}。` };
    const choice = input.page.nodes.find(node => node.label === 'Compact view');
    if (!choice) return { kind: 'blocked', instruction: '没有看到紧凑视图。' };
    const requirements = [{ quote: task, source: 'page', result }];
    const title = input.page.nodes.find(node => node.role === 'heading' && node.label === 'Alpha settings');
    if (includesArrival) {
      requirements[0].quote = goal;
      requirements.unshift({ quote: arrival, source: 'arrival', result: '已打开 Alpha settings' });
    }
    return choice.checked ? { kind: 'keep', requirements,
      proofs: [...(includesArrival && title ? [{ index: 0, checks: [title, choice]
        .map(node => ({ id: node.id, field: 'label', equals: node.label })) }] : []),
      { index: includesArrival ? 1 : 0, checks: [{ id: choice.id, field: 'checked', equals: true },
        ...(extraProof && title ? [{ id: title.id, field: 'label', equals: title.label }] : [])] }] }
      : { kind: 'highlight', targetId: choice.id, instruction: '勾选紧凑视图。', requirements };
  }, undefined, true);
  const page = await context.newPage();
  await page.goto(origin + paths[0]);
  await page.bringToFront();
  await activate(page);
  await panel.getByLabel('我想做什么').fill(task);
  await panel.getByLabel('模型 API 密钥').fill(key);
  await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
  return { page, closeMock, calls: () => calls };
}

async function followLink(page: Page, index: number, checkCalls: () => void = () => {}) {
  const link = page.getByRole('link', { name: links[index] });
  await expect(link).toHaveClass(/driver-active-element/);
  checkCalls();
  await link.click();
  await expect(page).toHaveURL(origin + paths[index + 1]);
}

async function finish(page: Page, panel: Page, checkCalls: () => void = () => {}, text = `已完成。${result}。`) {
  const choice = page.getByRole('checkbox', { name: 'Compact view' });
  await expect(choice).toHaveClass(/driver-active-element/);
  checkCalls();
  await choice.click();
  await expect(panel.getByRole('status')).toHaveText(text);
  await expect(choice).toBeChecked();
}

async function pendingNavigationCandidates() {
  const all = await dirGov.listCandidates(directory, host);
  return all.filter(candidate => candidate.status === 'pending' && 'kind' in candidate.entry && candidate.entry.kind === 'navigation');
}

test('第一份空配置走通后自动提交两次换页及最终设置到候选池，审核发布后进入目录', async ({ extension: { panel, activate } }) => {
  const { page, closeMock, calls } = await start(panel, activate);
  try {
    for (const index of links.keys()) await followLink(page, index);
    await finish(page, panel);
    expect(calls()).toBe(4);
    await expect.poll(pendingNavigationCandidates).toMatchObject([{
      status: 'pending',
      entry: {
        kind: 'navigation', completion: 'state',
        navigation: links.map(label => expect.objectContaining({ control: { role: 'link', label } })),
        steps: [expect.objectContaining({ field: 'checked', after: true })],
      },
    }]);
    await dirGov.approveAndPublishAll(directory, host);
    expect(await catalog()).toEqual([expect.objectContaining({
      kind: 'navigation', completion: 'state', versionId: expect.any(String),
      navigation: links.map(label => expect.objectContaining({ control: { role: 'link', label } })),
      steps: [expect.objectContaining({ field: 'checked', after: true })],
    })]);
    expect(JSON.stringify(await catalog())).not.toMatch(/https:\/\/|\/alpha|internal project description/);
  } finally { await closeMock(); }
});

test('另一份配置逐页滚入屏外控件，现场核对完整结果后直接收尾并上报版本化命中', async ({ extension: { panel, activate } }) => {
  const [route] = await catalog();
  const { page, closeMock, calls } = await start(panel, activate, 'offscreen');
  try {
    for (const index of links.keys()) await followLink(page, index, () => expect(calls()).toBe(0));
    await finish(page, panel, () => expect(calls()).toBe(0), '已完成。「Compact view」已勾选。');
    expect(calls()).toBe(0);
    await expect.poll(() => dirGov.outcomesFor(host).get(route.id)).toEqual({ matched: 1, mismatch: 0 });
  } finally { await closeMock(); }
});

test('原证明还包含额外页面条件时仍只共享路线', async ({ extension: { panel, activate } }) => {
  const { page, closeMock, calls } = await start(panel, activate, 'extra-proof');
  try {
    for (const index of links.keys()) await followLink(page, index);
    await finish(page, panel);
    expect(calls()).toBe(4);
    await expect.poll(async () => (await pendingNavigationCandidates()).length).toBe(1);
    await dirGov.approveAndPublishAll(directory, host);
    expect(await catalog()).toHaveLength(2);
    expect((await catalog()).filter(route => route.completion === undefined)).toHaveLength(1);
  } finally { await closeMock(); }
});

test('中间页的同名链接改址，回到实时观察并记录版本化失配', async ({ extension: { panel, activate } }) => {
  const route = (await catalog()).find(entry => entry.completion === 'state')!;
  const { page, closeMock, calls } = await start(panel, activate, 'changed-link');
  try {
    await followLink(page, 0, () => expect(calls()).toBe(0));
    await expect(panel.getByRole('status')).toHaveText(changed);
    await expect(page.locator('.driver-active-element')).toHaveCount(0);
    expect(calls()).toBe(1);
    await expect.poll(() => dirGov.outcomesFor(host).get(route.id)).toEqual({ matched: 1, mismatch: 1 });
  } finally { await closeMock(); }
});

test('开关点击后立刻复位，不能按共享路线宣布完成', async ({ extension: { panel, activate } }) => {
  const route = (await catalog()).find(entry => entry.completion === 'state')!;
  const { page, closeMock, calls } = await start(panel, activate);
  try {
    for (const index of links.keys()) await followLink(page, index, () => expect(calls()).toBe(0));
    const choice = page.getByRole('checkbox', { name: 'Compact view' });
    await expect(choice).toHaveClass(/driver-active-element/);
    await choice.evaluate((input: HTMLInputElement) => input.addEventListener('change', () => { input.checked = false; }, { once: true }));
    await choice.click();
    await expect(choice).not.toBeChecked();
    await expect.poll(calls).toBe(1);
    await expect(panel.getByRole('status')).toHaveText('勾选紧凑视图。');
    await expect.poll(() => dirGov.outcomesFor(host).get(route.id)).toEqual({ matched: 1, mismatch: 2 });
  } finally { await closeMock(); }
});

test('带有到达条件的路线可以学习完整终点', async ({ extension: { panel, activate } }) => {
  const { page, closeMock, calls } = await start(panel, activate, 'arrival');
  try {
    for (const index of links.keys()) await followLink(page, index);
    await finish(page, panel, undefined, `已完成。已打开 Alpha settings，${result}。`);
    expect(calls()).toBe(4);
    await expect.poll(async () => (await pendingNavigationCandidates()).some(
      c => 'completion' in c.entry && c.entry.completion === 'arrival-and-state',
    )).toBe(true);
    await dirGov.approveAndPublishAll(directory, host);
    expect((await catalog()).some(entry => entry.completion === 'arrival-and-state')).toBe(true);
  } finally { await closeMock(); }
});

test('复用路线时一级标题在屏外，仍从当前文档核对到达和控件状态', async ({ extension: { panel, activate } }) => {
  const { page, closeMock, calls } = await start(panel, activate, 'arrival-offscreen');
  try {
    for (const index of links.keys()) await followLink(page, index, () => expect(calls()).toBe(0));
    await finish(page, panel, () => expect(calls()).toBe(0), '已完成。「Compact view」已勾选。');
    expect(calls()).toBe(0);
    await expect(page.getByRole('heading', { name: 'Alpha settings' })).not.toBeInViewport();
  } finally { await closeMock(); }
});
