/**
 * 后台连接桥与网页执行脚本间的长连接通信协议及扩展 DOM（文档对象模型）节点标识定义。
 *
 * 调用方：`src/guide/browser-link.ts`、`entrypoints/guide-page.ts`、`entrypoints/dock-page.ts` 及 `src/page/` 相关模块。
 * 核心能力：导出端口名 `guidePort`、自定义标签常量（`compactGuideTag`、`dockGuideTag`）与过滤函数 `isGuideUi`；定义下发指令 `PageCommand`、请求/响应包 `PageRequest`/`PageResponse`、页面事件 `PageSignal` 及终点核验与经验召回数据结构。
 */
import type { Evidence, EvidenceCheck, InteractionStep, LookupSuggestion, ReadQuery, ReadResult, RecentClick } from '@webguide/shared/guide-protocol';
import type { CompactState } from './control-messages.js';
import type { HeadingSizeExperience, HeadingSizeSample, RecalledHeadingSize, SizeDirection } from './learned-experience.js';
import type { ScopedEntrance, ScopedLookup } from './experience-map.js';
import type { InteractionExperience, NavigationClick, NavigationRecallStep } from './interaction-experience.js';
import type { NavigationCompletion, SharedInteraction } from '@webguide/shared/shared-lookup';

export const guidePort = 'webguide-guide';
export const compactGuideTag = 'webguide-compact';
export const dockGuideTag = 'webguide-dock';
export function isGuideUi(element: Element) {
  return element.localName === compactGuideTag || element.localName === dockGuideTag;
}

export type InteractionFinish = { address: string; titleKey: string; step: InteractionStep; completion: NavigationCompletion };
export type PageDecision = { kind: 'highlight'; targetId: number; instruction: string; scopeIds?: number[]; reveal?: true; routeId?: number };
export type PageProof = { source: 'page' | 'disclosure'; checks: EvidenceCheck[] }
  | { source: 'arrival'; checks: EvidenceCheck[]; editor?: true }
  | { source: 'point'; checks: EvidenceCheck[]; targetId: number };

// 普通复查只检查证据。带 finish 的命令会收尾，并可从已核验的结果中学习。
export type PageVerificationRequest = {
  proofs: PageProof[];
  reveal?: true;
  finish?: {
    text: string;
    learnHeadingSize?: SizeDirection;
    learnEntrance?: true;
    learnLookup?: LookupSuggestion;
    learnInteraction?: true | 'completion';
  };
};

export type PageVerification = boolean | {
  experience?: HeadingSizeExperience; source?: HeadingSizeSample; entrance?: ScopedEntrance; lookup?: ScopedLookup;
  interaction?: InteractionExperience;
  replayCompleted?: true;
};

// 后台通过浏览器端口发命令，页面脚本在当前文档读取控件和绘制指引。
export type PageCommand =
  | { kind: 'snapshot'; newRound: boolean; goal?: string; retained?: number[]; allowBaseline?: false; learnInteractions?: true }
  | { kind: 'read'; queries: ReadQuery[] }
  | { kind: 'recall'; entries: RecalledHeadingSize[]; show?: true }
  | { kind: 'recall-entrances'; entries: ScopedEntrance[]; lookups?: ScopedLookup[]; allowRepeat?: true }
  | { kind: 'recall-interaction'; entries?: InteractionExperience[]; shared?: SharedInteraction[]; finish?: InteractionFinish }
  | { kind: 'recall-navigation'; step: NavigationRecallStep }
  | { kind: 'apply'; decision: PageDecision }
  | { kind: 'finish-definition'; anchor: string }
  | ({ kind: 'verify' } & PageVerificationRequest)
  | { kind: 'check-open-context'; targetId?: number }
  | { kind: 'track-scroll'; id?: number }
  | { kind: 'compact'; state?: CompactState }
  | { kind: 'clear'; invalidate?: boolean };

export type PageSignal = 'action' | 'guided-action' | 'route' | 'boundary' | 'hidden' | 'visible' | 'changed' | 'scroll' | 'lost'
  | 'alive' | 'pause-guide' | 'resume-guide' | 'stop-guide';

export type PageRequest = { id: number; command: PageCommand };
export type PageResponse = { id: number; value: unknown }
  | { event: PageSignal; click?: RecentClick; navigation?: NavigationClick };
export type ExperienceRecall = { reads: ReadResult[]; possible: RecalledHeadingSize[]; shown?: { instruction: string; target: Evidence } };
export type InteractionRecall = {
  reads?: ReadResult[];
  shown?: { instruction: string; target: Evidence };
  sharedRoutes?: { routeId: number; sharedId: string }[];
  replayCompleted?: true;
  finished?: string;
  replayMismatch?: true;
  awaitingControl?: true;
};
export type NavigationRecall = NonNullable<InteractionRecall['shown']> | 'missing' | 'mismatch' | false;
export type EntranceRecall = { reads: ReadResult[]; completed?: string; refresh?: true;
  sharedLookup?: { id: string; candidates: number[] } };
