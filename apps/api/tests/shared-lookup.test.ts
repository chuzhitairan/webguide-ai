import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { arrivalHintPath, verifiedArrivalKind } from '@webguide/shared/arrival-hint';
import { createApp } from '../src/app.js';
import { experienceEvidencePath } from '@webguide/shared/experience-evidence';
import { sharedInteractionCapability, sharedLookupLifetimeMs, sharedLookupPath } from '@webguide/shared/shared-lookup';
import { openSharedLookupStore } from '../src/legacy/shared-lookup-store.js';
import { trialRecordPath } from '../src/legacy/trial-record.js';
import type { TrialSnapshot } from '../src/legacy/trial-record.js';
import { openExperienceEvidenceStore } from '../src/legacy/experience-evidence-store.js';

it('仅接收共享经验的核验结果，同一轮引导不会重复计数', async () => {
  const trials = openExperienceEvidenceStore(':memory:');
  const app = createApp(undefined, undefined, trials);
  const site = 'manual.example';
  const runId = randomUUID();
  const id = 'a'.repeat(64);
  const outcome = { kind: 'outcome', site, runId, id, outcome: 'matched' };
  const proof = { key: 'b'.repeat(64), destinationKey: 'c'.repeat(64), area: 'main' };
  const arrival = { kind: 'arrival', site, runId, proof };
  const post = (payload: object) => app.inject({ method: 'POST', url: experienceEvidencePath, payload });
  try {
    expect((await post({ ...outcome, goal: '原始任务' })).statusCode).toBe(400);
    expect((await post({ ...arrival, proof: { ...proof, title: '页面标题' } })).statusCode).toBe(400);
    expect((await post(outcome)).statusCode).toBe(204);
    expect((await post(outcome)).statusCode).toBe(204);
    expect((await post({ ...outcome, outcome: 'mismatch' })).statusCode).toBe(204);
    expect(trials.experienceOutcomes(site).get(id)).toEqual({ matched: 1, mismatch: 0 });

    expect((await post(arrival)).statusCode).toBe(204);
    const hint = trials.arrivalHint(site, proof.key)!;
    await post({ ...arrival, hintId: id });
    expect(trials.experienceOutcomes(site).get(hint.id)).toBeUndefined();
    const replay = { ...arrival, runId: randomUUID(), hintId: hint.id };
    await post(replay);
    await post(replay);
    expect(trials.experienceOutcomes(site).get(hint.id)).toEqual({ matched: 1, mismatch: 0 });
  } finally {
    await app.close();
  }
});

it('只从新增的到达证据提炼线索，去重并暂停有冲突的提示', async () => {
  const clock = vi.spyOn(Date, 'now');
  const now = Date.now();
  clock.mockReturnValue(now);
  const trials = openExperienceEvidenceStore(':memory:');
  const app = createApp(undefined, undefined, trials);
  const site = 'manual.example';
  const key = 'a'.repeat(64);
  const evidence = { key, destinationKey: 'b'.repeat(64), area: 'main' };
  const session = randomUUID();
  const post = (events: TrialSnapshot['events'], id = session, revision = 1) => app.inject({ method: 'POST',
    url: trialRecordPath, payload: { kind: 'snapshot', id, revision, site, goal: '一个需要清理的原始任务', guideStage: 'paused',
      modelCalls: 2, experienceEnabled: true, events } });
  const lookup = (host = site, lookupKey = key) => app.inject({ url: arrivalHintPath, query: { site: host, key: lookupKey } });
  const arrival = (proof: object) => ({ kind: 'experience' as const, atMs: 12, detail: JSON.stringify({ kind: verifiedArrivalKind, ...proof }) });
  try {
    expect((await post([{ kind: 'click', atMs: 10, detail: '点到了同名链接' }, arrival({ ...evidence, title: 'private' })])).statusCode).toBe(200);
    expect((await lookup()).json()).toEqual({ hint: null });
    await post([arrival(evidence)], session, 2);
    const { hint } = (await lookup()).json();
    expect(hint).toEqual({ id: expect.stringMatching(/^[a-f0-9]{64}$/), area: 'main' });
    expect((await lookup('other.example')).json()).toEqual({ hint: null });
    expect((await lookup(site, 'invalid')).statusCode).toBe(400);
    await post([arrival({ ...evidence, destinationKey: 'c'.repeat(64) })], session, 1);
    expect((await lookup()).json()).toEqual({ hint });

    await post([arrival(evidence)], randomUUID());
    expect((await lookup()).json()).toEqual({ hint });
    await post([arrival({ ...evidence, destinationKey: 'c'.repeat(64) })], randomUUID());
    expect((await lookup()).json()).toEqual({ hint: null });
    clock.mockReturnValue(now + sharedLookupLifetimeMs);
    await post([arrival(evidence)], randomUUID());
    expect((await lookup()).json()).toEqual({ hint });
  } finally {
    clock.mockRestore();
    await app.close();
  }
});

