import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { arrivalHintPath } from '@webguide/shared/arrival-hint';
import { experienceEvidencePath } from '@webguide/shared/experience-evidence';
import { sharedLookupLifetimeMs } from '@webguide/shared/shared-lookup';
import { createApp } from '../src/app.js';
import { createMemoryArrivalHintStore } from '../src/governance/arrival-hints.js';

it('仅接收到达证据并校验字段，命中线索时同一轮引导不会重复计数', async () => {
  const hints = createMemoryArrivalHintStore();
  const app = createApp(undefined, undefined, hints);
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
    const hint = (await hints.arrivalHint(site, proof.key))!;
    expect(hint).toEqual({ id: expect.stringMatching(/^[a-f0-9]{64}$/), area: 'main' });

    await post({ ...arrival, hintId: otherId });
    expect((await hints.experienceOutcomes(site)).get(hint.id)).toBeUndefined();

    const replay = { ...arrival, runId: randomUUID(), hintId: hint.id };
    await post(replay);
    await post(replay);
    expect((await hints.experienceOutcomes(site)).get(hint.id)).toEqual({ matched: 1, mismatch: 0 });
  } finally {
    await app.close();
  }
});

it('提炼到达线索，冲突时暂停提示并在旧线索过期后恢复', async () => {
  const clock = vi.spyOn(Date, 'now');
  const now = Date.now();
  clock.mockReturnValue(now);
  const hints = createMemoryArrivalHintStore();
  const app = createApp(undefined, undefined, hints);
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

it('停用过时的到达线索后可使用剩余线索，恢复后重新检查冲突', async () => {
  const hints = createMemoryArrivalHintStore();
  const app = createApp(undefined, undefined, hints);
  const site = 'docs.example';
  const key = 'a'.repeat(64);
  const lookup = async () => (await app.inject({ url: arrivalHintPath, query: { site, key } })).json().hint;
  try {
    await hints.saveEvidence({ kind: 'arrival', site, runId: randomUUID(), proof: { key, destinationKey: 'b'.repeat(64), area: 'main' } });
    const first = (await lookup()) as { id: string; area: string };
    expect(first).toMatchObject({ area: 'main' });

    await hints.saveEvidence({ kind: 'arrival', site, runId: randomUUID(), proof: { key, destinationKey: 'c'.repeat(64), area: 'main' } });
    expect(await lookup()).toBeNull();

    const outdated = (await hints.listHintsForReview(site)).find(hint => hint.id !== first.id)!;
    expect(await hints.pauseHint(outdated.id, '旧帮助页已替换')).toBe(true);
    expect(await lookup()).toEqual(first);
    expect((await hints.findHintForReview(outdated.id))?.pausedReason).toBe('旧帮助页已替换');
    expect(await hints.resumeHint(outdated.id)).toBe(true);
    expect(await lookup()).toBeNull();
  } finally {
    await app.close();
  }
});
