/**
 * 【它是干什么的】
 * 模型输出的指引被本地协议校验拒收后的「纠错话术翻译器与自动补看策划器」，帮下一轮重试迅速纠正偏差。
 * 【谁会用到它】
 * `model-round.ts` 在捕获 `RejectedGuideDecision`（决策拒收错误）并准备自动重试时调用本模块。
 * 【核心做的事】
 * - 生成纠错提示（`decisionCorrection`）：把格式缺漏、引用不存在的编号、漏写终点条件、开页条件不符等拒收原因，翻译成大模型易懂的简短中文纠错说明。
 * - 推算自动补看（`recoveryQueries`）：针对编号错位、入口未核对或页面快照被截断的情况，对本轮看过的控件补查所属区域（`scope`/`region`），并把用户引号里的名称转成本地搜索（`search`）。
 * - 严守取证边界：失效的未知编号只拿来报诊断原因，绝不拿去向网页发起无效读取；补看结果也只当候选，最终仍由大模型做决定。
 */
import type { DecisionRejection } from '@webguide/shared/decision';
import { pointRoles } from '@webguide/shared/guide-protocol';
import type { Evidence, GuideRequest, InvalidDecisionShape, ReadQuery } from '@webguide/shared/guide-protocol';

const fieldHelp: Record<InvalidDecisionShape['field'], string> = {
  object: '请返回一个导航 JSON 对象。',
  kind: 'kind 缺失或不允许，请从当前协议列出的 kind 中选一个。',
  instruction: '请在 instruction 写一条非空的简短指引。',
  queries: 'queries 要包含 1 到 3 条补看。每条按协议填写 type 和该类型的字段。',
  targetId: 'targetId 要用当前证据中控件的整数编号。',
  scopeId: 'scopeId 要用当前证据中实际包含目标的区域编号。目标唯一时可省略。',
  scrollRegion: 'scrollRegion 要用当前可滚动区域的整数编号。普通文字提示省略它。',
  checks: 'checks 要列出协议规定的核对项，每项包含 id、field 和 equals。',
  index: 'index 要用从 0 开始的条件下标，只有一项时可省略。',
  destination: '开页时填写 destinationId 或链接的整数 targetId，二选一。',
  openPageFields: 'openPage 只填写 kind、入口编号、index 和 requirements。',
};

export function decisionCorrection(rejection: DecisionRejection): string {
  switch (rejection.reason) {
    case 'invalid-shape': return fieldHelp[rejection.field];
    case 'unknown-reference':
      return `上次的 ${rejection.field} 引用了当前证据中没有的编号 ${rejection.id}。从首读或补看结果选择有效编号。`;
    case 'point-target-unverified':
      return '上次选择的位置没有可唯一定位的入口。请核对实际控件和所属区域，再给出下一步。';
    case 'missing-requirements':
      return '上次缺少可核对的终点。请在 requirements 写出原目标的完整条件。首项 start 为 null，再给出 result 和 source。';
    case 'invalid-requirement-index':
      return '上次的 index 没有对应到条件。请用本次要推进的条件下标，只有一项时可省略。';
    case 'point-requirement-mismatch':
      return '先按 goal 核对终点。只要求标出入口时，条件的 source 用 point。若还要操作或实际到达，先给下一步，再核对结果。';
    case 'open-requirement-mismatch':
      return '开页只能推进 arrival 或 page 条件。只找入口时，给出位置或高亮。';
    case 'unverified-destination':
      return '上次的开页入口未核对。请从给出的 destinations 或可用链接中选择，或者用高亮引导用户。';
    case 'keep-without-evidence':
      return '当前没有可保留的指引或有效的完成证明。请给出有依据的一步，或说明缺少的线索。';
    case 'observation-budget':
      return '本轮补看已经结束。请用已有线索给出一步，或明确说明当前卡点。';
    case 'legacy-completion':
      return '请按当前协议提交完成依据。找入口时用 point，已核实的其他结果用 proofs。';
  }
}

export function recoveryQueries(rejection: DecisionRejection, input: Pick<GuideRequest, 'goal' | 'page'>,
  evidence: ReadonlyMap<number, Evidence>): ReadQuery[] {
  if (rejection.reason !== 'unknown-reference' && rejection.reason !== 'point-target-unverified'
    && !input.page.truncated) return [];

  const queries: ReadQuery[] = [];
  const target = 'targetId' in rejection && rejection.targetId !== undefined ? evidence.get(rejection.targetId) : undefined;
  if (target) {
    // 查本轮确实看过的控件。失效编号只用于诊断，不拿去向网页取证。
    queries.push(pointRoles.has(target.role) ? { type: 'inspect', id: target.id, property: 'scope' }
      : { type: 'region', id: target.id, includeOffscreen: true });
  }
  // 用户用引号点名的对象可以直接本地查找。结果只提供候选，仍由模型选择下一步。
  const names = input.goal.matchAll(/[“「『"]([^“”「」『』"\r\n]{2,120})[”」』"]/gu);
  for (const [, name] of names) {
    if (name.trim()) queries.push({ type: 'search', query: name.trim() });
  }
  return queries;
}
