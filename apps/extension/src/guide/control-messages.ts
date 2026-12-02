import type { TrialSummary } from '../../../api/src/trial-record.js';
import type { GuideStatus } from './session.js';

export const controlMessage = 'webguide-control';
export const guideUpdate = 'webguide-update';
export const expandGuide = 'webguide-expand';
export const dockMessage = 'webguide-dock';
export const dockFallback = 'webguide-dock-fallback';
export const dockRestore = 'webguide-dock-restore';
export const dockClose = 'webguide-dock-close';
export const nativePanelPort = 'webguide-native:';
export const modelSessionKey = 'webguide-model-session';
export const modelSettingsKey = 'webguide-model-settings';
export const tongjiOrigin = 'https://agi.tongji.edu.cn';

export type ModelSettings = { address: string; name: string; useExperience: boolean; useDeepSeekSearch: boolean };
export const defaultSettings: ModelSettings = { address: tongjiOrigin + '/v1', name: 'DeepSeek-V4.1-Flash',
  useExperience: false, useDeepSeekSearch: false };
export type ModelSession = { settings: ModelSettings; key: string };
export type DockGrip = [left: number, top: number, width: number, height: number];
export const initialStatus: GuideStatus = { kind: 'waiting', text: '输入你想在当前网页完成的事。' };

export type GuideViewState = {
  goal: string;
  status: GuideStatus;
  active: boolean;
  compact: boolean;
  pausedByUser?: boolean;
  trial?: TrialSummary & { id: string };
  trialNotice: string;
};

export type GuideControl =
  | { kind: 'start'; goal: string; settings: ModelSettings; key: string; allowOpenPage: boolean; resume: boolean }
  | { kind: 'reply'; text: string }
  | { kind: 'confirm'; index: number }
  | { kind: 'allow-open'; allowed: boolean }
  | { kind: 'consent'; enabled: boolean }
  | { kind: 'dock-size'; height: number; grip?: DockGrip }
  | { kind: 'state' | 'stop' | 'pause' | 'resume' | 'minimize' | 'fold-ball' | 'expand' | 'close-dock' };

export type CompactState = { kind: GuideStatus['kind']; text: string; active: boolean; pausedByUser?: boolean };
