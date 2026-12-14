import type { Locator, Page, TestInfo } from '@playwright/test';
import type { EvalStrategy } from '@webguide/shared/harness-eval';

export const evalTag = { tag: '@harness-eval' } as const;

// 只读取扩展的终态文本与独立 DOM 断言的布尔值，报告里不包含网页或目标内容。
export async function reportEval(info: TestInfo, input: { caseId: string; strategy: EvalStrategy; panel: Page;
  truth: boolean; expected?: 'complete' | 'blocked'; highlightMs: number | null; calls: number }) {
  if (!process.env.WG_EVAL_CAPTURE) return;
  const announced = (await input.panel.getByRole('status').textContent())?.startsWith('已完成') ?? false;
  const { caseId, strategy, truth, highlightMs, calls } = input;
  await info.attach('eval-trial', { contentType: 'application/json', body: JSON.stringify({ caseId, trial: info.repeatEachIndex + 1,
    strategy, expected: input.expected ?? 'complete', truth, announced, highlightMs, calls, tokens: calls === 0 ? 0 : null }) });
}

export async function correctVisible(target: Locator) {
  return target.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return element.classList.contains('driver-active-element') && rect.height > 0 && rect.width > 0
      && rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
  });
}
