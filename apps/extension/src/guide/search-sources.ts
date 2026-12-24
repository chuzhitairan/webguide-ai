/**
 * 联网搜索结果网址筛选与安全过滤模块。
 * 在模型附带联网搜索来源时，按目标相关度排序并校验公开网址格式，交给用户确认是否打开外部网页。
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
