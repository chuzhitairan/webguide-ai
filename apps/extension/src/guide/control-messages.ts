/**
 * 【它是干什么的】
 * 扩展内部「界面外壳 ↔ 后台总控 ↔ 浮窗宿主」的统一通信字典与存储键总表，让两端用完全一致的格式收发消息和读写缓存。
 *
 * 【谁会用到它】
 * 被前端 `src/sidepanel/App.tsx`、`entrypoints/dock/main.tsx`，网页宿主 `entrypoints/dock-page.ts`、`entrypoints/guide-page.ts`，以及后台 `entrypoints/background.ts`、`controller.ts`、`window-dock.ts`、`browser-link.ts` 共同引用。
 *
 * 【核心做的事】
 * - 定义所有内部消息通道名、原生侧栏长连接前缀，以及模型设置、会话密钥和目标草稿在浏览器存储中的键名。
 * - 声明前端发往后台的 `GuideControl`（控制指令类型）、后台下发浮窗宿主的 `DockPageUpdate`（浮窗更新指令）与 `CompactState`（紧凑状态球状态）。
 * - 提供主界面视图状态 `GuideViewState` 及其初始默认状态 `initialGuideView` / `initialStatus`。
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
