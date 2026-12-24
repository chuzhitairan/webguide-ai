/**
 * 同站跳转「到达线索（Arrival Hint）」客户端。
 * 用匿名哈希查询或上报“从哪个页面出发、点同名链接后会落到哪个区域”，帮助下次优先搜索正确区域。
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
