/**
 * 扩展内部「UI 界面 ↔ 后台总控」的消息协议与存储键总表。
 * 统一定义控制指令（开始/停止/收起/提交回答）、状态广播、浮窗同步事件和本地存储键名。
 */
import type { GuideStatus } from './session.js';
import type { ModelSettings } from './model-providers.js';

export type { ModelSettings } from './model-providers.js';

export const controlMessage = 'webguide-control';
export const guideUpdate = 'webguide-update';
export const expandGuide = 'webguide-expand';
export const dockMessage = 'webguide-dock';
export const dockFallback = 'webguide-dock-fallback';
export const dockRestore = 'webguide-dock-restore';
export const dockClose = 'webguide-dock-close';
export const dockRegister = 'webguide-dock-register';
export const nativePanelPort = 'webguide-native:';
export const modelSessionKey = 'webguide-model-session';
export const modelSettingsKey = 'webguide-model-settings';
export const goalDraftKey = (windowId: number) => `webguide-goal-draft:${windowId}`;
export type ModelSession = { settings: ModelSettings; key: string };
export type DockGrip = [left: number, top: number, width: number, height: number];
export const initialStatus: GuideStatus = { kind: 'waiting', text: '输入你想在当前网页完成的事。' };

export type GuideViewState = {
  goal: string;
  status: GuideStatus;
  active: boolean;
  compact: boolean;
  allowOpenPage: boolean;
  pausedByUser?: boolean;
  returnTabId?: number;
};

export const initialGuideView: GuideViewState = {
  goal: '', status: initialStatus, active: false, compact: false, allowOpenPage: true,
};

export type DockPageUpdate = { type: typeof dockMessage } & (
  | { kind: 'show'; url: string; registration: string }
  | { kind: 'fold' | 'task-status'; taskPaused: boolean }
  | { kind: 'size'; height: number; grip?: DockGrip }
  | { kind: 'hide' | 'close' | 'check-card' }
);

export type GuideControl =
  | { kind: 'start'; goal: string; settings: ModelSettings; key: string; allowOpenPage: boolean; resume: boolean }
  | { kind: 'reply'; text: string }
  | { kind: 'confirm'; index: number }
  | { kind: 'allow-open'; allowed: boolean }
  | { kind: 'dock-size'; height: number; grip?: DockGrip }
  | { kind: 'fold-ball'; goalDraft?: string }
  | { kind: 'state' | 'stop' | 'pause' | 'resume' | 'return-to-task' | 'minimize' | 'expand' | 'close-dock' };

export type CompactState = { kind: GuideStatus['kind']; text: string; active: boolean; pausedByUser?: boolean };
