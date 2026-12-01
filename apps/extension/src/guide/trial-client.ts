import { trialRecordUrl } from '../../../api/src/trial-record.js';
import type { TrialRecord, TrialSnapshot } from '../../../api/src/trial-record.js';
import type { Decision, Evidence, GuideRequest } from '../../../api/src/guide-protocol.js';

export const trialConsentKey = 'webguide-trial-consent';
export const trialProgressMessage = 'webguide-trial-progress';

export function describeModelStep(model: string, input: GuideRequest, result: Decision | { kind: 'webSources' } | undefined) {
  const targetId = result && 'targetId' in result ? result.targetId : undefined;
  const reason = result && 'instruction' in result ? result.instruction.slice(0, 240) : undefined;
  const candidates = [...input.reads.flatMap(read => read.nodes), ...input.page.nodes];
  const target = targetId === undefined ? undefined : candidates.find(node => node.id === targetId);
  const evidence = (node: Evidence) => ({ id: node.id, role: node.role, label: node.label.slice(0, 75), region: node.region,
    viewport: node.viewport, available: node.available, selected: node.selected, checked: node.checked, expanded: node.expanded });
  // 选中的控件优先写入，便于对照模型看到的线索与最终判断。
  return JSON.stringify({ model: model.slice(0, 100), site: input.page.site, title: input.page.title.slice(0, 100),
    decision: result?.kind ?? 'failed', target: target && evidence(target), reason,
    visibleCount: input.page.nodes.length, observationTruncated: input.page.truncated,
    evidence: input.page.nodes.slice(0, 20).map(evidence),
    reads: input.reads.slice(0, 3).map(read => ({ query: read.query, status: read.status, count: read.nodes.length,
      evidence: read.nodes.slice(0, 4).map(evidence) })) });
}

export async function sendTrial(payload: TrialSnapshot | TrialRecord): Promise<'saved' | 'conflict' | 'failed'> {
  try {
    const response = await fetch(trialRecordUrl, {
      method: 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(8_000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (response.status === 409) return 'conflict';
    return response.ok && (await response.json()).id === payload.id ? 'saved' : 'failed';
  } catch {
    return 'failed';
  }
}