it('同步不同站点的三类经验，并继续服务 v0.0.8', async () => {
  const app = createApp(undefined, undefined, undefined, openSharedLookupStore(':memory:'));
  const site = 'editor.example';
  const lookup = { site, term: '导出', query: 'Export', panel: { role: 'region', label: 'Design' } };
  const entrance = { kind: 'entrance', site, subjectRole: 'treeitem', panel: lookup.panel,
    control: { role: 'button', label: 'Export' }, intents: [['导出']] };
  const heading = { kind: 'heading', site, caption: '文字大小', option: '大', direction: 'increased', beforePx: 24 };
  const legacy = { site: 'www.python.org', term: 'Windows installer', query: 'Windows installer',
    panel: { role: 'table', label: 'File / Platform / MD5' } };
  const post = (payload: object) => app.inject({ method: 'POST', url: sharedLookupPath, payload });
  const list = (host: string, version: number) => app.inject({
    url: sharedLookupPath, query: { site: host, version: String(version) },
  });
  try {
    for (const entry of [lookup, entrance, heading, legacy, { ...entrance, site: legacy.site }]) {
      expect((await post(entry)).statusCode).toBe(200);
    }
    const published = (await list(site, 2)).json();
    expect(published).toMatchObject({ site, version: 2, entries: expect.arrayContaining([
      expect.objectContaining(lookup), expect.objectContaining(entrance), expect.objectContaining(heading),
    ]) });
    expect(published.entries).toHaveLength(3);
    expect((await list('other.example', 2)).json().entries).toEqual([]);
    expect((await list('www.python.org', 1)).json()).toMatchObject({ version: 1, entries: [legacy] });
    expect((await post({ ...entrance, repeats: ['private digest'] })).statusCode).toBe(400);
    expect((await post({ ...heading, path: '/private/workspace' })).statusCode).toBe(400);
  } finally {
    await app.close();
  }
});

it('只给支持新类型的目录客户端下发状态路线，并拒绝私有字段', async () => {
  const app = createApp(undefined, undefined, undefined, openSharedLookupStore(':memory:'));
  const site = 'workspace.example';
  const steps = [
    { control: { role: 'button', label: 'Settings' }, field: 'expanded', before: false, after: true },
    { control: { role: 'checkbox', label: 'Compact view' }, region: { role: 'region', label: 'Appearance' },
      field: 'checked', before: false, after: true },
  ];
  const route = { kind: 'interaction', site, steps };
  const post = (payload: object) => app.inject({ method: 'POST', url: sharedLookupPath, payload });
  const list = (include?: string) => app.inject({ url: sharedLookupPath, query: { site, version: '2', ...(include ? { include } : {}) } });
  try {
    const first = await post(route);
    expect(first.statusCode).toBe(200);
    expect((await post(route)).json()).toEqual(first.json());
    expect((await list()).json().entries).toEqual([]);
    expect((await list(sharedInteractionCapability)).json().entries).toMatchObject([{ ...route, id: first.json().id }]);

    const invalid = [
      { ...route, goal: '用户原文' },
      { ...route, pageKey: 'local-only-digest' },
      { ...route, steps: [{ ...steps[0], object: { role: 'row', label: 'Private workspace' } }] },
      { ...route, steps: [{ ...steps[0], control: { role: 'button', label: 'Open https://workspace.example/user' } }] },
      { ...route, steps: [{ ...steps[1], after: false }] },
    ];
    for (const entry of invalid) expect((await post(entry)).statusCode).toBe(400);
  } finally {
    await app.close();
  }
});

