/**
 * 旧版 v1 试用记录（`/api/v1/trial-records`）的协议常量与严格字段校验。
 * 供旧版扩展上报试用进度快照与用户反馈时保持向后兼容，拒绝未知字段以防隐私泄露。
 */

export const trialRecordPath = '/api/v1/trial-records';
export const trialRecordUrl = 'https://webguide.chuzhitairan.com' + trialRecordPath;
const trialTextLimits = { goal: 500, site: 253, feedback: 800 };
export const trialTraceLimits = { events: 48, detail: 9000, bytes: 512 * 1024 };

const trialOutcomes = { completed: '完成了', blocked: '卡住了', stopped: '我提前结束了' };
const trialStages = {
  reading: '正在观察或判断', guiding: '已给出指引', asking: '等待补充说明', waiting: '等待页面或用户操作',
  paused: '引导已暂停', complete: '扩展报告完成', confirm: '等待确认', stopped: '引导已停止',
};

type TrialSummary = {
  goal: string;
  site: string;
  guideStage: keyof typeof trialStages;
  modelCalls: number;
  experienceEnabled: boolean;
};

export type TrialRecord = TrialSummary & { id: string; outcome: keyof typeof trialOutcomes; feedback: string };

type TrialFacts = Omit<TrialSummary, 'goal'>;
type TrialEvent = { kind: 'stage' | 'model' | 'click' | 'highlight' | 'experience'; atMs: number; detail: string };
export type TrialSnapshot = TrialFacts & { kind: 'snapshot'; id: string; revision: number; goal?: string; events?: TrialEvent[] };

function isTrialEvent(input: unknown): input is TrialEvent {
  if (!input || typeof input !== 'object' || Object.keys(input).length !== 3) return false;
  const { kind, atMs, detail } = input as Partial<TrialEvent>;
  return (kind === 'stage' || kind === 'model' || kind === 'click' || kind === 'highlight' || kind === 'experience') && typeof atMs === 'number'
    && Number.isSafeInteger(atMs) && atMs >= 0 && typeof detail === 'string' && detail.length <= trialTraceLimits.detail;
}

function isTrialId(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
}

function parseTrialFacts({ site, guideStage, modelCalls, experienceEnabled }: Partial<TrialFacts>): TrialFacts | undefined {
  if (typeof site !== 'string' || site.length > trialTextLimits.site
    || (site && !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/i.test(site))
    || typeof guideStage !== 'string' || !Object.hasOwn(trialStages, guideStage)
    || typeof modelCalls !== 'number' || !Number.isSafeInteger(modelCalls) || modelCalls < 0
    || typeof experienceEnabled !== 'boolean') return;
  return { site: site.toLowerCase(), guideStage, modelCalls, experienceEnabled };
}

export function parseTrialSnapshot(input: unknown): TrialSnapshot | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const snapshot = input as Partial<TrialSnapshot>;
  const { kind, id, revision, goal, events } = snapshot;
  if (kind !== 'snapshot' || !isTrialId(id) || typeof revision !== 'number'
    || !Number.isSafeInteger(revision) || revision < 1) return;
  const facts = parseTrialFacts(snapshot);
  if (!facts) return;
  const size = Object.keys(input).length;
  if (size === 7 && goal === undefined && events === undefined) return { kind, id, revision, ...facts };
  if (size === 9 && typeof goal === 'string' && goal.length <= trialTextLimits.goal
    && Array.isArray(events) && events.length <= trialTraceLimits.events && events.every(isTrialEvent)) {
    return { kind, id, revision, ...facts, goal, events };
  }
}

// 记录使用站点域名，保留给用户核对的任务描述以及有限的状态字段。
export function parseTrialRecord(input: unknown): TrialRecord | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const record = input as Partial<TrialRecord>;
  const { id, goal, outcome, feedback } = record;
  if (Object.keys(input).length !== 8 || !isTrialId(id)
    || typeof goal !== 'string' || !goal.trim() || goal.length > trialTextLimits.goal
    || typeof outcome !== 'string' || !Object.hasOwn(trialOutcomes, outcome)
    || typeof feedback !== 'string' || feedback.length > trialTextLimits.feedback) return;
  const facts = parseTrialFacts(record);
  if (facts) return { id, goal: goal.trim(), site: facts.site, outcome, guideStage: facts.guideStage,
    modelCalls: facts.modelCalls, experienceEnabled: facts.experienceEnabled, feedback: feedback.trim() };
}
