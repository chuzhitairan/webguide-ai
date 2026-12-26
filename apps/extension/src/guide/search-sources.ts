/**
 * 原生联网搜索来源的文档链接去重与阅读页升级工具。
 *
 * 调用方：`model-client.ts`（清洗模型联网返回的候选来源 `webSources`）。
 * 核心能力：仅在查找文档且未索要 Markdown（纯文本标记文档）源码时介入，经 `webSourceKey` 剥离普通章节锚点保留路由片段去重；对公开域名的 `.md`/`.markdown` 链接至多发 2 次 1.5 秒超时的无凭证禁跳转 `HEAD`（仅查响应头）请求，返回 `text/html` 即替换为网页阅读页。
 */
import type { VerifiedDestination } from '@webguide/shared/experience-catalog';

const markdownSuffix = /\.(?:md|markdown)$/i;
const documentationGoal = /文档|指南|\b(?:docs?|documentation|guide|reference)\b/i;
const sourceFileGoal = /\b(?:markdown|raw|download)\b|源码|源文件|原始文件|下载|\.(?:md|markdown)\b/i;

function webSourceKey(address: string): string {
  const url = new URL(address);
  // 文档的章节锚点指向同一阅读页。保留 #/route 和 #key=value 形式的片段。
  if (/^#(?:[\w.%-]+$|:~:text=)/.test(url.hash)) {
    url.hash = '';
  }
  return url.href;
}

export async function prepareSearchSources(sources: VerifiedDestination[], goal: string, signal: AbortSignal,
  request: typeof fetch = fetch): Promise<VerifiedDestination[]> {
  if (!documentationGoal.test(goal) || sourceFileGoal.test(goal)) return sources;

  const unique = (entries: VerifiedDestination[]) => {
    const seen = new Set<string>();
    return entries.filter(source => {
      const key = webSourceKey(source.url);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  const entries = unique(sources);

  let probes = 0;
  const addresses = new Set(entries.map(entry => webSourceKey(entry.url)));
  const candidates = await Promise.all(entries.map(async entry => {
    const url = new URL(entry.url);
    if (url.search || !markdownSuffix.test(url.pathname)) return entry;
    url.pathname = url.pathname.replace(markdownSuffix, '');
    url.hash = '';
    // 搜索结果本来就包含阅读页时，直接保留它。否则最多核对两个同站候选。
    if (addresses.has(url.href)) return undefined;
    if (probes >= 2 || url.port || !/\.[a-z]{2,}$/i.test(url.hostname)
      || /\.(?:local|internal|localhost|lan)$/i.test(url.hostname)) return entry;
    probes++;
    try {
      const response = await request(url.href, { method: 'HEAD', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([signal, AbortSignal.timeout(1_500)]) });
      if (response.ok && /^text\/html(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
        return { ...entry, url: url.href };
      }
    } catch {
      // 站点可能拒绝 HEAD 请求，保留模型工具给出的原始来源。
    }
    return entry;
  }));
  signal.throwIfAborted();
  return unique(candidates.filter(entry => entry !== undefined));
}
