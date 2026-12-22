import { expect, it, vi } from 'vitest';
import type { GovernedSharedExperience } from '@webguide/shared/shared-lookup';
import { loadSessionExperience } from '../session-experience.js';
import { issueDistributionCredential, reportGovernedOutcome, sharedExperienceFor } from '../shared-lookups.js';

vi.mock('../experience-evidence-client.js', () => ({ shareEvidence: vi.fn() }));
vi.mock('../shared-lookups.js', () => ({
  prepareSharedLookups: vi.fn(),
  sharedExperienceFor: vi.fn(),
  issueDistributionCredential: vi.fn(),
  reportGovernedOutcome: vi.fn(),
  contributeSharedExperience: vi.fn(),
}));

it('换站后按经验原站点与版本领取凭据并提交核验结果，任务结束后丢弃过期结果', async () => {
  const versionId = '6f23c160-0a6c-4a38-8d2e-6d92f20b9f42';
  const credential = 'b'.repeat(64);
  const route: GovernedSharedExperience = {
    kind: 'interaction', id: 'a'.repeat(64), versionId, site: 'docs.example', expiresAt: Date.now() + 60_000,
    steps: [{ control: { label: 'Compact view', role: 'checkbox' }, field: 'checked', before: false, after: true }],
  };
  vi.mocked(sharedExperienceFor).mockImplementation(async site => site === route.site ? [route] : []);
  vi.mocked(issueDistributionCredential).mockResolvedValue({ credential, expiresAt: Date.now() + 60_000 });
  vi.mocked(reportGovernedOutcome).mockResolvedValue();

  const runId = '572f9234-d792-43ae-9b5b-0bc755357592';
  let current = true;
  const experience = await loadSessionExperience('portal.example', '打开设置', runId, () => current);
  await experience.interactionExperience?.recallShared?.(route.site);
  experience.markExperienceUsed?.(route.id);
  experience.reportExperienceOutcome?.(route.id, 'matched');
  current = false;
  experience.reportExperienceOutcome?.(route.id, 'mismatch');

  await vi.waitFor(() => {
    expect(reportGovernedOutcome).toHaveBeenCalledExactlyOnceWith(route.site, route.id, versionId, credential, 'matched');
  });
  expect(issueDistributionCredential).toHaveBeenCalledExactlyOnceWith(route.site, route.id, versionId);
});
