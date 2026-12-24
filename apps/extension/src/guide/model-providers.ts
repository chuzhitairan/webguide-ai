/**
 * 【它是干什么的】
 * 模型服务商预设清单与设置恢复/校验工具，统一管理 17 家国内外常见模型服务以及「自定义」和「托管」选项的默认参数。
 * 【谁会用到它】
 * `controller.ts` 在启动引导前恢复并拼装模型配置；`control-messages.ts` 复用 `ModelSettings` 类型；设置界面读取预设分组和联网支持说明。
 * 【核心做的事】
 * - 预设目录与分组：定义 `modelProviders`（DeepSeek、同济校内、OpenAI、通义、智谱等 17 个预设）、`modelProviderGroups`、`hostedPreset` 与 `defaultSettings`。
 * - 向下兼容恢复（`restoreModelSettings`）：从已保存设置还原配置，自动把老版本仅存接口地址或旧开关 `useDeepSeekSearch` 的记录匹配回对应预设。
 * - 配置拼装与联网检测（`configureSelectedModel` / `modelSearchNote`）：把地址、模型名和 API（接口）密钥转成传输配置（为同济/OpenAI 补齐推理档位），并检测该接口是否支持原生联网。
 */
import { modelEndpoint, parseModelAddress } from '@webguide/model-client/model-endpoint';
import { configureModel } from '@webguide/model-client/model-transport';
import type { ModelConfig } from '@webguide/model-client/model-transport';
import { hostedOrigin } from '@webguide/shared/hosted';

export const modelProviders = {
  deepseek: { label: 'DeepSeek 官方', address: 'https://api.deepseek.com', name: 'deepseek-flash' },
  tongji: { label: '同济 DeepSeek', address: 'https://agi.tongji.edu.cn/v1', name: 'DeepSeek-V4.1-Flash', reasoningEffort: 'low' },
  openai: { label: 'OpenAI', address: 'https://api.openai.com/v1/responses', name: 'gpt-6-luna', reasoningEffort: 'low' },
  anthropic: { label: 'Anthropic Claude', address: 'https://api.anthropic.com/v1/messages', name: 'claude-haiku-5-5' },
  gemini: { label: 'Google Gemini', address: 'https://generativelanguage.googleapis.com/v1/interactions', name: 'gemini-4-hydrogen' },
  qwen: { label: '阿里云百炼（北京）', address: 'https://dashscope.aliyuncs.com/api/v1/services/aigc/text-generation/generation', name: 'qwen-plus' },
  kimi: { label: '月之暗面 Kimi', address: 'https://api.moonshot.cn/v1', name: 'kimi-k3.1-pro' },
  glm: { label: '智谱 GLM', address: 'https://open.bigmodel.cn/api/paas/v4', name: 'glm-5.3-flash' },
  doubao: { label: '火山方舟·豆包', address: 'https://ark.cn-beijing.volces.com/api/v3', name: 'doubao-seed-2-1-pro-260915' },
  minimax: { label: 'MiniMax（中国）', address: 'https://api.minimax.cn/v1', name: 'MiniMax-M3.1-Flash' },
  ernie: { label: '百度千帆·文心', address: 'https://qianfan.baidubce.com/v2', name: 'ernie-5.5-flash-preview' },
  hunyuan: { label: '腾讯 TokenHub·混元', address: 'https://tokenhub.tencentmaas.com/v1', name: 'hy4-flash' },
  grok: { label: 'Grok（xAI）', address: 'https://api.x.ai/v1/responses', name: 'grok-4.7' },
  mistral: { label: 'Mistral', address: 'https://api.mistral.ai/v1', name: 'mistral-small-latest' },
  openrouter: { label: 'OpenRouter', address: 'https://openrouter.ai/api/v1', name: 'deepseek/deepseek-v4.1-flash' },
  siliconflow: { label: '硅基流动（中国）', address: 'https://api.siliconflow.cn/v1', name: 'deepseek-ai/DeepSeek-V4-Flash' },
  groq: { label: 'Groq', address: 'https://api.groq.com/openai/v1', name: 'openai/gpt-oss-20b' },
} as const;

export type ProviderId = keyof typeof modelProviders | 'custom' | 'hosted';
export const hostedPreset = { address: hostedOrigin, name: 'WebGuide AI 托管' };
export const modelProviderGroups = [
  { label: '国内与校内服务', providers: ['deepseek', 'tongji', 'qwen', 'kimi', 'glm', 'doubao', 'minimax', 'ernie', 'hunyuan'] },
  { label: '国际模型服务', providers: ['openai', 'anthropic', 'gemini', 'grok', 'mistral'] },
  { label: '模型聚合与推理平台', providers: ['openrouter', 'siliconflow', 'groq'] },
] as const satisfies { label: string; providers: readonly (keyof typeof modelProviders)[] }[];
export type ModelSettings = { provider: ProviderId; address: string; name: string; useExperience: boolean; useWebSearch: boolean };
type SavedSettings = Partial<ModelSettings> & { useDeepSeekSearch?: boolean };

export const defaultSettings: ModelSettings = { provider: 'deepseek', address: modelProviders.deepseek.address,
  name: modelProviders.deepseek.name, useExperience: true, useWebSearch: false };

export function restoreModelSettings(saved?: SavedSettings): ModelSettings {
  if (!saved) return defaultSettings;
  if (saved.provider === 'hosted') return { ...defaultSettings, ...hostedPreset, provider: 'hosted',
    useExperience: saved.useExperience ?? true, useWebSearch: false };
  const selected = saved.provider && (saved.provider === 'custom' || Object.hasOwn(modelProviders, saved.provider))
    ? saved.provider : undefined;
  const preset = selected && selected !== 'custom' ? modelProviders[selected] : defaultSettings;
  const { address = preset.address, name = preset.name, useExperience = defaultSettings.useExperience } = saved;
  const endpoint = address.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  // 旧版本保存的是地址，没有服务商编号。只识别原样的预设，其他配置照原值保留。
  const known = (Object.keys(modelProviders) as (keyof typeof modelProviders)[]).find(id => {
    const preset = modelProviders[id];
    return (endpoint === preset.address || id === 'deepseek' && endpoint === preset.address + '/v1')
      && name.toLowerCase() === preset.name.toLowerCase();
  });
  return { address, name, useExperience, provider: selected ?? known ?? 'custom',
    useWebSearch: saved.useWebSearch ?? saved.useDeepSeekSearch ?? false };
}

export function configureSelectedModel(settings: ModelSettings, key: string): ModelConfig {
  const model = configureModel(settings.address, settings.name, key);
  const origin = new URL(model.url).origin;
  const { tongji, openai } = modelProviders;
  // 旧版只保存同济的接口地址。自定义选项继续沿用同一个已核对的模型档位。
  if (origin === new URL(tongji.address).origin && model.name.toLowerCase() === tongji.name.toLowerCase()) {
    return { ...model, reasoningEffort: tongji.reasoningEffort };
  }
  if (settings.provider === 'openai' && origin === new URL(openai.address).origin && model.name === openai.name) {
    return { ...model, reasoningEffort: openai.reasoningEffort };
  }
  return model;
}

export function modelSearchNote(address: string): string | undefined {
  const url = parseModelAddress(address);
  if (!url) return;
  const endpoint = modelEndpoint(url);
  if (!endpoint.search) return '扩展尚未接入此接口的联网搜索。';
  if (endpoint.protocol === 'chat-completions' && url.origin === new URL(modelProviders.tongji.address).origin) {
    return '同济接口曾拒绝联网参数，遇到拒绝时可以关闭联网继续。';
  }
  return '首条模型请求会带上联网参数。';
}
