import { expect, test } from 'vitest';
import { appliesScopedEntrance, entranceIntent, headingSizesAt, isDirectHeadingSizeGoal, recordHeadingSize,
  recordScopedEntrance, scopedEntrancesAt } from '../experience-map.js';
import type { ExperienceMap, ScopedEntrance } from '../experience-map.js';
import { rankInteractionRoutes } from '../interaction-experience.js';
import type { InteractionStep } from '../interaction-experience.js';

const empty: ExperienceMap = { version: 2, steps: [] };
const step = { site: 'reader.example', caption: 'Font size', option: 'Large', direction: 'increased', beforePx: 36 } as const;
const day = 86_400_000;
const now = 200 * day;

test('共用入口的路线按完整标签和少见短词排序，同分保留目录顺序', () => {
  const base: InteractionStep = { control: { role: 'radio', label: 'CyclOSM' }, field: 'checked', before: false, after: true };
  const route = (label: string) => ({ steps: [base, { ...base, control: { role: 'checkbox', label } }] });
  const notes = route('Map Notes');
  const data = route('Map Data');
  const gps = route('Public GPS Traces');
  const routes = [notes, data, gps];
  expect(rankInteractionRoutes(routes, '切换到 CyclOSM 并打开 Map Data')).toEqual([data, notes, gps]);
  expect(rankInteractionRoutes(routes, '切换到 CyclOSM 再显示 ＧＰＳ 轨迹')).toEqual([gps, notes, data]);
  expect(rankInteractionRoutes(routes, '切换自行车底图')).toEqual(routes);
});

test('同一操作合并重复验证，分开保留不同结果和字号起点', () => {
  let map = recordHeadingSize(empty, step, now);
  map = recordHeadingSize(map, step, now + 1);
  map = recordHeadingSize(map, { ...step, beforePx: 32 }, now + 2);
  map = recordHeadingSize(map, { ...step, direction: 'decreased', beforePx: 48 }, now + 3);
  expect(map.steps).toHaveLength(1);
  expect(map.steps[0].outcomes.map(outcome => [outcome.direction, outcome.starts.map(start => start.observations)])).toEqual([
    ['increased', [1, 2]], ['decreased', [1]],
  ]);
  expect(headingSizesAt(map, step.site, 'decreased', now + 3)).toEqual([{ ...step, direction: 'decreased', beforePx: 48 }]);
  expect(headingSizesAt(map, 'other.example', 'decreased', now + 3)).toEqual([]);
});

test('超出起点、站点或全库容量时保留独立复验过的经验', () => {
  let map = recordHeadingSize(empty, step, now);
  map.steps[0].outcomes[0].starts[0].reviewedAt = now;
  for (const beforePx of [32, 34, 38, 40]) map = recordHeadingSize(map, { ...step, beforePx }, now + beforePx);
  expect(headingSizesAt(map, step.site, step.direction, now + 40).map(entry => entry.beforePx)).toEqual([36, 40, 38]);
  for (let index = 0; index < 31; index++) {
    map = recordHeadingSize(map, { ...step, option: `Option ${index}` }, now + 100 + index);
  }
  expect(map.steps.filter(item => item.site === step.site)).toHaveLength(30);
  for (let index = 0; index < 205; index++) {
    map = recordHeadingSize(map, { ...step, site: `reader-${index}.example` }, now + 1_000 + index);
  }
  expect(map.steps).toHaveLength(200);
  expect(headingSizesAt(map, step.site, step.direction, now + 1_205)).toContainEqual({ ...step, reviewed: true });
});

test('独立复验过期后只能作线索，再次成功不会自动恢复快速资格', () => {
  let map = recordHeadingSize(empty, step, now);
  expect(headingSizesAt(map, step.site, step.direction, now + 31 * day)).toEqual([]);
  map.steps[0].outcomes[0].starts[0].reviewedAt = now;
  expect(headingSizesAt(map, step.site, step.direction, now + 89 * day)).toEqual([{ ...step, reviewed: true }]);
  expect(headingSizesAt(map, step.site, step.direction, now + 91 * day)).toEqual([step]);
  map = recordHeadingSize(map, step, now + 91 * day);
  expect(headingSizesAt(map, step.site, step.direction, now + 91 * day)).toEqual([step]);
  expect(headingSizesAt(map, step.site, step.direction, now + 122 * day)).toEqual([]);
});

