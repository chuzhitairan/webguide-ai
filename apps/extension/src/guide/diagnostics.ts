/**
 * 引导中断异常（`GuideInterrupted`）与单次请求诊断结果类型定义。
 * 区分用户切标签、页面跳转、用户主动停止等正常中断与真正的模型/网络故障，避免误报错误。
 */
import type { ModelFailure } from '@webguide/model-client/guide';
import type { DecisionRejection } from '@webguide/shared/decision';

export type Interruption = 'page-action' | 'page-route' | 'navigation' | 'tab-switch' | 'page-hidden' | 'tab-closed'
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
export type RequestDiagnostic = RequestResult & {
  elapsedMs: number;
  headersMs?: number;
  routeChoice?: { offered: number[]; proposed?: number; accepted?: number };
};
