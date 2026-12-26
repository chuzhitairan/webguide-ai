/**
 * 引导流程的中断原因枚举、中断异常类与单次模型请求诊断指标定义。
 *
 * 调用方：`src/guide/controller.ts`、`src/guide/browser-link.ts` 及引导会话与模型请求模块。
 * 核心能力：定义 14 种合法中断类型 `Interruption`、继承 `DOMException`（标准文档异常）并标记 `AbortError`（主动取消错误）的 `GuideInterrupted` 异常类，以及记录结果与耗时的 `RequestResult` / `RequestDiagnostic`。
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
