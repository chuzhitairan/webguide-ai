import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { trialRecordPath } from '../src/trial-record.js';
import type { TrialRecord } from '../src/trial-record.js';
import { openTrialStore } from '../src/trial-store.js';

it('只保存获准的试用记录，重试不重复写入，并可在关闭服务后读回', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'webguide-trials-'));
  const file = join(directory, 'trials.sqlite');
  const token = 'trial-code-in-unit-test-0000';
  const record: TrialRecord = { id: randomUUID(), goal: '查找导出面板', site: 'figma.com',
    outcome: 'blocked', guideStage: 'guiding', modelCalls: 2, experienceEnabled: false, feedback: '高亮了另一个加号' };
  const app = createApp(undefined, undefined, { token, store: openTrialStore(file) });
  const send = (payload: unknown, authorization = 'Bearer ' + token) =>
    app.inject({ method: 'POST', url: trialRecordPath, headers: { authorization, 'content-type': 'application/json' },
      payload: JSON.stringify(payload) });
  try {
    try {
      expect((await send(record, 'Bearer wrong')).statusCode).toBe(401);
      expect((await send({ ...record, site: 'https://figma.com/file/private' })).statusCode).toBe(400);
      expect((await send({ ...record, page: '不应接收的页面内容' })).statusCode).toBe(400);
      expect((await send({ ...record, outcome: ['completed'] })).statusCode).toBe(400);
      const responses = await Promise.all([send(record), send(record)]);
      expect(responses.map(response => response.statusCode).sort()).toEqual([200, 201]);
      expect(responses.map(response => response.json())).toEqual([{ id: record.id }, { id: record.id }]);
      expect((await send({ ...record, outcome: 'completed' })).statusCode).toBe(409);
      expect((await app.inject({ method: 'GET', url: trialRecordPath })).statusCode).toBe(404);
    } finally {
      await app.close();
    }
    const stored = new DatabaseSync(file, { readOnly: true });
    try {
      const rows = stored.prepare('SELECT site, outcome, payload FROM trial_records').all();
      expect(rows).toEqual([{ site: record.site, outcome: record.outcome, payload: JSON.stringify(record) }]);
    } finally {
      stored.close();
    }
  } finally {
    rmSync(file, { force: true });
    rmdirSync(directory);
  }
});
