/**
 * 【它是干什么的】
 * 同标签页多跳跨页跳转的「轨迹追踪与配对器」，把用户点链接的动作和浏览器实际打开的新文档一一配对，走通后拼成可复用路线。
 * 【谁会用到它】
 * `session-recall.ts` 创建实例并透传给 `session.ts`，在换页（`attach`）、用户点击（`acted`）、采样（`observe`）和收尾（`learned`）时驱动。
 * 【核心做的事】
 * - 核对真实跳页（`acted` / `attach`）：仅当同标签页通过链接直达或末尾斜杠服务端重定向（自动补/去末尾 `/` 的跳转）落到目标地址时，才确认这跳有效。
 * - 记录标题并回调到达（`observe`）：等新页读取到正文证据和标题后记录该跳标题，同时通知上层（`reportArrival`）上报经核验的到达事件。
 * - 拼装跨页经验（`learned`）：在终页完成交互并核对最后一跳落点与终页指纹一致后，把起点指纹与全部跳转步骤合成完整的跨页路线经验。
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
