import { browser } from 'wxt/browser';
import type { GuideResultSource } from './session.js';

export const historyConsentKey = 'webguide-history-consent';
export const historyRecordPrefix = 'webguide-history-record:';

export type HistoryStep = { kind: 'guidance' | 'click'; text: string };
export type HistoryDraft = { id: string; consent: string; steps: HistoryStep[] };
export type HistoryResult = { sources: GuideResultSource[]; text: string };
export type HistoryRecord = { id: string; goal: string; endedAt: number; steps: HistoryStep[]; result: HistoryResult };

export function addHistoryStep(history: HistoryDraft, step: HistoryStep): HistoryDraft {
  const text = step.text.trim().slice(0, 240);
  const previous = history.steps.at(-1);
  if (!text || (previous?.kind === step.kind && previous.text === text)) return history;
  return { ...history, steps: [...history.steps, { kind: step.kind, text }].slice(-20) };
}

export async function saveGuideHistory(history: HistoryDraft, goal: string, result: HistoryResult) {
  // 同意标识按次授权生成。关闭后重新开启也不能保存上次授权期间的草稿。
  const consent = (await browser.storage.local.get(historyConsentKey))[historyConsentKey];
  if (consent !== history.consent) return;
  const { id, steps } = history;
  const record: HistoryRecord = { id, goal: goal.slice(0, 500), endedAt: Date.now(), steps,
    result: { ...result, text: result.text.slice(0, 500) } };
  await browser.storage.local.set({ [historyRecordPrefix + id]: record });
}

// 查看历史和后续提炼都从当前存储读取。删除后，同一编号不再出现在读取结果里。
export async function readGuideHistory(): Promise<HistoryRecord[]> {
  const values = await browser.storage.local.get(null);
  return Object.entries(values).flatMap(([key, value]) => key.startsWith(historyRecordPrefix) ? [value as HistoryRecord] : [])
    .sort((a, b) => b.endedAt - a.endedAt);
}

export function deleteGuideHistory(id: string) {
  return browser.storage.local.remove(historyRecordPrefix + id);
}
