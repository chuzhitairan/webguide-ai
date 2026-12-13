import { expect, it } from 'vitest';
import { configureSelectedModel, defaultSettings, modelProviders, modelSearchNote, restoreModelSettings } from '../model-providers.js';

it('保留旧版本的模型地址和联网设置', () => {
  const address = 'https://api.deepseek.com/v1/chat/completions';
  const old = { address, name: defaultSettings.name, useDeepSeekSearch: true };
  expect(restoreModelSettings(old)).toMatchObject({ provider: 'deepseek', address, useWebSearch: true });
  expect(restoreModelSettings({ ...old, provider: 'custom', useWebSearch: false }))
    .toMatchObject({ provider: 'custom', address, useWebSearch: false });
});

it('恢复已保存的服务时，用该服务的预设补上缺失字段', () => {
  const { address, name } = modelProviders.anthropic;
  expect(restoreModelSettings({ provider: 'anthropic' })).toMatchObject({ provider: 'anthropic', address, name });
  expect(restoreModelSettings({ address: 'https://model.example/v1', name: 'my-model' }))
    .toMatchObject({ provider: 'custom', address: 'https://model.example/v1', name: 'my-model' });
});

it('低推理档位只套用到已对应的预设服务和模型', () => {
  const key = 'test-key';
  const openai = restoreModelSettings({ provider: 'openai' });
  expect(configureSelectedModel(openai, key).reasoningEffort).toBe('low');
  expect(configureSelectedModel({ ...openai, address: 'https://model.example/v1' }, key).reasoningEffort).toBeUndefined();
  const tongji = restoreModelSettings({ provider: 'custom', address: modelProviders.tongji.address,
    name: modelProviders.tongji.name.toLowerCase() });
  expect(configureSelectedModel(tongji, key).reasoningEffort).toBe('low');
});

it('搜索提示按实际接口判断，也支持手填的原生接口', () => {
  expect(modelSearchNote('https://model.example/v1')).toContain('尚未接入');
  expect(modelSearchNote('https://generativelanguage.googleapis.com/v1beta/models/my-model:generateContent/'))
    .toContain('首条模型请求');
  expect(modelSearchNote('https://api.z.ai/api/paas/v4')).toContain('首条模型请求');
  expect(modelSearchNote('http://model.example/v1')).toBeUndefined();
});
