import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { arrivalHintPath } from '@webguide/shared/arrival-hint';
import { experienceEvidencePath } from '@webguide/shared/experience-evidence';
import { sharedLookupLifetimeMs } from '@webguide/shared/shared-lookup';
import { createApp } from '../src/app.js';
import { openExperienceEvidenceStore } from '../src/legacy/experience-evidence-store.js';

it('仅接收到达证据并校验字段，命中线索时同一轮引导不会重复计数', async () => {
  const trials = openExperienceEvidenceStore(':memory:');
  const app = createApp(undefined, undefined, trials);
  const site = 'manual.example';
  const runId = randomUUID();
  const otherId = 'a'.repeat(64);
  const proof = { key: 'b'.repeat(64), destinationKey: 'c'.repeat(64), area: 'main' };
  const arrival = { kind: 'arrival', site, runId, proof };
  const post = (payload: object) => app.inject({ method: 'POST', url: experienceEvidencePath, payload });
  try {
    expect((await post({ kind: 'outcome', site, runId, id: otherId, outcome: 'matched' })).statusCode).toBe(400);
    expect((await post({ ...arrival, proof: { ...proof, title: '页面标题' } })).statusCode).toBe(400);

    expect((await post(arrival)).statusCode).toBe(204);
    const hint = trials.arrivalHint(site, proof.key)!;
    expect(hint).toEqual({ id: expect.stringMatching(/^[a-f0-9]{64}$/), area: 'main' });

    await post({ ...arrival, hintId: otherId });
    expect(trials.experienceOutcomes(site).get(hint.id)).toBeUndefined();

    const replay = { ...arrival, runId: randomUUID(), hintId: hint.id };
    await post(replay);
    await post(replay);
    expect(trials.experienceOutcomes(site).get(hint.id)).toEqual({ matched: 1, mismatch: 0 });
  } finally {
    await app.close();
  }
});

it('提炼到达线索，冲突时暂停提示并在旧线索过期后恢复', async () => {
  const clock = vi.spyOn(Date, 'now');
  const now = Date.now();
  clock.mockReturnValue(now);
  const trials = openExperienceEvidenceStore(':memory:');
  const app = createApp(undefined, undefined, trials);
  const site = 'manual.example';
  const key = 'a'.repeat(64);
  const post = (destinationKey: string) => app.inject({
    method: 'POST',
    url: experienceEvidencePath,
    payload: { kind: 'arrival', site, runId: randomUUID(), proof: { key, destinationKey, area: 'main' } },
  });
  const lookup = (host = site, lookupKey = key) => app.inject({ url: arrivalHintPath, query: { site: host, key: lookupKey } });
  try {
    expect((await lookup()).json()).toEqual({ hint: null });
    expect((await post('b'.repeat(64))).statusCode).toBe(204);
    const { hint } = (await lookup()).json();
    expect(hint).toEqual({ id: expect.stringMatching(/^[a-f0-9]{64}$/), area: 'main' });
    expect((await lookup('other.example')).json()).toEqual({ hint: null });
    expect((await lookup(site, 'invalid')).statusCode).toBe(400);

    // 同一目标到达不同目的页时暂停返回线索。
    expect((await post('c'.repeat(64))).statusCode).toBe(204);
    expect((await lookup()).json()).toEqual({ hint: null });

    // 旧记录过期后再次观测到单一目的地，线索恢复生效。
    clock.mockReturnValue(now + sharedLookupLifetimeMs);
    expect((await post('b'.repeat(64))).statusCode).toBe(204);
    expect((await lookup()).json()).toEqual({ hint });
  } finally {
    clock.mockRestore();
    await app.close();
  }
});

it('停用过时的到达线索后可使用剩余线索，恢复后重新检查冲突，且兼容旧表结构升级', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'webguide-arrival-hint-'));
  const file = join(folder, 'trials.sqlite');
  const fixture = new DatabaseSync(file);
  fixture.exec(`CREATE TABLE trial_arrival_hints (id TEXT PRIMARY KEY NOT NULL, site TEXT NOT NULL, lookup_key TEXT NOT NULL,
    area TEXT NOT NULL, source_trial TEXT NOT NULL, observed_at INTEGER NOT NULL) STRICT`);
  const site = 'docs.example';
  const key = 'a'.repeat(64);
  const existingId = 'd'.repeat(64);
  fixture.prepare('INSERT INTO trial_arrival_hints VALUES (?, ?, ?, ?, ?, ?)').run(existingId, site, key, 'main', randomUUID(), Date.now());
  fixture.close();

  const evidence = openExperienceEvidenceStore(file);
  const app = createApp(undefined, undefined, evidence);
  const lookup = async () => (await app.inject({ url: arrivalHintPath, query: { site, key } })).json().hint;
  try {
    expect(await lookup()).toEqual({ id: existingId, area: 'main' });
    evidence.saveEvidence({ kind: 'arrival', site, runId: randomUUID(), proof: { key, destinationKey: 'c'.repeat(64), area: 'main' } });
    expect(await lookup()).toBeNull();

    const outdated = evidence.listHintsForReview(site).find(hint => hint.id !== existingId)!;
    expect(evidence.pauseHint(outdated.id, '旧帮助页已替换')).toBe(true);
    expect(await lookup()).toEqual({ id: existingId, area: 'main' });
    expect(evidence.findHintForReview(outdated.id)?.pausedReason).toBe('旧帮助页已替换');
    expect(evidence.resumeHint(outdated.id)).toBe(true);
    expect(await lookup()).toBeNull();
  } finally {
    await app.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
