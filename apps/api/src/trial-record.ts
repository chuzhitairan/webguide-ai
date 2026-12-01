export const trialRecordPath = '/api/v1/trial-records';
export const trialRecordUrl = 'https://webguide.chuzhitairan.com' + trialRecordPath;
export const trialTextLimits = { goal: 500, site: 253, feedback: 800 };

export const trialOutcomes = { completed: '完成了', blocked: '卡住了', stopped: '我提前结束了' };
export const trialStages = {
  reading: '正在观察或判断', guiding: '已给出指引', asking: '等待补充说明', waiting: '等待页面或用户操作',
  paused: '引导已暂停', complete: '扩展报告完成', confirm: '等待确认', stopped: '引导已停止',
};

export type TrialSummary = {
  goal: string;
  site: string;
  guideStage: keyof typeof trialStages;
  modelCalls: number;
  experienceEnabled: boolean;
};

export type TrialRecord = TrialSummary & { id: string; outcome: keyof typeof trialOutcomes; feedback: string };

// 记录使用站点域名，保留给用户核对的任务描述以及有限的状态字段。
export function parseTrialRecord(input: unknown): TrialRecord | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const { id, goal, site, outcome, guideStage, modelCalls, experienceEnabled, feedback } = input as Partial<TrialRecord>;
  if (Object.keys(input).length !== 8 || typeof id !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
    || typeof goal !== 'string' || !goal.trim() || goal.length > trialTextLimits.goal
    || typeof site !== 'string' || site.length > trialTextLimits.site
    || (site && !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/i.test(site))
    || typeof outcome !== 'string' || !Object.hasOwn(trialOutcomes, outcome)
    || typeof guideStage !== 'string' || !Object.hasOwn(trialStages, guideStage)
    || typeof modelCalls !== 'number' || !Number.isSafeInteger(modelCalls) || modelCalls < 0
    || typeof experienceEnabled !== 'boolean'
    || typeof feedback !== 'string' || feedback.length > trialTextLimits.feedback) return;
  return { id, goal: goal.trim(), site: site.toLowerCase(), outcome, guideStage, modelCalls, experienceEnabled,
    feedback: feedback.trim() };
}
