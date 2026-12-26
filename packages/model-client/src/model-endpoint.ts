/**
 * 模型接口地址校验与协议识别模块。
 *
 * 负责将用户输入地址约束为无账密与查询参数的纯 HTTPS URL，并按路径后缀识别原生接口协议，
 * 或按域名映射 OpenAI 兼容接口（Chat Completions）下各厂商的联网搜索协议。
 */

// 所有模型在普通引导中共用生成额度，各种接口只负责填写相应字段。
export const modelOutputTokens = 4_096;

const nativePaths = [
  ['/responses', 'responses'],
  ['/messages', 'messages'],
  ['/interactions', 'interactions'],
  [':generateContent', 'generate-content'],
  ['/text-generation/generation', 'dashscope'],
] as const;

export type NativeModelProtocol = typeof nativePaths[number][1];
export type ChatSearchProtocol = 'openai' | 'deepseek' | 'glm' | 'doubao' | 'openrouter';
type ModelEndpoint = { protocol: NativeModelProtocol; search: true }
  | { protocol: 'chat-completions'; search: ChatSearchProtocol | undefined };

const chatSearches: Partial<Record<string, ChatSearchProtocol>> = {
  'api.openai.com': 'openai',
  'api.deepseek.com': 'deepseek',
  'agi.tongji.edu.cn': 'deepseek',
  'open.bigmodel.cn': 'glm',
  'api.z.ai': 'glm',
  'ark.cn-beijing.volces.com': 'doubao',
  'openrouter.ai': 'openrouter',
};

export function parseModelAddress(address: string): URL | undefined {
  const url = URL.parse(address.trim());
  if (url?.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) return url;
}

// 原生接口看路径。兼容 Chat Completions 的服务各有自己的搜索格式。
export function modelEndpoint(url: URL): ModelEndpoint {
  const path = url.pathname.replace(/\/+$/, '');
  const native = nativePaths.find(([suffix]) => path.endsWith(suffix));
  if (native) return { protocol: native[1], search: true };
  const search = Object.hasOwn(chatSearches, url.hostname) ? chatSearches[url.hostname] : undefined;
  return { protocol: 'chat-completions', search };
}
