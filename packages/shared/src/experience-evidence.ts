import { isExperienceKey, parseArrivalEvidence, verifiedArrivalKind } from './arrival-hint.js';
import type { ArrivalEvidence } from './arrival-hint.js';
import { hostedOrigin } from './hosted.js';
import { isExperienceSite } from './shared-lookup.js';

export const experienceEvidencePath = '/api/v1/experience/evidence';
export const experienceEvidenceUrl = hostedOrigin + experienceEvidencePath;

type EvidenceSource = { site: string; runId: string };
export type ExperienceEvidence = EvidenceSource & (
  | { kind: 'outcome'; id: string; outcome: 'matched' | 'mismatch' }
  | { kind: 'arrival'; proof: ArrivalEvidence; hintId?: string }
);

// 只接收核验结果及其编号。任务原文、模型回复和完整操作经过不在这个协议里。
export function parseExperienceEvidence(input: unknown): ExperienceEvidence | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const value = input as Partial<ExperienceEvidence>;
  const { kind, site, runId } = value;
  if (!isExperienceSite(site) || typeof runId !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(runId)) return;
  const size = Object.keys(input).length;
  if (kind === 'outcome' && size === 5 && isExperienceKey(value.id) && (value.outcome === 'matched' || value.outcome === 'mismatch')) {
    return { kind, site, runId, id: value.id, outcome: value.outcome };
  }
  if (kind !== 'arrival' || size !== (value.hintId === undefined ? 4 : 5) || !value.proof
    || Object.keys(value.proof).length !== 3 || value.hintId !== undefined && !isExperienceKey(value.hintId)) return;
  const proof = parseArrivalEvidence({ ...value.proof, kind: verifiedArrivalKind });
  if (proof) return { kind, site, runId, proof, hintId: value.hintId };
}
