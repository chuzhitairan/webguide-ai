import type { ReadQuery, RecentClick } from '../../../api/src/guide-protocol.js';
import type { PageDecision, PageProof } from './session.js';

export const guidePort = 'webguide-guide';

export type PageCommand =
  | { kind: 'snapshot'; newRound: boolean }
  | { kind: 'read'; queries: ReadQuery[] }
  | { kind: 'apply'; decision: PageDecision }
  | { kind: 'verify'; proofs: PageProof[]; finish?: string; reveal?: true }
  | { kind: 'check-open-context'; targetId?: number }
  | { kind: 'track-scroll'; id?: number }
  | { kind: 'clear' };

export type PageSignal = 'action' | 'guided-action' | 'boundary' | 'hidden' | 'visible' | 'changed' | 'scroll' | 'lost';

export type PageRequest = { id: number; command: PageCommand };
export type PageResponse = { id: number; value: unknown } | { event: PageSignal; click?: RecentClick };
