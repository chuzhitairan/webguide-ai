import type { VerifiedDestination } from './experience-catalog.js';

export const deepSeekOrigin = 'https://api.deepseek.com';

interface SearchCall {
  type?: string;
  status?: string;
  sources?: { title?: unknown; url?: unknown; snippet?: unknown }[];
}

// 来源以 DeepSeek 的工具记录为准。正文只是模型对搜索结果的概述。
export function readDeepSeekSources(steps?: { calls?: SearchCall[] }[]): VerifiedDestination[] | undefined {
  const searches = steps?.flatMap(step => step.calls ?? []).filter(call => call.type === 'deepseek_web_search');
  if (!searches?.length) return;
  const results = new Map<string, VerifiedDestination>();
  for (const call of searches) {
    if (call.status !== 'completed') continue;
    for (const { title, url, snippet } of call.sources ?? []) {
      const address = typeof url === 'string' ? URL.parse(url) : null;
      if (!address || address.protocol !== 'https:' || address.username || address.password || results.has(address.href)
        || typeof title !== 'string' || !title.trim()) continue;
      const summary = typeof snippet === 'string' ? snippet.replace(/\s+/g, ' ').trim().slice(0, 240) : '';
      results.set(address.href, { id: 'web-search-' + (results.size + 1), url: address.href, title: title.trim().slice(0, 160),
        ...(summary ? { snippet: summary } : {}) });
      if (results.size === 6) return [...results.values()];
    }
  }
  return [...results.values()];
}
