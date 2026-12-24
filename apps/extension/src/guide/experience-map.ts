/**
 * 【它是干什么的】
 * 本机经验记忆库的「数据结构定义、纯计算存取规则与文本匹配算法库」（不直接读写浏览器存储，也不发网络请求）。
 * 它决定新学到的字号、入口、查找词怎么合并去重、保留多久、怎样从用户原话里匹配关键词并泛化成可复用经验。
 *
 * 【上下游关系】
 * - 上游：`learned-experience.ts` 用它做本机经验表的增删查与容量裁剪；`session.ts`、`session-recall.ts`、`session-experience.ts`、
 *   `interaction-experience.ts`、`arrival-experience.ts` 及网页侧召回逻辑复用它的词法匹配与提示生成函数。
 * - 下游：仅依赖协议校验函数 `isLookupQuery` 和浏览器内置的 `Intl.Segmenter`（中文分词器），无其他运行时副作用。
 *
 * 【文件内部主要干哪几件事】
 * 1. 表结构与配额裁剪（`ExperienceMap` / `limitBySite`）：定义 v2 经验表中的字号、入口、查词与交互四类记录结构，
 *    并提供按「每站上限 + 总量上限」公平截断的通用函数（默认每站 30 条、全局 200 条）。
 * 2. 主标题字号经验维护（`recordHeadingSize` / `headingSizesAt` / `isDirectHeadingSizeGoal` / `headingSizeHints`）：
 *    区分未复核（留 30 天）与跨页复核（留 120 天、90 天内高优先），合并同一起始字号观测次数，并把经验转成文字提示。
 * 3. 对象泛化与分词提炼（`mentionsSubject` / `inferLookupTerm` / `scopedLabel` / `experienceWords` / `entranceIntent`）：
 *    通过 `NFKC`（统一全角/半角字形的文本标准化）和中文分词过滤常见动词/泛词，把对象名替换为 `{object}`，提炼短意图词或技术缩写查词。
 * 4. 具名入口与查词管理（`appliesScopedEntrance` / `recordScopedEntrance` / `scopedEntrancesAt` / `recordScopedLookup` / `scopedLookupsAt`）：
 *    按 30 天窗口去重保存，并对意图词组做极小集合裁剪（已有更短词组覆盖同一入口时不再保留多余长组合）。
 *
 * 【关键防坑与边界】
 * - 纯函数与正则安全：写表前先深拷贝避免原地改坏状态；生成正则表达式（文本模式匹配规则）前自动转义括号、点号等特殊符号，防止站点文案导致匹配崩溃。
 * - 隐私清洗与宁缺毋滥：提取意图词前先抹除网址与邮箱防隐私进入记忆；`isDirectHeadingSizeGoal` 严格收窄快速高亮的触发句式，避免误伤复杂需求。
 */
import type { ExperienceHint } from '@webguide/shared/experience-catalog';
import { isLookupQuery } from '@webguide/shared/guide-protocol';
import type { LookupSuggestion } from '@webguide/shared/guide-protocol';
import type { InteractionRecord } from './interaction-experience.js';

export type SizeDirection = 'increased' | 'decreased';
export type HeadingSizeExperience = { site: string; caption: string; option: string; direction: SizeDirection; beforePx: number };
export type RecalledHeadingSize = HeadingSizeExperience & { reviewed?: true };
export type ScopedEntrance = {
  site: string;
  subjectRole: string;
  panel: { role: string; label: string };
  control: { role: string; label: string };
  intents?: string[][];
  repeats?: string[];
};
type EntranceRecord = ScopedEntrance & { verifiedAt: number };
export type ScopedLookup = LookupSuggestion & { site: string; panel: ScopedEntrance['panel']; sharedId?: string };
type LookupRecord = ScopedLookup & { verifiedAt: number };

type StartingSize = { beforePx: number; verifiedAt: number; observations: number; reviewedAt?: number };
type SizeOutcome = { direction: SizeDirection; starts: StartingSize[] };
type SizeStep = { site: string; start: { caption: string }; action: { option: string }; outcomes: SizeOutcome[] };
export type ExperienceMap = { version: 2; steps: SizeStep[]; entrances?: EntranceRecord[]; lookups?: LookupRecord[];
  interactions?: InteractionRecord[] };

const day = 86_400_000;
const siteLimit = 30;
const mapLimit = 200;
const startsLimit = 3;

export function limitBySite<T extends { site: string }>(items: readonly T[], perSite: number, total: number): T[] {
  const counts = new Map<string, number>();
  const kept: T[] = [];
  for (const item of items) {
    const count = counts.get(item.site) ?? 0;
    if (count >= perSite) continue;
    counts.set(item.site, count + 1);
    kept.push(item);
    if (kept.length >= total) break;
  }
  return kept;
}

function reviewed(start: StartingSize, now: number) {
  return start.reviewedAt !== undefined && now - start.verifiedAt < 90 * day;
}

