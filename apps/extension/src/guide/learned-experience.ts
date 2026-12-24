/**
 * 【它是干什么的】
 * 本机经验库的浏览器存储读写层，负责把扩展学到的字号、入口、查词和交互路线安全存进本机，并支持按站点读回。
 * 【谁会用到它】
 * `session-experience.ts` 调用这里的全部读写函数；`session.ts` 与 `page-messages.ts` 复用导出的字号经验类型。
 * 【核心做的事】
 * - 串行队列与旧版迁移（`withMap` / `loadMap`）：在 `browser.storage.local`（扩展本地持久存储）读写 `v2` 经验表时排队串行执行，防止多窗口互相覆盖，并自动迁移 `v1` 旧数据。
 * - 四类经验存取与意图识别：结合 `experience-map.ts` 和 `interaction-experience.ts` 读写字号、入口、查找词、交互路线，并用 `headingSizeDirection` 判断目标是要调大还是调小标题字号。
 * - 加盐复核与实验模式（`saveHeadingSize` / `readExperienceComparison`）：在临时会话存储里保存加盐 SHA-256（加随机数的不可逆指纹）样本，确认跨两篇不同文章都生效才晋升为已复核经验。
 */
import { browser } from 'wxt/browser';
import { headingSizesAt, recordHeadingSize, recordScopedEntrance, recordScopedLookup, scopedEntrancesAt, scopedLookupsAt } from './experience-map.js';
import type { ExperienceMap, HeadingSizeExperience, ScopedEntrance, ScopedLookup, SizeDirection } from './experience-map.js';
import { collectInteractions, recordInteraction, sha256Hex } from './interaction-experience.js';
import type { InteractionExperience } from './interaction-experience.js';

export type { HeadingSizeExperience, RecalledHeadingSize, SizeDirection } from './experience-map.js';

const legacyKey = 'guide-heading-size-experience-v1';
const experienceMapKey = 'guide-experience-map-v2';
const experienceComparisonKey = 'guide-experience-comparison';
const reviewKey = 'guide-experience-review-samples';
let pendingWrite = Promise.resolve();

export type HeadingSizeSample = { path: string; heading: string };
type ReviewSample = { step: string; path: string; heading: string; seenAt: number };
type ReviewSamples = { salt: string; samples: ReviewSample[] };
const reviewWindowMs = 30 * 86_400_000;

// 首版只为明确的主标题字号任务预读。其他表达仍由正常引导理解。
export function headingSizeDirection(goal: string): SizeDirection | undefined {
  if (!/标题|\b(?:title|heading)\b/i.test(goal) || !/字号|字体|字[更变调放缩太大小]|font|text size/i.test(goal)) return;
  if (/正文|\b(?:body text|paragraph)\b/i.test(goal)) return;
  const larger = /(?:调|变|更|放|增|加|弄|要|改|字)大/.test(goal)
    || /\b(?:larger|bigger|increase|enlarge)\b/i.test(goal);
  const smaller = /(?:调|变|更|缩|减|弄|要|改|字)小/.test(goal)
    || /\b(?:smaller|decrease|shrink|reduce)\b/i.test(goal);
  if (larger !== smaller) return larger ? 'increased' : 'decreased';
}

async function loadMap(now: number): Promise<ExperienceMap> {
  const values = await browser.storage.local.get([experienceMapKey, legacyKey]);
  const stored = values[experienceMapKey] as ExperienceMap | undefined;
  if (stored?.version === 2 && Array.isArray(stored.steps)) return stored;
  const map: ExperienceMap = { version: 2, steps: [] };
  const legacy = values[legacyKey] as HeadingSizeExperience[] | undefined;
  if (!Array.isArray(legacy) || !legacy.length) return map;
  const migrated = legacy.slice().reverse().reduce((current, entry) => recordHeadingSize(current, entry, now), map);
  await browser.storage.local.set({ [experienceMapKey]: migrated });
  return migrated;
}

function withMap<Result>(use: (map: ExperienceMap, now: number) => Result | Promise<Result>) {
  // 迁移、读取和写入都走后台的同一个队列，多个窗口不会覆盖对方的验证。
  const result = pendingWrite.then(async () => {
    const now = Date.now();
    return use(await loadMap(now), now);
  });
  pendingWrite = result.then(() => {}, () => {});
  return result;
}

export function recallHeadingSizes(site: string, direction: SizeDirection) {
  return withMap((map, now) => headingSizesAt(map, site, direction, now));
}

export function recallScopedEntrances(site: string) {
  return withMap((map, now) => scopedEntrancesAt(map, site, now));
}

export function saveScopedEntrance(entry: ScopedEntrance) {
  return withMap((map, now) => browser.storage.local.set({ [experienceMapKey]: recordScopedEntrance(map, entry, now) }));
}

export function recallScopedLookups(site: string, goal: string) {
  return withMap((map, now) => scopedLookupsAt(map, site, goal, now));
}

export function saveScopedLookup(entry: ScopedLookup) {
  return withMap((map, now) => browser.storage.local.set({ [experienceMapKey]: recordScopedLookup(map, entry, now) }));
}

export function recallInteractions(site: string) {
  return withMap((map, now) => collectInteractions(map.interactions ?? [], site, now));
}

export function saveInteraction(entry: InteractionExperience) {
  return withMap((map, now) => browser.storage.local.set({ [experienceMapKey]: {
    ...map, interactions: recordInteraction(map.interactions ?? [], entry, now),
  } }));
}

export function saveHeadingSize(entry: HeadingSizeExperience, source?: HeadingSizeSample) {
  return withMap(async (map, now) => {
    const known = headingSizesAt(map, entry.site, entry.direction, now).some(item =>
      item.reviewed && item.caption === entry.caption && item.option === entry.option && item.beforePx === entry.beforePx);
    let confirmed = false;
    let review: ReviewSamples | undefined;
    if (source && !known) {
      const saved = (await browser.storage.session.get(reviewKey))[reviewKey] as ReviewSamples | undefined;
      const salt = saved?.salt ?? crypto.randomUUID();
      const step = JSON.stringify([entry.site, entry.caption, entry.option, entry.direction, entry.beforePx]);
      // 浏览器会话只保存加盐摘要。忽略同一文章的查询参数、锚点和同标题副本。
      const digest = (value: string) => sha256Hex(`${salt}\n${value}`);
      const [path, heading] = await Promise.all([digest(source.path), digest(source.heading)]);
      const samples = (saved?.samples ?? []).filter(sample => now - sample.seenAt < reviewWindowMs);
      const first = samples.find(sample => sample.step === step);
      confirmed = !!first && first.path !== path && first.heading !== heading;
      review = { salt, samples: confirmed ? samples.filter(sample => sample.step !== step)
        : first ? samples : [{ step, path, heading, seenAt: now }, ...samples].slice(0, 200) };
    }
    await browser.storage.local.set({ [experienceMapKey]: recordHeadingSize(map, entry, now, confirmed) });
    if (review) await browser.storage.session.set({ [reviewKey]: review });
  });
}

export async function readExperienceComparison() {
  const mode = (await browser.storage.session.get(experienceComparisonKey))[experienceComparisonKey];
  return mode === 'text' || mode === 'map' || mode === 'fast' ? mode : 'adaptive';
}
