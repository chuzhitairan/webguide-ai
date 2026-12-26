/**
 * 跨页到达核验证据（`/api/v1/experience/evidence`）的协议路径与运行时校验器。
 *
 * 仅允许上报经浏览器核验的脱敏到达摘要与页面区域类别，拒绝夹带任务原文或完整操作轨迹的载荷。
 */
import { isExperienceKey, parseArrivalEvidence, verifiedArrivalKind } from './arrival-hint.js';
import type { ArrivalEvidence } from './arrival-hint.js';
import { hostedOrigin } from './hosted.js';
import { isExperienceSite } from './shared-lookup.js';

export const experienceEvidencePath = '/api/v1/experience/evidence';
export const experienceEvidenceUrl = hostedOrigin + experienceEvidencePath;

// 仅接收经过浏览器核验的跨页到达线索（经验目录条目的命中/失配核验已统一迁至 /api/v2/experience/outcomes）。
export type ExperienceEvidence = {
  kind: 'arrival';
  site: string;
  runId: string;
  proof: ArrivalEvidence;
  hintId?: string;
};

// 只接收脱敏摘要与区域类别。任务原文、模型回复和完整操作经过不在这个协议里。
export function parseExperienceEvidence(input: unknown): ExperienceEvidence | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const value = input as Partial<ExperienceEvidence>;
  const { kind, site, runId } = value;
  if (kind !== 'arrival' || !isExperienceSite(site) || typeof runId !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(runId)) return;
  const size = Object.keys(input).length;
  if (size !== (value.hintId === undefined ? 4 : 5) || !value.proof
    || Object.keys(value.proof).length !== 3 || value.hintId !== undefined && !isExperienceKey(value.hintId)) return;
  const proof = parseArrivalEvidence({ ...value.proof, kind: verifiedArrivalKind });
  if (proof) return { kind, site, runId, proof, hintId: value.hintId };
}
