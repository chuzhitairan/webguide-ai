/**
 * 内置静态经验目录（`experience-catalog.json`）的类型契约与按站点筛选工具。
 *
 * 定义 `ExperienceEntry`、`ExperienceHint` 与 `VerifiedDestination` 数据结构，
 * 为当前站点筛出未停用的历史线索，并校验已登记的 HTTPS 开页目的地归属。
 */
export interface ExperienceEntry {
  id: string;
  revision: number;
  hostname: string;
  additionalHostnames?: string[];
  status: 'candidate' | 'available' | 'disabled';
  goal: string;
  when: string;
  advice: string;
  check: string;
  source: string;
  destination?: { title: string; url: string; confirmation?: string };
}

export type ExperienceHint = Pick<ExperienceEntry, 'goal' | 'when' | 'advice' | 'check'>;

export type VerifiedDestination = NonNullable<ExperienceEntry['destination']> & {
  id: string;
  sourceOrigin?: string;
  snippet?: string;
};

export interface ExperienceCatalog {
  version: string;
  entries: ExperienceEntry[];
}

export function experienceForSite(catalog: ExperienceCatalog | undefined, hostname: string): ExperienceEntry[] {
  // 只给模型当前站点的线索，具体适用性由目标和页面证据决定。
  return catalog?.entries.filter(entry => appliesToHost(entry, hostname) && entry.status !== 'disabled').slice(0, 5) ?? [];
}

function appliesToHost(entry: ExperienceEntry, hostname: string) {
  return entry.hostname === hostname || entry.additionalHostnames?.includes(hostname);
}

export function destinationsForSite(entries: readonly ExperienceEntry[], hostname: string): VerifiedDestination[] {
  return entries.flatMap(entry => {
    const { id, destination } = entry;
    const url = URL.parse(destination?.url ?? '');
    // 入口落在经验的主站。其他已登记起点可以跨域开页。
    if (!appliesToHost(entry, hostname) || !destination?.title || !url || url.origin !== `https://${entry.hostname}`
      || url.username || url.password) return [];
    return [{ id, ...destination, url: url.href, sourceOrigin: `https://${hostname}` }];
  });
}
