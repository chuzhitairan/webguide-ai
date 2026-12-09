import type { DecisionRejection, ModelFailure } from '../../../api/src/guide.js';

export type Interruption = 'page-action' | 'navigation' | 'tab-switch' | 'page-hidden' | 'tab-closed'
  | 'connection-lost' | 'target-lost' | 'new-round' | 'user-pause' | 'user-stop' | 'task-replaced' | 'window-closed' | 'task-complete';

export class GuideInterrupted extends DOMException {
  constructor(readonly trigger: Interruption) {
    super('引导上下文已切换。', 'AbortError');
  }
}

export type RequestResult = ModelFailure
  | { outcome: 'guide-interrupted'; trigger?: Interruption }
  | { outcome: 'decision-rejected'; rejection: DecisionRejection }
  | { outcome: 'ok' | 'web-sources' | 'search-no-sources' | 'request-deadline' | 'round-deadline'
    | 'input-rejected' | 'unexpected-error' };
export type RequestDiagnostic = RequestResult & { elapsedMs: number; headersMs?: number };

export type HighlightOutcome = 'shown' | 'target-missing' | 'target-unavailable' | 'not-in-viewport' | 'clipped'
  | 'hit-test-mismatch' | 'scope-unverified' | 'page-hidden' | 'stale-page' | 'page-disconnected' | 'page-error'
  | 'not-rendered' | 'completion-check-failed' | 'stale-decision' | 'kept-current-highlight' | 'missing-evidence'
  | 'checking-proof-first' | 'conflicting-proof';

export type HighlightDiagnostic = { targetId: number; phase: 'next' | 'finish'; outcome: HighlightOutcome };
