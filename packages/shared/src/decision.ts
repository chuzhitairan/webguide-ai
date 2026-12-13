import { acceptsRequirements, explicitTermsMissingFrom, matchesEvidenceCheck, parseModelDecision, pointRoles,
  requestsEditorArrival } from './guide-protocol.js';
import type { Decision, Evidence, EvidenceCheck, GuideRequest, InvalidDecisionShape } from './guide-protocol.js';
import type { VerifiedDestination } from './experience-catalog.js';

export type DecisionRejection = InvalidDecisionShape
  | { reason: 'unknown-reference'; field: 'targetId' | 'scopeId' | 'queryId' | 'scrollRegion' | 'checks.id'; id: number; targetId?: number }
  | { reason: 'point-target-unverified'; targetId: number }
  | { reason: 'missing-requirements' | 'invalid-requirement-index' | 'point-requirement-mismatch' | 'open-requirement-mismatch'
      | 'unverified-destination' | 'keep-without-evidence' | 'observation-budget' | 'legacy-completion' };

function pointTarget(candidate: Evidence, evidence: Map<number, Evidence>): Evidence | undefined {
  if (pointRoles.has(candidate.role)) return candidate;
  if (!candidate.label) return;
  // 模型可能选到条目容器。只有其中唯一的同名控件可作为该条目的入口。
  const controls = [...evidence.values()].filter(node => node.available && pointRoles.has(node.role)
    && node.label === candidate.label && (node.region === candidate.id || node.object === candidate.id));
  if (controls.length === 1) return controls[0];
}

function missingEntranceLiterals(targetId: number, goal: string, input: GuideRequest, evidence: Map<number, Evidence>) {
  const binding = input.reads.find(read => read.entrance && read.query.type === 'inspect' && read.query.id === targetId)?.entrance;
  if (!binding) return [];
  const names = [input.page.site];
  for (const node of evidence.values()) {
    if (!node.available) continue;
    let scope = node.region;
    let depth = 0;
    while (scope !== undefined && scope !== binding.scopeId && depth++ < 12) scope = evidence.get(scope)?.region;
    if (node.id === targetId || node.id === binding.scopeId || node.id === binding.subjectId || node.id === binding.witnessId
      || scope === binding.scopeId) {
      names.push(node.label);
    }
  }
  return explicitTermsMissingFrom(goal, names);
}