function retain(start: StartingSize, now: number) {
  const retentionDays = start.reviewedAt === undefined ? 30 : 120;
  return now - start.verifiedAt < retentionDays * day;
}

function byValue(first: StartingSize, second: StartingSize, now: number) {
  return Number(reviewed(second, now)) - Number(reviewed(first, now)) || second.verifiedAt - first.verifiedAt;
}

// 一次核验更新对应的结果和起始条件。新文章只增加证据，共用同一步。
export function recordHeadingSize(map: ExperienceMap, entry: HeadingSizeExperience, now: number, independentlyReviewed = false): ExperienceMap {
  const steps = structuredClone(map.steps);
  let step = steps.find(item => item.site === entry.site && item.start.caption === entry.caption
    && item.action.option === entry.option);
  if (!step) {
    step = { site: entry.site, start: { caption: entry.caption }, action: { option: entry.option }, outcomes: [] };
    steps.push(step);
  }
  let outcome = step.outcomes.find(result => result.direction === entry.direction);
  if (!outcome) {
    outcome = { direction: entry.direction, starts: [] };
    step.outcomes.push(outcome);
  }
  const previous = outcome.starts.find(start => start.beforePx === entry.beforePx && retain(start, now));
  const reviewedAt = independentlyReviewed ? now : previous && reviewed(previous, now) ? previous.reviewedAt : undefined;
  outcome.starts = [{ beforePx: entry.beforePx, verifiedAt: now,
    ...(reviewedAt === undefined ? {} : { reviewedAt }),
    observations: Math.min((previous?.observations ?? 0) + 1, Number.MAX_SAFE_INTEGER) },
  ...outcome.starts.filter(start => start.beforePx !== entry.beforePx)]
    .sort((first, second) => byValue(first, second, now)).slice(0, startsLimit);

  const candidates = steps.flatMap(item => {
    item.outcomes = item.outcomes.flatMap(result => {
      const starts = result.starts.filter(start => retain(start, now));
      return starts.length ? [{ ...result, starts }] : [];
    });
    const best = item.outcomes.flatMap(result => result.starts).sort((first, second) => byValue(first, second, now))[0];
    return best ? [{ step: item, best }] : [];
  }).sort((first, second) => byValue(first.best, second.best, now));

  return { ...map, steps: limitBySite(candidates.map(({ step: item }) => item), siteLimit, mapLimit) };
}

