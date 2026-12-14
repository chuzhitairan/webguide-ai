import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { arrivalHintPath } from '@webguide/shared/arrival-hint';
import { createApp } from '../src/app.js';
import { openExperienceEvidenceStore } from '../src/legacy/experience-evidence-store.js';
import { sharedLookupLifetimeMs, sharedLookupLimit, sharedLookupPath } from '@webguide/shared/shared-lookup';
import { openSharedLookupStore } from '../src/legacy/shared-lookup-store.js';

it('停用的经验从新旧目录移除，重复贡献或过期清理都不会撤销停用', async () => {
  const catalog = openSharedLookupStore(':memory:');
  const app = createApp(undefined, undefined, undefined, catalog);
  const site = 'www.python.org';
  const entry = { site, term: 'Windows installer', query: 'Windows installer',
    panel: { role: 'table', label: 'File / Platform / MD5' } };
  const clock = vi.spyOn(Date, 'now');
  const now = Date.now();
  clock.mockReturnValue(now);
  const list = async (version: string) => (await app.inject({ url: sharedLookupPath, query: { version, site } })).json().entries;
  try {
    const id = catalog.save(entry);
    expect(await list('1')).toMatchObject([{ id }]);
    expect(catalog.pause(id, '下载表已经改版')).toBe(true);
    expect(await list('2')).toEqual([]);
    expect(await list('1')).toEqual([]);

    clock.mockReturnValue(now + sharedLookupLifetimeMs + 1);
    expect(catalog.save(entry)).toBe(id);
    for (let index = 0; index < sharedLookupLimit; index++) {
      catalog.save({ ...entry, term: `Installer ${index}`, query: `Installer ${index}` });
    }
    expect(catalog.list(site)).toHaveLength(sharedLookupLimit);
    expect(catalog.findForReview(id)).toMatchObject({ id, pausedReason: '下载表已经改版', expiresAt: now + sharedLookupLifetimeMs });
    expect(catalog.resume(id)).toBe(true);
    expect(catalog.list(site)).toHaveLength(sharedLookupLimit);
    expect(await list('2')).toContainEqual(expect.objectContaining({ id, expiresAt: Date.now() + sharedLookupLifetimeMs }));
    expect(catalog.findForReview(id)?.pausedReason).toBeUndefined();
  } finally {
    clock.mockRestore();
    await app.close();
  }
});

it('停用过时的跳转线索后可以使用剩余线索，恢复后重新检查冲突', async () => {
  const evidence = openExperienceEvidenceStore(':memory:');
  const app = createApp(undefined, undefined, evidence);
  const site = 'docs.example';
  const key = 'a'.repeat(64);
  const save = (destinationKey: string) => evidence.saveEvidence({ kind: 'arrival', site, runId: randomUUID(),
    proof: { key, destinationKey, area: 'main' } });
  const lookup = async () => (await app.inject({ url: arrivalHintPath, query: { site, key } })).json().hint;
  try {
    save('b'.repeat(64));
    const first = await lookup();
    save('c'.repeat(64));
    expect(await lookup()).toBeNull();
    const outdated = evidence.listHintsForReview(site).find(hint => hint.id !== first.id)!;
    expect(evidence.pauseHint(outdated.id, '旧帮助页已替换')).toBe(true);
    expect(await lookup()).toEqual(first);
    save('c'.repeat(64));
    expect(await lookup()).toEqual(first);
    expect(evidence.findHintForReview(outdated.id)?.pausedReason).toBe('旧帮助页已替换');
    expect(evidence.resumeHint(outdated.id)).toBe(true);
    expect(await lookup()).toBeNull();
  } finally {
    await app.close();
  }
});

it('旧线索库可原地加入维护字段，清理近期统计时保留原试用记录', () => {
  const folder = mkdtempSync(join(tmpdir(), 'webguide-maintenance-'));
  const file = join(folder, 'trials.sqlite');
  const fixture = new DatabaseSync(file);
  fixture.exec(`CREATE TABLE trial_arrival_hints (id TEXT PRIMARY KEY NOT NULL, site TEXT NOT NULL, lookup_key TEXT NOT NULL,
    area TEXT NOT NULL, source_trial TEXT NOT NULL, observed_at INTEGER NOT NULL) STRICT`);
  const site = 'docs.example';
  const id = 'a'.repeat(64);
  const key = 'b'.repeat(64);
  fixture.prepare('INSERT INTO trial_arrival_hints VALUES (?, ?, ?, ?, ?, ?)').run(id, site, key, 'main', randomUUID(), Date.now());
  fixture.close();
  const clock = vi.spyOn(Date, 'now');
  const now = Date.now();
  clock.mockReturnValue(now);
  const evidence = openExperienceEvidenceStore(file);
  try {
    expect(evidence.arrivalHint(site, key)).toEqual({ id, area: 'main' });
    expect(evidence.pauseHint(id, '待复验')).toBe(true);
    const runId = randomUUID();
    evidence.saveLegacyTrialRecord({ id: runId, goal: '检查文档入口', site, guideStage: 'complete', modelCalls: 1,
      experienceEnabled: true, outcome: 'completed', feedback: '' });
    evidence.saveEvidence({ kind: 'outcome', runId, site, id, outcome: 'matched' });
    clock.mockReturnValue(now + sharedLookupLifetimeMs - 10);
    evidence.saveEvidence({ kind: 'outcome', runId: randomUUID(), site, id, outcome: 'mismatch' });
    clock.mockReturnValue(Date.now() + 86_400_000);
    evidence.saveEvidence({ kind: 'outcome', runId: randomUUID(), site, id, outcome: 'matched' });

    const read = new DatabaseSync(file, { readOnly: true });
    try {
      expect(read.prepare('SELECT COUNT(*) AS count FROM trial_experience_outcomes').get()?.count).toBe(2);
      expect(read.prepare('SELECT id FROM trial_records').get()?.id).toBe(runId);
    } finally { read.close(); }
    expect(evidence.experienceOutcomes(site).get(id)).toEqual({ matched: 1, mismatch: 1 });
    expect(evidence.findHintForReview(id)?.pausedReason).toBe('待复验');
  } finally {
    evidence.close();
    clock.mockRestore();
    unlinkSync(file);
    rmdirSync(folder);
  }
});