test('快速目标只接受单一明确的字号变化', () => {
  expect(isDirectHeadingSizeGoal('让这篇文章的标题字更大些')).toBe(true);
  expect(isDirectHeadingSizeGoal('请把文章标题的字号调小。')).toBe(true);
  for (const goal of ['不要把标题字号调大', '把标题字号调大，然后换主题', '找到调大标题字号的入口', '太小了']) {
    expect(isDirectHeadingSizeGoal(goal)).toBe(false);
  }
});

const entrance: ScopedEntrance = {
  site: 'design.example', subjectRole: 'treeitem',
  panel: { role: 'complementary', label: 'Object properties' },
  control: { role: 'button', label: 'Export settings' },
};

test('入口经验支持换对象和换说法，只预读当前操作的提示', () => {
  const intent = entranceIntent('找到 Cover Layer 的导出设置入口，只标出按钮。', entrance.control.label, 'Cover Layer');
  expect(intent).toEqual(['导出']);
  const learned = { ...entrance, intents: [intent] };
  expect(appliesScopedEntrance(learned, '帮我找 Pricing Card 的导出入口', 'Pricing Card')).toBe(true);
  expect(appliesScopedEntrance(learned, 'Pricing Card 要存成图片，从哪儿导出？', 'Pricing Card')).toBe(true);
  expect(appliesScopedEntrance(learned, '打开 Pricing Card 的自动布局设置', 'Pricing Card')).toBe(false);
  expect(appliesScopedEntrance(learned, '打开我的「导出封面」的自动布局设置', '导出封面')).toBe(false);
  expect(entranceIntent('帮我找 Cover Layer 的导出入口', entrance.control.label, 'Cover Layer')).toEqual(['导出']);
  expect(entranceIntent('指出 https://example.test/a 和 me@example.test 的按钮', entrance.control.label, 'Cover Layer'))
    .toEqual([]);
});

test('安装包架构参与匹配，旧入口只有完整控件名能命中', () => {
  const installer = { ...entrance, control: { role: 'link', label: 'Windows installer (ARM64)' } };
  const goal = '指出 Python 3.14.2 的 Windows installer (ARM64) 链接';
  const subject = 'Python 3.14.2';
  const learned = { ...installer, intents: [entranceIntent(goal, installer.control.label, subject)] };
  expect(learned.intents).toEqual([['arm64', 'installer', 'windows']]);
  expect(appliesScopedEntrance(learned, goal, subject)).toBe(true);
  expect(appliesScopedEntrance(learned, '指出 Python 3.14.2 的 Windows embeddable package (64-bit)', subject)).toBe(false);
  expect(appliesScopedEntrance(learned, '指出 Python 3.14.2 的 Windows installer (64-bit)', subject)).toBe(false);
  expect(appliesScopedEntrance(installer, goal, subject)).toBe(true);
  expect(appliesScopedEntrance(installer, '指出 Python 3.14.2 的安装包', subject)).toBe(false);
});

test('同一入口合并不同用词，同站点较新的入口不会挤掉仍适用的旧入口', () => {
  let map = empty;
  for (const [index, word] of ['导出', 'export', '图片', '保存', 'export'].entries()) {
    map = recordScopedEntrance(map, { ...entrance, intents: [[word]] }, now + index);
  }
  expect(map.entrances).toHaveLength(1);
  expect(map.entrances?.[0].intents).toEqual([['export'], ['保存'], ['图片']]);
  map = recordScopedEntrance(map, { ...entrance, intents: [['export', '菜单']] }, now + 6);
  expect(map.entrances?.[0].intents).toEqual([['export'], ['保存'], ['图片']]);
  for (const [index, word] of ['缩放', '布局', '分享', '复制'].entries()) {
    map = recordScopedEntrance(map, { ...entrance, control: { ...entrance.control, label: word },
      intents: [[word]] }, now + 10 + index);
  }
  const older = scopedEntrancesAt(map, entrance.site, now + 14).filter(entry =>
    appliesScopedEntrance(entry, '打开 Pricing Card 的图片选项', 'Pricing Card'));
  expect(older.map(entry => entry.control.label)).toEqual(['Export settings']);
});
