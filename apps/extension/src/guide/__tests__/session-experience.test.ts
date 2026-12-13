import { expect, it, vi } from 'vitest';
import type { SharedInteraction } from '../../../../api/src/shared-lookup.js';
import { shareEvidence } from '../experience-evidence-client.js';
import { loadSessionExperience } from '../session-experience.js';
import { sharedExperienceFor } from '../shared-lookups.js';

vi.mock('../experience-evidence-client.js', () => ({ shareEvidence: vi.fn() }));
vi.mock('../shared-lookups.js', () => ({ prepareSharedLookups: vi.fn(), sharedExperienceFor: vi.fn() }));

it('换站后按经验原站点提交核验结果，任务结束后丢弃过期结果', async () => {
  const route: SharedInteraction = { kind: 'interaction', id: 'a'.repeat(64), site: 'docs.example', expiresAt: Date.now() + 1000,
    steps: [{ control: { label: 'Compact view', role: 'checkbox' }, field: 'checked', before: false, after: true }] };
  vi.mocked(sharedExperienceFor).mockImplementation(async site => site === route.site ? [route] : []);
  const runId = '572f9234-d792-43ae-9b5b-0bc755357592';
  let current = true;
  const experience = await loadSessionExperience('portal.example', '打开设置', runId, () => current);
  await experience.interactionExperience?.recallShared?.(route.site);
  experience.reportExperienceOutcome?.(route.id, 'matched');
  current = false;
  experience.reportExperienceOutcome?.(route.id, 'mismatch');
  expect(shareEvidence).toHaveBeenCalledExactlyOnceWith({ kind: 'outcome', site: route.site, id: route.id, outcome: 'matched', runId });
});
