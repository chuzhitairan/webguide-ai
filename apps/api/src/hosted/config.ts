/**
 * 邀请制托管网关环境变量解析与强校验模块。
 *
 * 读取 GitHub 白名单数字账号、1~2 个托管模型（含费率版本与日配额）及全局/单用户日预算，
 * 并强制要求主备模型具备不同编号与不同接口域名来源，避免同源故障导致双模型同时失效。
 */
import { configureModel } from '@webguide/model-client/guide';
import type { ModelConfig } from '@webguide/model-client/guide';
import type { GitHubConfig } from './identity.js';

export type HostedModel = { id: string; config: ModelConfig; dailyTokens: number; priceVersion: string;
  inputMicrousdPerMillion: number; outputMicrousdPerMillion: number };
export type HostedConfig = { github: GitHubConfig; models: [HostedModel, HostedModel?]; globalTokens: number; userTokens: number;
  attemptMs: number; deadlineMs: number };

function integer(value: unknown, min: number, max: number) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < min || number > max) throw new Error('无效的托管配额或费率。');
  return number;
}

function model(value: unknown): HostedModel {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('托管模型配置需要对象。');
  const { id, address, name, key, reasoningEffort, priceVersion, inputMicrousdPerMillion, outputMicrousdPerMillion, dailyTokens } =
    value as Record<string, unknown>;
  if (typeof id !== 'string' || !/^[a-z0-9-]{1,32}$/.test(id) || typeof address !== 'string' || typeof name !== 'string'
    || name.length > 120 || typeof key !== 'string' || typeof priceVersion !== 'string' || !/^[\w.-]{1,32}$/.test(priceVersion)) {
    throw new Error('请检查托管模型的编号、接口、名称、密钥与费率版本。');
  }
  return { id, config: configureModel(address, name, key, typeof reasoningEffort === 'string' ? reasoningEffort : undefined), priceVersion,
    dailyTokens: integer(dailyTokens, 1, 100_000_000), inputMicrousdPerMillion: integer(inputMicrousdPerMillion, 0, 1_000_000_000),
    outputMicrousdPerMillion: integer(outputMicrousdPerMillion, 0, 1_000_000_000) };
}

export function readHostedConfig(env: NodeJS.ProcessEnv): HostedConfig | undefined {
  if (env.WG_HOSTED_ENABLED !== '1') return;
  const clientId = env.WG_HOSTED_GITHUB_ID?.trim();
  const clientSecret = env.WG_HOSTED_GITHUB_SECRET?.trim();
  const allowed = new Set(env.WG_HOSTED_GITHUB_USERS?.split(',').map(id => id.trim()).filter(Boolean));
  if (!clientId || !clientSecret || !allowed.size || allowed.size > 100 || [...allowed].some(id => !/^[1-9]\d{0,15}$/.test(id))) {
    throw new Error('启用托管前请配置 GitHub OAuth 和数字账号白名单。');
  }
  let providers: unknown;
  try { providers = JSON.parse(env.WG_HOSTED_MODELS ?? ''); } catch { throw new Error('WG_HOSTED_MODELS 需要有效的 JSON。'); }
  if (!Array.isArray(providers) || providers.length < 1 || providers.length > 2) throw new Error('请配置一个主模型，按需加一个备用模型。');
  const primary = model(providers[0]);
  const fallback = providers.length === 2 ? model(providers[1]) : undefined;
  if (fallback && (primary.id === fallback.id || new URL(primary.config.url).origin === new URL(fallback.config.url).origin)) {
    throw new Error('托管主模型与备用模型需要各自的编号和接口来源。');
  }
  return { github: { clientId, clientSecret, allowed }, models: fallback ? [primary, fallback] : [primary],
    globalTokens: integer(env.WG_HOSTED_DAILY_TOKENS ?? 2_000_000, 1, 100_000_000),
    userTokens: integer(env.WG_HOSTED_USER_DAILY_TOKENS ?? 200_000, 1, 100_000_000), attemptMs: 8_000, deadlineMs: 18_000 };
}
