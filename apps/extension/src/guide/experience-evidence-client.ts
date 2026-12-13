import { experienceEvidenceUrl } from '../../../api/src/experience-evidence.js';
import type { ExperienceEvidence } from '../../../api/src/experience-evidence.js';
import { isExperienceSite } from '../../../api/src/shared-lookup.js';
import { sharedExperienceEnabled } from './sharing-preferences.js';

// 共享经验的核验结果可独立提交。网络失败时继续引导。
export async function shareEvidence(evidence: ExperienceEvidence) {
  try {
    if (!isExperienceSite(evidence.site) || !await sharedExperienceEnabled()) return;
    await fetch(experienceEvidenceUrl, {
      method: 'POST', credentials: 'omit', redirect: 'error', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(evidence), signal: AbortSignal.timeout(2_000),
    });
  } catch { /* 经验共享无需阻塞引导。 */ }
}
