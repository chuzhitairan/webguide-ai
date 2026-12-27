/**
 * 跨页到达提示（`/api/v1/experience/arrival-hint`）的共享协议常量与校验器。
 *
 * 定义 64 位十六进制经验键（SHA-256 摘要）及脱敏到达证据、到达区域提示的运行时格式校验。
 */
import { hostedOrigin } from './hosted.js';

export const arrivalHintPath = '/api/v1/experience/arrival-hint';
export const arrivalHintUrl = hostedOrigin + arrivalHintPath;
export const verifiedArrivalKind = 'verified-arrival';

const areas = ['main', 'navigation', 'complementary', 'page'] as const;
export type ArrivalEvidence = { key: string; destinationKey: string; area: typeof areas[number] };
export type ArrivalHint = { id: string; area: ArrivalEvidence['area'] };

export function isExperienceKey(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

export function parseArrivalEvidence(value: unknown): ArrivalEvidence | undefined {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 4) return;
  const { kind, key, destinationKey, area } = value as Partial<ArrivalEvidence> & { kind?: unknown };
  if (kind === verifiedArrivalKind && isExperienceKey(key) && isExperienceKey(destinationKey) && area && areas.includes(area)) {
    return { key, destinationKey, area };
  }
}

export function parseArrivalHint(value: unknown): ArrivalHint | undefined {
  if (!value || typeof value !== 'object') return;
  const { id, area } = value as Partial<ArrivalHint>;
  if (isExperienceKey(id) && area && areas.includes(area)) return { id, area };
}
