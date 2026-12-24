/**
 * 【它是干什么的】
 * 脱敏到达证据的轻量 HTTP（网络接口）上报封装，负责把核验过的匿名到达证据静默发往服务端。
 * 【谁会用到它】
 * `session-experience.ts` 在 `verifiedArrival` 构造完到达证据后调用 `shareEvidence`。
 * 【核心做的事】
 * - 隐私与站点准入：发送前先检查站点符合规则（`isExperienceSite`）且用户已开启经验共享（`sharedExperienceEnabled`）。
 * - 安全发包：向 `/api/v1/experience/evidence` 发送 JSON（键值对文本格式）POST 请求，禁用浏览器凭证（`credentials: 'omit'`）与自动重定向。
 * - 失败完全隔离：限定 2 秒超时并吞掉全部网络异常，确保上报成败绝不阻塞或打断当前网页引导。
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
