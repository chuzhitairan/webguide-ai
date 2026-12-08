import type { Evidence, LookupSuggestion, ReadQuery, ReadResult, RecentClick } from '../../../api/src/guide-protocol.js';
import type { PageDecision, PageProof } from './session.js';
import type { CompactState } from './control-messages.js';
import type { HighlightDiagnostic, HighlightOutcome } from './diagnostics.js';
import type { RecalledHeadingSize, SizeDirection } from './learned-experience.js';
import type { ScopedEntrance, ScopedLookup } from './experience-map.js';

export const guidePort = 'webguide-guide';
export const compactGuideTag = 'webguide-compact';
export const dockGuideTag = 'webguide-dock';
export function isGuideUi(element: Element) {
  return element.localName === compactGuideTag || element.localName === dockGuideTag;
}

// 后台通过浏览器端口发命令，页面脚本在当前文档读取控件和绘制指引。
export type PageCommand =
  | { kind: 'snapshot'; newRound: boolean; goal?: string }
  | { kind: 'read'; queries: ReadQuery[] }
  | { kind: 'recall'; entries: RecalledHeadingSize[]; show?: true }
  | { kind: 'recall-entrances'; entries: ScopedEntrance[]; lookups?: ScopedLookup[]; allowRepeat?: true }
  | { kind: 'apply'; decision: PageDecision }
  | { kind: 'verify'; proofs: PageProof[]; finish?: string; reveal?: true; learnHeadingSize?: SizeDirection; learnEntrance?: true;
    learnLookup?: LookupSuggestion }
  | { kind: 'check-open-context'; targetId?: number }
  | { kind: 'track-scroll'; id?: number }
  | { kind: 'compact'; state?: CompactState }
  | { kind: 'clear'; invalidate?: boolean };

export type PageSignal = 'action' | 'guided-action' | 'boundary' | 'hidden' | 'visible' | 'changed' | 'scroll' | 'lost'
  | 'alive' | 'pause-guide' | 'resume-guide' | 'stop-guide';

export type PageRequest = { id: number; command: PageCommand };
export type PageResponse = { id: number; value: unknown; highlight?: HighlightOutcome } | { event: PageSignal; click?: RecentClick };
export type ExperienceRecall = { reads: ReadResult[]; possible: RecalledHeadingSize[]; shown?: { instruction: string; target: Evidence } };
export type EntranceRecall = { reads: ReadResult[]; completed?: { text: string; targetId: number }; refresh?: true;
  sharedLookup?: { id: string; candidates: number[] } };

export function highlightTarget(command: PageCommand): Omit<HighlightDiagnostic, 'outcome'> | undefined {
  if (command.kind === 'apply') return { targetId: command.decision.targetId, phase: 'next' };
  if (command.kind === 'verify' && command.finish) {
    const point = command.proofs.find(proof => proof.source === 'point');
    if (point) return { targetId: point.targetId, phase: 'finish' };
  }
}
