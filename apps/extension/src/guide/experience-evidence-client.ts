/**
 * 脱敏到达证据的轻量 HTTP（超文本传输协议）静默上报封装。
 *
 * 调用方：`session-experience.ts`（在 `verifiedArrival` 构造完到达证据后调用 `shareEvidence`）。
 * 核心能力：上报前核验站点白名单（`isExperienceSite`）与用户共享开关（`sharedExperienceEnabled`），以禁用凭证与自动重定向的 JSON（结构化数据格式）POST 请求提交至 `experienceEvidenceUrl`，限定 2 秒超时并吞掉全部异常以隔离主流程。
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
