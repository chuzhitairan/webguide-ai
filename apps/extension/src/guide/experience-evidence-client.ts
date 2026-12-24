/**
 * 到达线索证据的轻量 HTTP 上报封装（POST `/api/v1/experience/evidence`）。
 * 仅在用户开启经验共享时静默发送，任何网络超时或失败都会吞掉错误，绝不阻塞当前引导。
 */
import { experienceEvidenceUrl } from '@webguide/shared/experience-evidence';
import type { ExperienceEvidence } from '@webguide/shared/experience-evidence';
import { isExperienceSite } from '@webguide/shared/shared-lookup';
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