// 旧提示提供语境，不授予旧编号任何权限。页面脚本在绘制前再次检查实际目标。
export function checkDecision(value: unknown, input: GuideRequest,
  destinations: readonly VerifiedDestination[] = [], allowPageLinks = false): Decision | DecisionRejection {
  const parsed = parseModelDecision(value, input.goal);
  if ('reason' in parsed) return parsed;
  const { requirements: declared, proofs: candidates, lookup, ...decision } = parsed;
  // 明确要求打开编辑界面时，收尾按实际到达核对。
  const proposed = declared?.map(item => requestsEditorArrival(item.quote) && item.source !== 'arrival'
    ? { ...item, source: 'arrival' as const } : item);

  const evidence = new Map(input.page.nodes.map(node => [node.id, node]));
  for (const result of input.reads) {
    for (const node of result.nodes) evidence.set(node.id, node);
  }
  const known = (id: number | undefined) => id === undefined || evidence.has(id);
  const needsExpansion = (id: number) => input.reads.some(read => read.expandFirst?.includes(id));
  const requirements = proposed && input.requirements
    && acceptsRequirements(input.goal, proposed, input.requirements, input.reviewRequirements, input.verifiedRequirements) ? proposed : undefined;
  const active = requirements ?? input.requirements;
  if (decision.kind === 'highlight' && decision.routeId !== undefined) {
    const route = input.reads.find(read => read.interaction?.id === decision.routeId
      && read.query.type === 'inspect' && read.query.id === decision.targetId)?.interaction;
    // 模型可以给出普通高亮，但没有当前路线、完整状态任务或明确选项时，不能接续整条路线。
    const stateTask = active?.length && active.every(item => item.source === 'page' || item.source === 'disclosure');
    const labels = route?.steps.flatMap(step => [step.control.label, step.region?.label ?? '', step.object?.label ?? '']) ?? [];
    const applicable = route && !input.userAnswer && !needsExpansion(decision.targetId) && !explicitTermsMissingFrom(input.goal, labels).length;
    // 路线和第一步已对上时，请模型补齐遗漏的终点。最后一次请求仍可交付普通高亮。
    if (applicable && known(decision.scopeId) && input.requirements?.length === 0 && !active?.length && !input.finishOnly) {
      return { reason: 'missing-requirements' };
    }
    if (!applicable || !stateTask) delete decision.routeId;
  }
  const proofs = (candidates ?? []).flatMap(proof => {
    const condition = active?.[proof.index];
    if (!condition || condition.source === 'user' || !proof.checks.every(check => known(check.id))) return [];
    if (!proof.checks.every(check => check.field !== 'fontSize'
      || (condition.source === 'page' && matchesEvidenceCheck(evidence.get(check.id)!, check)))) return [];
    if (condition.source === 'point') return !requestsEditorArrival(condition.quote)
      && proof.targetId !== undefined && known(proof.targetId)
      && !needsExpansion(proof.targetId)
      && !missingEntranceLiterals(proof.targetId, condition.quote, input, evidence).length ? [proof] : [];
    return [{ index: proof.index, checks: proof.checks }];
  });
  const conditions = requirements ? { requirements } : {};
  if (decision.kind === 'openPage') {
    const index = decision.index ?? (active?.length === 1 ? 0 : undefined);
    if (!active?.length) return { reason: 'missing-requirements' };
    if (index === undefined || !active[index]) return { reason: 'invalid-requirement-index' };
    const source = active?.[index]?.source;
    const previousSource = input.requirements?.[index]?.source;
    // 开页可以是状态任务的途中一步。仅找入口和需要用户确认的条件不触发跳转。
    if ((source !== 'arrival' && source !== 'page') || previousSource === 'point' || previousSource === 'user') {
      return { reason: 'open-requirement-mismatch' };
    }
    if ('targetId' in decision && allowPageLinks && !known(decision.targetId)) {
      return { reason: 'unknown-reference', field: 'targetId', id: decision.targetId };
    }
    const link = 'targetId' in decision && allowPageLinks ? evidence.get(decision.targetId) : undefined;
    const destination = 'destinationId' in decision ? destinations.find(entry => entry.id === decision.destinationId)
      : link?.role === 'link' && link.available ? { targetId: link.id, title: link.label } : undefined;
    return destination ? { kind: decision.kind, destination, index, ...conditions } : { reason: 'unverified-destination' };
  }
  if (decision.kind === 'point') {
    const index = decision.index ?? (active?.length === 1 ? 0 : undefined);
    if (!active?.length) return { reason: 'missing-requirements' };
    if (index === undefined || !active[index]) return { reason: 'invalid-requirement-index' };
    const condition = active[index];
    if (condition.source !== 'point' || requestsEditorArrival(condition.quote)) return { reason: 'point-requirement-mismatch' };
    const candidate = evidence.get(decision.targetId);
    if (!candidate) return { reason: 'unknown-reference', field: 'targetId', id: decision.targetId };
    if (decision.scopeId !== undefined && !known(decision.scopeId)) {
      return { reason: 'unknown-reference', field: 'scopeId', id: decision.scopeId, targetId: candidate.id };
    }
    const target = pointTarget(candidate, evidence);
    if (!target) return { reason: 'point-target-unverified', targetId: candidate.id };
    const targetId = target.id;
    const scopeId = decision.scopeId ?? (targetId !== candidate.id ? candidate.id : undefined);
    if (needsExpansion(targetId)) {
      return { kind: 'highlight', targetId, ...(scopeId === undefined ? {} : { scopeId }), ...conditions,
        needsNewEvidence: true, instruction: `请先展开「${target.label}」。`,
        proofs: proofs.filter(proof => proof.index !== index) };
    }
    const missing = missingEntranceLiterals(targetId, condition.quote, input, evidence);
    if (missing.length) {
      return { kind: 'highlight', targetId, ...(scopeId === undefined ? {} : { scopeId }), ...conditions,
        needsNewEvidence: true, instruction: `已标出「${target.label}」，请核对这里是否有「${missing.join('、')}」相关选项。`,
        proofs: proofs.filter(proof => proof.index !== index) };
    }

    // 依据来自本轮观察。浏览器仍要复查可见性、可用性和同名控件的归属，再画最后一个蓝框。
    const checks: EvidenceCheck[] = [{ id: targetId, field: 'label', equals: target.label }];
    const scope = scopeId === undefined ? undefined : evidence.get(scopeId);
    if (scope) checks.push({ id: scope.id, field: 'label', equals: scope.label });
    return { kind: 'highlight', targetId, ...(scopeId === undefined ? {} : { scopeId }),
      instruction: condition.result, ...conditions, ...(lookup ? { lookup } : {}),
      proofs: [{ index, targetId, checks }, ...proofs.filter(proof => proof.index !== index)] };
  }
  const reply = { ...decision, ...conditions, ...(proofs.length ? { proofs } : {}) };

  switch (decision.kind) {
    case 'keep':
      return input.previous || proofs.length || input.verifiedRequirements?.length || (active?.length && active.every(item => item.source === 'user'))
        ? reply : { reason: 'keep-without-evidence' };
    case 'observe': {
      if (input.finishOnly) return { reason: 'observation-budget' };
      for (const query of decision.queries) {
        const id = query.type === 'search' ? query.region : query.id;
        if (id !== undefined && !known(id)) return { reason: 'unknown-reference', field: 'queryId', id };
      }
      return reply;
    }
    case 'highlight': {
      if (!known(decision.targetId)) return { reason: 'unknown-reference', field: 'targetId', id: decision.targetId };
      if (decision.scopeId !== undefined && !known(decision.scopeId)) {
        return { reason: 'unknown-reference', field: 'scopeId', id: decision.scopeId, targetId: decision.targetId };
      }
      return needsExpansion(decision.targetId) ? { ...reply, needsNewEvidence: true } : reply;
    }
    case 'message':
      if (decision.scrollRegion !== undefined && !known(decision.scrollRegion)) {
        return { reason: 'unknown-reference', field: 'scrollRegion', id: decision.scrollRegion };
      }
      return reply;
    case 'complete': {
      if (input.requirements !== undefined) return { reason: 'legacy-completion' };
      if (decision.targetId !== undefined && !known(decision.targetId)) {
        return { reason: 'unknown-reference', field: 'targetId', id: decision.targetId };
      }
      const missingCheck = decision.checks.find(check => !evidence.has(check.id));
      return missingCheck ? { reason: 'unknown-reference', field: 'checks.id', id: missingCheck.id } : reply;
    }
    default:
      return reply;
  }
}

// 旧版代理和外部调用只需要通过的决定。
export function validateDecision(value: unknown, input: GuideRequest,
  destinations: readonly VerifiedDestination[] = [], allowPageLinks = false): Decision | undefined {
  const result = checkDecision(value, input, destinations, allowPageLinks);
  return 'kind' in result ? result : undefined;
}
