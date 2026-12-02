import type { ReadQuery, RecentClick } from '../../../api/src/guide-protocol.js';
import type { PageDecision, PageProof } from './session.js';
import type { CompactState } from './control-messages.js';
import type { HighlightDiagnostic, HighlightOutcome } from './diagnostics.js';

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
  | { kind: 'clear'; invalidate?: boolean };

export type PageSignal = 'action' | 'guided-action' | 'boundary' | 'hidden' | 'visible' | 'changed' | 'scroll' | 'lost'
  | 'alive' | 'pause-guide' | 'resume-guide' | 'stop-guide';

export type PageRequest = { id: number; command: PageCommand };
export type PageResponse = { id: number; value: unknown; highlight?: HighlightOutcome } | { event: PageSignal; click?: RecentClick };

export function highlightTarget(command: PageCommand): Omit<HighlightDiagnostic, 'outcome'> | undefined {
  if (command.kind === 'apply') return { targetId: command.decision.targetId, phase: 'next' };
  if (command.kind === 'verify' && command.finish) {
    const point = command.proofs.find(proof => proof.source === 'point');
    if (point) return { targetId: point.targetId, phase: 'finish' };
  }
}
