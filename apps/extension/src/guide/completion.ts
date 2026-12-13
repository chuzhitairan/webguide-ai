import { goalContent, requestsEditorArrival } from '../../../api/src/guide-protocol.js';
import type { Decision, Requirement, RequirementProof } from '../../../api/src/guide-protocol.js';
import type { PageProof } from './page-messages.js';

export type ArrivalConfirmation = { index: number; text: string };

// 引用必须来自本轮发给模型的证据，之后还要由网页读取实际状态。
export function resolveSubmittedProof(requirement: Requirement | undefined, proof: RequirementProof,
  hasEvidence: (id: number) => boolean): PageProof | undefined {
  const { checks, targetId } = proof;
  if (!requirement || !checks.every(check => hasEvidence(check.id))) return;
  switch (requirement.source) {
    case 'page': case 'disclosure': return { source: requirement.source, checks };
    case 'arrival': return { source: 'arrival', checks, ...(requestsEditorArrival(requirement.quote) ? { editor: true } : {}) };
    case 'point': return targetId !== undefined && hasEvidence(targetId) ? { source: 'point', checks, targetId } : undefined;
    case 'user': return;
  }
}

export function pointScopeIds(proof: Extract<PageProof, { source: 'point' }>): number[] {
  return proof.checks.filter(check => check.field === 'label' && check.id !== proof.targetId).map(check => check.id);
}

export function conflictingPointTargets(decision: Decision, requirements: readonly Requirement[], pointed: ReadonlySet<number>): boolean {
  const targets = new Map<number, number>();
  for (const { index, targetId } of decision.proofs ?? []) {
    if (requirements[index]?.source !== 'point' || pointed.has(index) || targetId === undefined) continue;
    const first = targets.get(index);
    if (first !== undefined && first !== targetId) return true;
    targets.set(index, targetId);
  }
  const onlyTarget = targets.get(0);
  return requirements.length === 1 && onlyTarget !== undefined
    && decision.kind === 'highlight' && decision.targetId !== onlyTarget;
}

const retainedFields = new Set(['checked', 'selected', 'expanded', 'unchanged']);

export function canRetainProof(proof: PageProof): boolean {
  // 同一文档里的到达和控件状态可再次核对，入口位置随当前观察更新。
  if (proof.source === 'arrival') return true;
  return (proof.source === 'page' || proof.source === 'disclosure')
    && proof.checks.some(check => retainedFields.has(check.field))
    && proof.checks.every(check => check.field === 'label' || retainedFields.has(check.field));
}

export function sameRequirement(before: Requirement | undefined, after: Requirement | undefined): boolean {
  return Boolean(before && after && before.source === after.source && before.quote === after.quote && before.result === after.result);
}

export function remapArrivalConfirmation(confirmation: ArrivalConfirmation | undefined,
  before: readonly Requirement[], after: readonly Requirement[]): ArrivalConfirmation | undefined {
  if (!confirmation || !before.length || before.length === after.length) return confirmation;
  // 归并只会合并相邻的原话片段。用旧片段的起点找到承接它的新条件。
  let offset = before.slice(0, confirmation.index).reduce((length, item) => length + goalContent(item.quote).length, 0);
  for (const [index, item] of after.entries()) {
    offset -= goalContent(item.quote).length;
    if (offset < 0) return { ...confirmation, index };
  }
}

export function pendingPageRequirements(requirements: readonly Requirement[], pointed: ReadonlySet<number>): number[] {
  return requirements.flatMap((item, index) => item.source === 'user' || pointed.has(index) ? [] : [index]);
}

function cleanResult(text: string): string { return text.replace(/[。！？.!?]+$/, ''); }

// 这里只决定证据齐全后怎样展示。实际复查和绘制成功后，会话才更新状态。
export function planCompletion(requirements: readonly Requirement[], proofs: ReadonlyMap<number, PageProof>,
  confirmed: ReadonlySet<number>, arrivalConfirmation?: ArrivalConfirmation) {
  // 模型可以任意顺序提交证明，多个入口仍按用户原目标的顺序展示。
  const entrances = [...proofs].flatMap(([index, proof]) => proof.source === 'point' ? [{ index, proof }] : [])
    .sort((a, b) => a.index - b.index);
  const [entrance] = entrances;
  if (entrance && entrances.some(item => item.proof.targetId !== entrance.proof.targetId)) {
    return { kind: 'next-entrance', entrance } as const;
  }
  const userIndex = requirements.findIndex((item, index) =>
    (item.source === 'user' || arrivalConfirmation?.index === index) && !confirmed.has(index));
  if (userIndex >= 0) {
    const verified = requirements.filter((item, index) => item.source !== 'user' && index !== arrivalConfirmation?.index)
      .map(item => cleanResult(item.result));
    const progress = verified.length ? `已核对网页结果，${verified.join('，')}。` : '';
    const result = arrivalConfirmation?.index === userIndex ? arrivalConfirmation.text : requirements[userIndex].result;
    return { kind: 'user-confirmation', entrance, index: userIndex, result, text: progress + '请确认下面这项结果。' } as const;
  }
  const results = requirements.map((item, index) => cleanResult(item.result)
    + (item.source === 'user' || arrivalConfirmation?.index === index ? '（由你确认）' : ''));
  return { kind: 'complete', entrance, text: `已完成。${results.join('，')}。` } as const;
}