it('跨页路线按能力下发，复用现有目录且只接受摘要和短控件名', async () => {
  const app = createApp(undefined, undefined, undefined, openSharedLookupStore(':memory:'));
  const site = 'workspace.example';
  const steps = [{ control: { role: 'checkbox', label: 'Compact view' }, field: 'checked', before: false, after: true }];
  const hop = { control: { role: 'link', label: 'Workspace settings' },
    scopeKey: 'b'.repeat(64), destinationKey: 'c'.repeat(64), titleKey: 'd'.repeat(64) };
  const route = { kind: 'navigation', site, key: 'a'.repeat(64), steps, navigation: [hop] };
  const post = (payload: object) => app.inject({ method: 'POST', url: sharedLookupPath, payload });
  const list = (navigation?: string, redirects?: string, completion?: string) => app.inject({ url: sharedLookupPath, query: {
    site, version: '2', include: sharedInteractionCapability, ...(navigation ? { navigation } : {}), ...(redirects ? { redirects } : {}),
    ...(completion ? { completion } : {}),
  } });
  try {
    const samePage = await post({ kind: 'interaction', site, steps });
    const crossPage = await post(route);
    expect(samePage.statusCode).toBe(200);
    expect(crossPage.statusCode).toBe(200);
    expect((await post(route)).json()).toEqual(crossPage.json());
    expect((await list()).json().entries).toMatchObject([{ kind: 'interaction', id: samePage.json().id }]);
    expect((await list('1')).json().entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'interaction', id: samePage.json().id }),
      expect.objectContaining({ ...route, id: crossPage.json().id }),
    ]));
    const redirect = { ...route, navigation: [{ ...hop, linkKey: 'e'.repeat(64) }] };
    const redirected = await post(redirect);
    expect(redirected.statusCode).toBe(200);
    expect((await list('1')).json().entries).toHaveLength(2);
    expect((await list('1', '1')).json().entries).toContainEqual(expect.objectContaining({ ...redirect, id: redirected.json().id }));
    const verified = await post({ ...route, completion: 'state' });
    expect(verified.json()).toEqual(crossPage.json());
    expect((await list('1')).json().entries.find((entry: { id: string }) => entry.id === verified.json().id)).not.toHaveProperty('completion');
    expect((await list('1', '1', '1')).json().entries).toContainEqual(expect.objectContaining({ id: verified.json().id, completion: 'state' }));
    for (const invalid of [
      { ...route, key: 'raw task or path' },
      { ...route, goal: 'raw task' },
      { ...route, navigation: [{ ...hop, url: 'https://workspace.example/private' }] },
      { ...route, navigation: [{ ...hop, scopeKey: 'project name' }] },
      { ...route, navigation: [{ ...hop, linkKey: hop.destinationKey }] },
      { ...route, navigation: [{ ...hop, linkKey: 'raw path' }] },
      { ...route, completion: 'state', steps: [...steps, ...steps] },
      { ...route, completion: 'state', steps: [{ ...steps[0], field: 'expanded' }] },
      { ...route, completion: false },
      { ...route, navigation: [hop, hop, hop, hop] },
      { ...route, steps: [{ ...steps[0], object: { role: 'row', label: 'Project name' } }] },
    ]) expect((await post(invalid)).statusCode).toBe(400);
  } finally { await app.close(); }
});

it('用近期已核验的采用结果排序，暂停、重试和乱序不改变计数', async () => {
  let now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  const trials = openExperienceEvidenceStore(':memory:');
  const app = createApp(undefined, undefined, trials, openSharedLookupStore(':memory:'));
  const site = 'reader.example';
  async function publish(label: string) {
    now++;
    const reply = await app.inject({ method: 'POST', url: sharedLookupPath, payload: { kind: 'interaction', site,
      steps: [{ control: { role: 'checkbox', label }, field: 'checked', before: false, after: true }] } });
    expect(reply.statusCode).toBe(200);
    return reply.json().id as string;
  }
  function send(id: string, outcomes: string[], stage: TrialSnapshot['guideStage'], trialId = randomUUID(), revision = 1, host = site) {
    const events = outcomes.map((outcome, atMs) => ({ kind: 'experience', atMs, detail: JSON.stringify({ id, outcome }) }));
    return app.inject({ method: 'POST', url: trialRecordPath, payload: { kind: 'snapshot', id: trialId, revision,
      site: host, goal: '切换显示模式', guideStage: stage, modelCalls: 2, experienceEnabled: true, events } });
  }
  async function ranked() {
    const reply = await app.inject({ url: sharedLookupPath, query: { site, version: '2', include: sharedInteractionCapability } });
    return reply.json().entries.map(({ id }: { id: string }) => id);
  }
  try {
    const best = await publish('Compact view');
    const unknown = await publish('Comfortable view');
    const fallback = await publish('Dense view');
    expect(await ranked()).toEqual([fallback, unknown, best]);

    await send(unknown, ['received', 'used'], 'paused');
    await send(unknown, ['used'], 'stopped');
    await send(unknown, ['matched'], 'complete');
    await send(unknown, ['used', 'matched'], 'guiding');
    await send(unknown, ['used', 'matched'], 'complete', randomUUID(), 1, 'other.example');
    expect(trials.experienceOutcomes(site)).toEqual(new Map());

    const continued = randomUUID();
    expect((await send(best, ['used'], 'guiding', continued)).statusCode).toBe(200);
    // 后续快照可能只剩终点事件，已接收的采用记录仍可匹配。
    await send(best, ['matched'], 'complete', continued, 3);
    await send(best, ['matched'], 'complete', continued, 3);
    await send(best, ['used', 'mismatch'], 'guiding', continued, 2);
    await send(best, ['used', 'matched'], 'complete', continued, 4);
    expect(trials.experienceOutcomes(site).get(best)).toEqual({ matched: 1, mismatch: 0 });
    expect(await ranked()).toEqual([fallback, unknown, best]);

    await send(best, ['used', 'matched'], 'complete');
    await send(fallback, ['used', 'mismatch'], 'guiding');
    await send(fallback, ['used', 'mismatch'], 'complete');
    expect(trials.experienceOutcomes(site).get(fallback)).toEqual({ matched: 0, mismatch: 2 });
    expect(await ranked()).toEqual([best, unknown, fallback]);

    now += sharedLookupLifetimeMs;
    await publish('Compact view');
    await publish('Comfortable view');
    await publish('Dense view');
    expect(await ranked()).toEqual([fallback, unknown, best]);
  } finally {
    await app.close();
    clock.mockRestore();
  }
});
