import { expect, it } from 'vitest';
import { guideFeedbackLimit } from '@webguide/shared/guide-protocol';
import { formatGuideFeedback } from '../model-round.js';

it.each([499, 500, 501])('纠错说明长度为 %i 时仍符合请求协议', length => {
  const correction = '错'.repeat(length);
  const feedback = formatGuideFeedback('上一轮的说明', correction);

  expect(feedback).toBe(correction.slice(0, guideFeedbackLimit));
});

it('纠错说明较短时用剩余空间保留旧反馈，并计入换行', () => {
  const correction = '请重新核对目标。';
  const feedback = formatGuideFeedback('旧'.repeat(600), correction);

  expect(feedback).toBe('旧'.repeat(guideFeedbackLimit - correction.length - 1) + '\n' + correction);
  expect(formatGuideFeedback('旧'.repeat(600))).toBe('旧'.repeat(guideFeedbackLimit));
});
