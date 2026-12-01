import type { TrialSummary } from '../../../api/src/trial-record.js';
import type { GuideStatus } from './session.js';

export const controlMessage = 'webguide-control';
export const guideUpdate = 'webguide-update';
export const expandGuide = 'webguide-expand';
export const modelSessionKey = 'webguide-model-session';
export const modelSettingsKey = 'webguide-model-settings';
export const tongjiOrigin = 'https://agi.tongji.edu.cn';

export type ModelSettings = { address: string; name: string; useExperience: boolean; useDeepSeekSearch: boolean };
export const defaultSettings: ModelSettings = { address: tongjiOrigin + '/v1', name: 'DeepSeek-V4.1-Flash',
  useExperience: false, useDeepSeekSearch: false };
export type ModelSession = { settings: ModelSettings; key: string };
export const initialStatus: GuideStatus = { kind: 'waiting', text: '在要引导的网页打开侧栏，然后输入目标。' };

export type GuideViewState = {
  goal: string;
  status: GuideStatus;
  active: boolean;
  compact: boolean;
  trial?: TrialSummary & { id: string };
  trialNotice: string;
};

export type GuideControl =
  | { kind: 'start'; goal: string; settings: ModelSettings; key: string; allowOpenPage: boolean; resume: boolean }
  | { kind: 'reply'; text: string }
  | { kind: 'confirm'; index: number }
  | { kind: 'allow-open'; allowed: boolean }
  | { kind: 'consent'; enabled: boolean }
  | { kind: 'state' | 'stop' | 'minimize' | 'expand' };

export type CompactState = { kind: GuideStatus['kind']; text: string; active: boolean };
