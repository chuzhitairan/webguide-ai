/**
 * 【它是干什么的】
 * 定义引导过程中的「正常中断原因」「中断异常类」以及「单次模型请求诊断指标」的数据结构，帮助系统把正常打断和真实故障区分开。
 *
 * 【谁会用到它】
 * 被后台 `src/guide/controller.ts`、`src/guide/browser-link.ts` 以及引导会话和模型调用相关模块共同使用。
 *
 * 【核心做的事】
 * - 枚举 `Interruption`（14 种合法中断触发原因，如切标签页、页面跳转、用户主动暂停或停止），避免把正常操作误报为系统出错。
 * - 提供 `GuideInterrupted` 异常类（继承自浏览器标准异常 `DOMException` 并标记为 `AbortError`（主动取消错误）），方便异步流程统一识别并静默收尾。
 * - 定义 `RequestDiagnostic` 结构，记录每次模型请求的最终结果、总耗时、首字节响应头耗时与候选路线采纳情况。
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
