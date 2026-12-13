import { expect, test } from './fixtures.js';
import { modelProviders } from '../../apps/extension/src/guide/model-providers.js';
import { configureModel } from '@webguide/model-client/guide';

const siteUrl = 'https://workspace.example/model-test';
const goal = '找到布局设置入口';
const key = 'webguide-provider-test-key';

type PresetName = keyof typeof modelProviders;
type ReplyFormat = 'chat' | 'responses' | 'messages' | 'interactions' | 'dashscope';
const replyFormats: Partial<Record<PresetName, ReplyFormat>> = {
  openai: 'responses', grok: 'responses', anthropic: 'messages', gemini: 'interactions', qwen: 'dashscope',
};

for (const id of Object.keys(modelProviders) as PresetName[]) {
  const format = replyFormats[id] ?? 'chat';
  const header = id === 'anthropic' ? 'x-api-key' : id === 'gemini' ? 'x-goog-api-key' : 'authorization';
  test(`选择 ${modelProviders[id].label} 后只填密钥即可开始引导`, async ({ extension: { panel } }) => {
    const preset = modelProviders[id];
    const context = panel.context();
    const { url } = configureModel(preset.address, preset.name, key);
    await context.route(siteUrl, route => route.fulfill({ contentType: 'text/html', body: '<main><button>Layout</button></main>' }));
    await context.route(url, async route => {
      const request = route.request();
      expect(await request.headerValue(header)).toBe(header === 'authorization' ? 'Bearer ' + key : key);
      const body = request.postDataJSON();
      expect(body.model).toBe(preset.name);
      expect(body.tools).toBeUndefined();
      const messages = body.messages ?? body.input?.messages ?? body.input;
      const last = messages.at(-1);
      const observation = JSON.parse(last.content ?? last.text);
      const targetId = observation.page.nodes.find((node: { label: string }) => node.label === 'Layout')?.id;
      const text = JSON.stringify({ kind: 'highlight', targetId, instruction: '打开 Layout。' });
      const chat = { choices: [{ message: { content: text } }] };
      const replies = {
        chat,
        responses: { status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] },
        messages: { stop_reason: 'end_turn', content: [{ type: 'text', text }] },
        interactions: { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text }] }] },
        dashscope: { output: chat },
      };
      await route.fulfill({ json: replies[format] });
    });
    const site = await context.newPage();
    await site.goto(siteUrl);
    await site.bringToFront();
    await panel.getByLabel('模型服务').selectOption(id);
    await panel.getByText('模型设置', { exact: true }).click();
    await expect(panel.getByLabel('模型名称')).toHaveValue(preset.name);
    await expect(panel.getByLabel('模型 API 地址')).toHaveCount(0);
    await expect(panel.getByLabel('联网搜索')).not.toBeChecked();
    if (id === 'mistral') {
      await panel.getByLabel('联网搜索').check();
      await expect(panel.getByText('扩展尚未接入此接口的联网搜索。')).toBeVisible();
      await panel.getByLabel('联网搜索').uncheck();
    }
    await panel.getByLabel('我想做什么').fill(goal);
    await panel.getByLabel('模型 API 密钥').fill(key);
    await panel.getByRole('button', { name: '开始引导' }).click();
    await expect(site.getByRole('button', { name: 'Layout' })).toHaveClass(/driver-active-element/);
  });
}

test('同济接口拒绝联网后显示原因，关闭联网保留目标并继续', async ({ extension: { panel } }) => {
  const context = panel.context();
  const preset = modelProviders.tongji;
  const { url } = configureModel(preset.address, preset.name, key);
  const attempts: boolean[] = [];
  await context.route(siteUrl, route => route.fulfill({ contentType: 'text/html', body: '<main><button>Layout</button></main>' }));
  await context.route(url, async route => {
    const body = route.request().postDataJSON();
    attempts.push(Boolean(body.tools));
    if (body.tools) return route.fulfill({ status: 400, json: { message: "Input should be 'function'" } });
    expect(JSON.parse(body.messages[1].content).goal).toBe(goal);
    const { page } = JSON.parse(body.messages[2].content);
    const targetId = page.nodes.find((node: { label: string }) => node.label === 'Layout').id;
    await route.fulfill({ json: { choices: [{ message: {
      content: JSON.stringify({ kind: 'highlight', targetId, instruction: '打开 Layout。' }),
    } }] } });
  });
  const site = await context.newPage();
  await site.goto(siteUrl);
  await site.bringToFront();
  await panel.getByLabel('模型服务').selectOption('tongji');
  await panel.getByLabel('模型 API 密钥').fill(key);
  await panel.getByText('模型设置', { exact: true }).click();
  await panel.getByLabel('联网搜索').check();
  await expect(panel.getByText('同济接口曾拒绝联网参数，遇到拒绝时可以关闭联网继续。')).toBeVisible();
  await panel.getByLabel('我想做什么').fill(goal);
  await panel.getByRole('button', { name: '开始引导' }).click();
  await expect(panel.getByRole('status')).toHaveText('模型服务拒绝了这次联网请求（HTTP 400）。');
  expect(attempts).toEqual([true]);
  await panel.getByRole('button', { name: '关闭联网并继续' }).click();
  await expect(site.getByRole('button', { name: 'Layout' })).toHaveClass(/driver-active-element/);
  expect(attempts).toEqual([true, false]);
  await expect(panel.getByLabel('联网搜索')).not.toBeChecked();
});
