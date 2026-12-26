/**
 * 同标签页多跳跨页导航的轨迹追踪与点击-文档配对器。
 *
 * 调用方：`session-recall.ts`（创建 `createNavigationTrace` 实例）、`session.ts`（在换页、点击、采样与收尾阶段驱动）。
 * 核心能力：在 `acted` 与 `attach` 间核验同标签页链接直达或末尾斜杠服务端重定向；`observe` 待新页取得标题与正文证据后回填标题并触发 `reportArrival`，`learned` 校验末跳落点与终页指纹一致后合成跨页经验，未衔接或发生路由偏移时自动截断防错拼。
 */
import { interactionKeys, navigationStepLimit, verifiedNavigation } from './interaction-experience.js';
import type { InteractionExperience, NavigationClick } from './interaction-experience.js';

export type GuideDocument = { id: string; tabId: number; address: string; viaLink: boolean; serverRedirect?: boolean };
type FollowedLink = { source: GuideDocument; click: NavigationClick; continuesRoute: boolean };
type Arrival = FollowedLink & { address: string; title?: string };

function samePageWithTrailingSlash(link: string, address: string) {
  const url = URL.parse(link);
  if (!url || url.pathname === '/') return false;
  url.pathname = url.pathname.endsWith('/') ? url.pathname.slice(0, -1) : url.pathname + '/';
  return url.href === address;
}

// 在后台暂存整页跳转。每次都要把用户点的链接与浏览器实际提交的新文档配对。
export function createNavigationTrace(enabled: boolean, reportArrival?: (click: NavigationClick) => void) {
  let document: GuideDocument | undefined;
  let pending: FollowedLink | undefined;
  let unobservedArrival: NavigationClick | undefined;
  let arrivals: Arrival[] = [];
  let canLearn = enabled;
  let actedOnPage = false;

  return {
    document: () => document,
    lastArrival: () => arrivals.at(-1),
    attach(next?: GuideDocument) {
      if (next?.id === document?.id) return false;
      const previous = document;
      document = next;
      actedOnPage = false;
      if (!previous) return false;
      const followed = pending;
      pending = undefined;
      const verified = followed && next && next.tabId === followed.source.tabId
        && (next.viaLink && next.address === followed.click.destination
          || next.serverRedirect && samePageWithTrailingSlash(followed.click.destination, next.address))
        ? { ...followed, address: next.address } : undefined;
      unobservedArrival = verified && { ...verified.click, destination: verified.address };
      if (canLearn && verified?.continuesRoute && arrivals.every(arrival => arrival.title)) {
        arrivals.push(verified);
        return true;
      }
      // 无法把这次换页接到原路线时，后续结果仍可以产生当前页面的经验。
      arrivals = [];
      canLearn = false;
      return false;
    },
    acted(click?: NavigationClick, followedGuide = false) {
      // 完整路线只记录跟随高亮的首步。独立核验的跳转也包括用户自行找到的链接。
      const continuesRoute = canLearn && followedGuide && !actedOnPage && arrivals.length < navigationStepLimit;
      pending = (continuesRoute || reportArrival) && document && click?.source === document.address
        ? { source: document, click, continuesRoute } : undefined;
      actedOnPage = true;
    },
    observe(title: string, hasPageEvidence = false) {
      // 新一轮已经读取页面时，旧点击要么在 attach 时核验，要么已经结束。
      pending = undefined;
      const arrival = arrivals.at(-1);
      // 取离开或完成前最后一次读到的标题。刚接入时可能只读到了浏览器标签页的标题。
      if (arrival && title.trim()) arrival.title = title;
      if (unobservedArrival && reportArrival && title.trim() && hasPageEvidence) {
        const click = unobservedArrival;
        unobservedArrival = undefined;
        reportArrival(click);
      }
    },
    clearPending() { pending = undefined; unobservedArrival = undefined; },
    discard() { pending = undefined; unobservedArrival = undefined; arrivals = []; canLearn = false; },
    async learned(terminal: InteractionExperience, goal: string): Promise<InteractionExperience | undefined> {
      const [first] = arrivals;
      if (!first) return;
      const [keys, hops] = await Promise.all([interactionKeys(first.source.address, goal),
        Promise.all(arrivals.map(arrival => verifiedNavigation(arrival.click, arrival.title ?? '', arrival.address)))]);
      // 例如详情页随后发生了站内路由变化时，不能把另一个地址上的结果拼回路线。
      if (!keys || hops.some(hop => !hop) || hops.at(-1)?.destinationKey !== terminal.pageKey) return;
      return { ...terminal, ...keys, navigation: hops.filter(hop => hop !== undefined) };
    },
  };
}
