/**
 * 同站跨页到达线索（Arrival Hint）的脱敏证据构造与限时查询工具。
 *
 * 调用方：`session-experience.ts`（调用 `recallArrivalHint` 与 `arrivalEvidence`）、`session.ts` 与 `model-round.ts`（复用 `RecalledArrivalHint`）。
 * 核心能力：`arrivalEvidence` 仅在开启共享、HTTPS（加密网页协议）同源跳转且目标提及链接名时，生成仅含哈希与页面区域类别的匿名证据；`recallArrivalHint` 发 650 毫秒超时、无凭证且禁跳转请求获取历史线索并转为 `ExperienceHint`，具体链接仍由当前页面现场核对。
 */
import { arrivalHintUrl, parseArrivalHint } from '@webguide/shared/arrival-hint';
import type { ArrivalEvidence } from '@webguide/shared/arrival-hint';
import type { ExperienceHint } from '@webguide/shared/experience-catalog';
import { mentionsSubject } from './experience-map.js';
import { interactionKeys, interactionPageKey } from './interaction-experience.js';
import type { NavigationClick } from './interaction-experience.js';
import { sharedExperienceEnabled } from './sharing-preferences.js';

const areaNames = { main: '正文区', navigation: '导航区', complementary: '侧栏', page: '网页内' };

export async function arrivalEvidence(site: string, goal: string, click: NavigationClick): Promise<ArrivalEvidence | undefined> {
  const source = URL.parse(click.source);
  const destination = URL.parse(click.destination);
  if (!source || source.protocol !== 'https:' || source.hostname !== site || destination?.origin !== source.origin
    || !mentionsSubject(goal, click.control.label) || !await sharedExperienceEnabled()) return;
  const [keys, destinationKey] = await Promise.all([interactionKeys(click.source, goal), interactionPageKey(click.destination)]);
  if (!keys || !destinationKey) return;
  const role = click.region?.role;
  const area = role === 'main' || role === 'navigation' || role === 'complementary' ? role : 'page';
  return { key: keys.key, destinationKey, area };
}

export type RecalledArrivalHint = { id: string; text: ExperienceHint };

export async function recallArrivalHint(address: string, goal: string): Promise<RecalledArrivalHint | undefined> {
  const source = URL.parse(address);
  if (!source || source.protocol !== 'https:' || !await sharedExperienceEnabled()) return;
  const keys = await interactionKeys(address, goal);
  if (!keys) return;
  const query = new URLSearchParams({ site: source.hostname, key: keys.key });
  const response = await fetch(arrivalHintUrl + '?' + query, {
    credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(650),
  });
  if (!response.ok) return;
  const hint = parseArrivalHint((await response.json()).hint);
  if (!hint) return;
  // 任务原话来自当前会话。目录只能指定去哪个区域优先查找。
  return { id: hint.id, text: { goal, when: '同一起点曾跟随目标同名的链接到达另一页。',
    advice: `优先在${areaNames[hint.area]}补看目标对应的链接。`,
    check: '用本轮网页核对链接。换页后继续核对目的页的标题和内容。' } };
}
