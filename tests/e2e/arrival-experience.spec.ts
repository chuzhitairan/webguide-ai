import type { Page } from '@playwright/test';
import { arrivalHintPath, arrivalHintUrl } from '../../apps/api/src/arrival-hint.js';
import { createApp } from '../../apps/api/src/app.js';
import { experienceEvidenceUrl } from '../../apps/api/src/experience-evidence.js';
import type { ExperienceHint } from '../../apps/api/src/experience-catalog.js';
import { openExperienceEvidenceStore } from '../../apps/api/src/experience-evidence-store.js';
import { interactionKeys } from '../../apps/extension/src/guide/interaction-experience.js';
import { expect, mockModel, test } from './fixtures.js';

const host = 'manual.example.test';
const origin = 'https://' + host;
const start = origin + '/workspace';
const goal = '打开 Reports guide，进入报表手册。';
const modelKey = 'arrival-experience-test';
const stopped = '当前判断没有核对完。';

test.describe.configure({ mode: 'serial' });
test.use({ showSharingPrompt: true });
let trials: ReturnType<typeof openExperienceEvidenceStore>;
let directory: ReturnType<typeof createApp>;

test.beforeAll(() => {
  trials = openExperienceEvidenceStore(':memory:');
  directory = createApp(undefined, undefined, trials);
});
test.afterAll(async () => { await directory?.close(); });

async function lookup() {
  const keys = (await interactionKeys(start, goal))!;
  const response = await directory.inject({ url: arrivalHintPath, query: { site: host, key: keys.key } });
  return response.json().hint as { id: string; area: string } | null;
}

async function prepare(panel: Page, activate: (page: Page) => Promise<void>, prompts: ExperienceHint[][], useClue = false) {
  const context = panel.context();
  for (const endpoint of [arrivalHintUrl, experienceEvidenceUrl]) {
    await context.route(endpoint + '*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const payload = request.method() === 'POST' ? request.postDataJSON() : undefined;
      const reply = await directory.inject({ method: payload ? 'POST' : 'GET', url: url.pathname + url.search,
        ...(payload ? { payload } : {}) });
      return route.fulfill({ status: reply.statusCode, contentType: 'application/json', body: reply.body });
    });
  }
  await panel.getByRole('button', { name: '开启经验共享' }).click();
  await context.route(origin + '/**', route => {
    const body = new URL(route.request().url()).pathname === '/workspace'
      ? '<title>Workspace</title><main aria-label="Help"><h1>Workspace help</h1><a href="/reports#overview">Reports guide</a><a href="/other">Other help</a></main>'
      : '<title>Reports manual</title><main><h1 id="overview">Reports documentation</h1><p>Report options and filters.</p></main>';
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body });
  });
  const closeMock = await mockModel(panel, modelKey, async (input, _signal, _destinations, experience) => {
    const label = useClue ? 'Reports guide' : 'Other help';
    const target = input.page.nodes.find(node => node.label === label);
    if (!target) return { kind: 'blocked', instruction: stopped };
    prompts.push(experience);
    return { kind: 'highlight', targetId: target.id, instruction: `请选择 ${label}。` };
  }, undefined, true);
  const page = await context.newPage();
  await page.goto(start);
  await page.bringToFront();
  await activate(page);
  await panel.getByLabel('我想做什么').fill(goal);
  await panel.getByLabel('模型 API 密钥').fill(modelKey);
  await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
  return { page, closeMock };
}

test('用户自行找到链接，模型未收尾时仍从已核验的跳转生成文字线索', async ({ extension: { panel, activate } }) => {
  const prompts: ExperienceHint[][] = [];
  const { page, closeMock } = await prepare(panel, activate, prompts);
  try {
    await expect(page.getByRole('link', { name: 'Other help' })).toHaveClass(/driver-active-element/);
    expect(prompts[0]).toEqual([]);
    expect(await lookup()).toBeNull();
    await page.getByRole('link', { name: 'Reports guide' }).click();
    await expect(page).toHaveURL(origin + '/reports#overview');
    await expect(panel.getByRole('status')).toHaveText(stopped);
    await expect.poll(lookup).toMatchObject({ id: expect.stringMatching(/^[a-f0-9]{64}$/), area: 'main' });
  } finally { await closeMock(); }
});

test('空配置收到文字线索，浏览器核验了同一个到达才计为命中', async ({ extension: { panel, activate } }) => {
  const hint = (await lookup())!;
  const prompts: ExperienceHint[][] = [];
  const { page, closeMock } = await prepare(panel, activate, prompts, true);
  try {
    const link = page.getByRole('link', { name: 'Reports guide' });
    await expect(link).toHaveClass(/driver-active-element/);
    expect(prompts[0]).toEqual([expect.objectContaining({ goal, advice: '优先在正文区补看目标对应的链接。' })]);
    expect(trials.experienceOutcomes(host).has(hint.id)).toBe(false);
    await link.click();
    await expect(page).toHaveURL(origin + '/reports#overview');
    await expect(panel.getByRole('status')).toHaveText(stopped);
    await expect.poll(() => trials.experienceOutcomes(host).get(hint.id)).toEqual({ matched: 1, mismatch: 0 });
  } finally { await closeMock(); }
});