function subjectPattern(label: string): RegExp {
  const text = label.normalize('NFKC').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{Script=Latin}\\p{N}])${text}(?![\\p{Script=Latin}\\p{N}])`, 'iu');
}

export function mentionsSubject(text: string, label: string): boolean {
  return label.trim().length >= 2 && subjectPattern(label).test(text.normalize('NFKC'));
}

export function inferLookupTerm(goal: string, query: string): string | undefined {
  if (!isLookupQuery(query)) return;
  if (mentionsSubject(goal, query)) return query;
  // 技术名称常缩写首词。只把同一短语的后一个标识也对上时，才用它作为预查条件。
  const identifier = /^([a-z]{3,})[_-][a-z]+(\d+)$/i.exec(query);
  if (!identifier) return;
  const [, prefix, digits] = identifier;
  const terms = [...goal.matchAll(/\b([a-z]{3,})\s+[a-z]+(\d+)\b/gi)].filter(([, word, ending]) =>
    word.toLowerCase().startsWith(prefix.toLowerCase()) && ending === digits);
  if (terms.length === 1) return terms[0][0];
}

// 用当前对象替换稿件里的名称。下一次从页面重新确认对象、面板和控件。
export function scopedLabel(label: string, subject: string): string {
  return label.normalize('NFKC').replace(new RegExp(subjectPattern(subject).source, 'giu'), '{object}');
}

const wordSegments = new Intl.Segmenter('zh', { granularity: 'word' });
const genericEntranceWords = new Set((
  '请 帮我 我想 我要 如何 怎么 怎样 在哪 哪儿 找到 查找 寻找 指出 标出 标记 标在 高亮 显示 打开 点击 进入 停在 留在 只标 只标出 ' +
  '设置 入口 按钮 链接 控件 页面 文件 选项 工具 界面 菜单 面板 ' +
  'find locate show highlight point open go click link button control option settings menu panel file page where how the for this please'
).split(' '));

function goalWithoutSubject(goal: string, subject: string): string {
  return scopedLabel(goal, subject).replaceAll('{object}', ' ').replace(/https?:\/\/\S+|\S+@\S+/gi, ' ');
}

export function experienceWords(text: string): string[] {
  const words = [...wordSegments.segment(text.normalize('NFKC').replace(/入口|按钮|链接/g, ' ').toLowerCase())];
  return [...new Set(words.map(({ segment }) => segment).filter(word =>
    /^[\p{L}\p{N}]{2,24}$/u.test(word) && /\p{L}/u.test(word) && !genericEntranceWords.has(word)))];
}

// 从已经核对的目标提取短词。优先找控件名称中能和目标对上的词，跨语言时回到用户用词。
export function entranceIntent(goal: string, controlLabel: string, subject: string): string[] {
  const text = goalWithoutSubject(goal, subject);
  const controlWords = experienceWords(controlLabel.replaceAll('{object}', ' ')).filter(word => mentionsSubject(text, word));
  return (controlWords.length ? controlWords : experienceWords(text)).slice(0, 4).sort();
}

export function appliesScopedEntrance(entry: ScopedEntrance, goal: string, subject: string): boolean {
  const text = goalWithoutSubject(goal, subject);
  if (entry.intents?.length) return entry.intents.some(intent =>
    intent.length > 0 && intent.every(word => mentionsSubject(text, word)));
  // 旧记录只有位置。目标明确说出控件名称时才使用，成功核对后可补上用词。
  return mentionsSubject(text, entry.control.label.replaceAll('{object}', ' ').trim());
}

export function sameScopedEntrance(first: ScopedEntrance, second: ScopedEntrance): boolean {
  return first.site === second.site && first.subjectRole === second.subjectRole
    && first.panel.role === second.panel.role && first.panel.label === second.panel.label
    && first.control.role === second.control.role && first.control.label === second.control.label;
}

export function recordScopedEntrance(map: ExperienceMap, entry: ScopedEntrance, now: number): ExperienceMap {
  const current = (map.entrances ?? []).filter(item => now - item.verifiedAt < 30 * day);
  const previous = current.find(item => sameScopedEntrance(item, entry));
  const patterns = [...(entry.intents ?? []), ...(previous?.intents ?? [])];
  // 如果一组词已经会触发同一个入口，额外要求更多词不能增加可复用的说法。
  const intents = patterns.filter((intent, index) => !patterns.some((other, otherIndex) =>
    (other.length < intent.length || (other.length === intent.length && otherIndex < index))
    && other.every(word => intent.includes(word)))).slice(0, 3);
  const repeats = [...new Set([...(entry.repeats ?? []), ...(previous?.repeats ?? [])])].slice(0, 3);
  const candidates = [{ ...entry, ...(intents.length ? { intents } : {}), ...(repeats.length ? { repeats } : {}), verifiedAt: now },
    ...current.filter(item => !sameScopedEntrance(item, entry))];
  const entrances = limitBySite(candidates, siteLimit, mapLimit);
  return { ...map, entrances };
}

export function scopedEntrancesAt(map: ExperienceMap, site: string, now: number): ScopedEntrance[] {
  return (map.entrances ?? []).filter(item => item.site === site && now - item.verifiedAt < 30 * day).slice(0, siteLimit);
}

export function recordScopedLookup(map: ExperienceMap, entry: ScopedLookup, now: number): ExperienceMap {
  const older = (map.lookups ?? []).filter(item => now - item.verifiedAt < 30 * day
    && (item.site !== entry.site || item.term !== entry.term || item.panel.role !== entry.panel.role || item.panel.label !== entry.panel.label));
  const lookups = limitBySite([{ ...entry, verifiedAt: now }, ...older], siteLimit, mapLimit);
  return { ...map, lookups };
}

export function scopedLookupsAt(map: ExperienceMap, site: string, goal: string, now: number): ScopedLookup[] {
  return (map.lookups ?? []).filter(item => item.site === site && now - item.verifiedAt < 30 * day
    && mentionsSubject(goal, item.term)).slice(0, 3);
}

export function headingSizesAt(map: ExperienceMap, site: string, direction: SizeDirection, now: number): RecalledHeadingSize[] {
  return map.steps.filter(step => step.site === site).flatMap(step => {
    const outcome = step.outcomes.find(result => result.direction === direction);
    return (outcome?.starts ?? []).filter(start => retain(start, now)).map(start => ({
      site, direction, caption: step.start.caption, option: step.action.option, beforePx: start.beforePx,
      ...(reviewed(start, now) ? { reviewed: true as const } : {}),
    }));
  });
}

// 快速高亮先用窄范围的本地目标识别。其他说法仍可用地图预读和模型理解。
export function isDirectHeadingSizeGoal(goal: string) {
  return /^(?:请|帮我|请帮我)?(?:把(?:这篇)?(?:文章的?)?标题(?:的?字号|的?字体)调[大小]|让(?:这篇)?(?:文章的?)?标题字更[大小](?:一点|些)?)[。！!\s]*$/.test(goal.trim());
}

// 地图的同一步也可以提供文字线索。起点没有核实时，模型先看现场。
export function headingSizeHints(entries: HeadingSizeExperience[]): ExperienceHint[] {
  return entries.slice(0, 3).map(({ caption, option, beforePx, direction }) => {
    const change = direction === 'increased' ? '大' : '小';
    return { goal: `调${change}文章标题字号`, when: `文章标题字号为 ${beforePx} px，已打开「${caption}」组选项。`,
      advice: `优先查找「${caption}」组。核对起点和所属分组后，再判断「${option}」是否适用。`,
      check: `点击后复查同一个标题的字号是否变${change}。` };
  });
}
