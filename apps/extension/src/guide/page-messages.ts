import type { ReadQuery, RecentClick } from '../../../api/src/guide-protocol.js';
import type { PageDecision, PageProof } from './session.js';
import type { CompactState } from './control-messages.js';

export const guidePort = 'webguide-guide';
export const compactGuideTag = 'webguide-compact';
export const dockGuideTag = 'webguide-dock';
export function isGuideUi(element: Element) {
  return element.localName === compactGuideTag || element.localName === dockGuideTag;
}

export type PageCommand =
  | { kind: 'snapshot'; newRound: boolean }
  | { kind: 'read'; queries: ReadQuery[] }
  | { kind: 'apply'; decision: PageDecision }
  | { kind: 'verify'; proofs: PageProof[]; finish?: string; reveal?: true }
  | { kind: 'check-open-context'; targetId?: number }
  | { kind: 'track-scroll'; id?: number }
  | { kind: 'compact'; state?: CompactState }
  | { kind: 'clear' };

export type PageSignal = 'action' | 'guided-action' | 'boundary' | 'hidden' | 'visible' | 'changed' | 'scroll' | 'lost'
  | 'alive' | 'stop-guide';

export type PageRequest = { id: number; command: PageCommand };
export type PageResponse = { id: number; value: unknown } | { event: PageSignal; click?: RecentClick };
