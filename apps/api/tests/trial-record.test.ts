import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { trialRecordPath } from '../src/legacy/trial-record.js';
import type { TrialRecord, TrialSnapshot } from '../src/legacy/trial-record.js';
import { openExperienceEvidenceStore } from '../src/legacy/experience-evidence-store.js';

it('保存符合格式的试用记录，无需试用码，重试和乱序不会覆盖最新进度', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'webguide-trials-'));
  const file = join(directory, 'trials.sqlite');
  const record: TrialRecord = { id: randomUUID(), goal: '查找导出面板', site: 'figma.com',
    outcome: 'blocked', guideStage: 'guiding', modelCalls: 2, experienceEnabled: false, feedback: '高亮了另一个加号' };
  const snapshot: TrialSnapshot = { kind: 'snapshot', id: record.id, revision: 3, site: record.site,
    guideStage: 'paused', modelCalls: 2, experienceEnabled: false, goal: '查找导出面板',
    events: [{ kind: 'stage', atMs: 1200, detail: '未找到导出入口' },
      { kind: 'highlight', atMs: 1201, detail: JSON.stringify({ call: 2, site: 'figma.com', targetId: 3,
        phase: 'next', outcome: 'scope-unverified' }) }] };
  const app = createApp(undefined, undefined, openExperienceEvidenceStore(file));
  const send = (payload: unknown) =>
    app.inject({ method: 'POST', url: trialRecordPath, headers: { 'content-type': 'application/json' },
      payload: JSON.stringify(payload) });
  try {
    try {
      expect((await send({ ...record, site: 'https://figma.com/file/private' })).statusCode).toBe(400);
      expect((await send({ ...record, page: '不应接收的页面内容' })).statusCode).toBe(400);
      expect((await send({ ...record, outcome: ['completed'] })).statusCode).toBe(400);
      expect((await send({ ...snapshot, apiKey: '不可出现在记录里的字段' })).statusCode).toBe(400);
      expect((await send({ ...snapshot, events: [{ ...snapshot.events![0], kind: 'password' }] })).statusCode).toBe(400);
      expect((await send(snapshot)).json()).toEqual({ id: record.id });
      const responses = await Promise.all([send(record), send(record)]);
      expect(responses.map(response => response.statusCode).sort()).toEqual([200, 201]);
      expect(responses.map(response => response.json())).toEqual([{ id: record.id }, { id: record.id }]);
      expect((await send({ ...record, outcome: 'completed' })).statusCode).toBe(409);
      expect((await send({ ...snapshot, revision: 1, guideStage: 'reading', modelCalls: 0 })).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: trialRecordPath })).statusCode).toBe(404);
    } finally {
      await app.close();
    }
    const stored = new DatabaseSync(file, { readOnly: true });
    try {
      const rows = stored.prepare('SELECT site, outcome, payload FROM trial_records').all();
      expect(rows).toEqual([{ site: record.site, outcome: record.outcome, payload: JSON.stringify(record) }]);
      expect(stored.prepare('SELECT payload FROM trial_progress').all()).toEqual([{ payload: JSON.stringify(snapshot) }]);
    } finally {
      stored.close();
    }
  } finally {
    rmSync(file, { force: true });
    rmdirSync(directory);
  }
});
