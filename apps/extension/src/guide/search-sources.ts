/**
 * 【它是干什么的】
 * 模型联网搜索返回来源链接后的「文档链接去重与阅读页升级器」，把裸露的 `.md` 文档地址尽量换成对应的网页阅读页。
 * 【谁会用到它】
 * `model-client.ts` 在原生联网搜索返回候选来源（`webSources`）后调用 `prepareSearchSources` 做清洗。
 * 【核心做的事】
 * - 意图分流：仅在用户找文档/指南且未索要 Markdown（`.md` 纯文本文档）源码或原始文件时介入，否则原样放行。
 * - 锚点归一去重（`webSourceKey`）：剥离普通章节锚点（网址 `#` 后的页内定位，但保留 `#/route` 路由片段）以合并指向同一文档的重复链接。
 * - 限量安全探活：对公开域名的 `.md`/`.markdown` 链接，最多发 2 次 1.5 秒超时的 `HEAD` 请求（只查响应头不下载正文、禁跳转和凭证），若去掉后缀返回 `text/html` 则升级为网页版阅读地址。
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
