/**
 * 单窗口引导任务控制器（`createGuideController`），运行于后台 Service Worker（后台事件脚本），衔接浏览器宿主状态与纯推理状态机 `session.ts`。
 *
 * 协作关系：`entrypoints/background.ts` → 本模块 → `browser-link.ts`、`session.ts`、`model-client.ts`、`hosted-client.ts`、`session-experience.ts`、`trace-recorder.ts`
 * 核心职责：
 * 1. 检查点持久化与恢复（`ready`、`save`、`syncSavedTaskTab`）：唤醒时从 `storage.session`（会话级存储）恢复未完成任务与原标签页，写入经串行 Promise（异步任务）队列防乱序覆盖。
 * 2. 视图与紧凑状态球同步（`update`、`refreshCompact`、`setCompact`）：维护窗口级 `GuideViewState` 并推送至前端，收起态同步更新网页内紧凑状态球。
 * 3. 任务启动与依赖装配（`start`）：校验自配 API（应用程序接口）密钥或托管会话，分离存储常规配置与会话密钥，装配经验库、诊断记录器、`createGuideSession` 与 `bindGuide`。
 * 4. 启停控制与跨标签恢复（`pause`、`resumePaused`、`stop`、`returnToTask`）：管理暂停、继续与终止，支持切回原标签并在后台休眠后按匹配配置自动续跑。
 * 5. 指令分发与延迟收尾（`control`、`detach`、`dispose`）：统一响应 `GuideControl` 指令，任务完成后延迟断开页面连接保留最终提示，关窗时彻底清理资源。
 * 约束边界：以单调递增 `action` 代次拦截过期异步回调防竞态；API 密钥仅存 `storage.session` 不写入持久化 `storage.local`（本地持久存储），首轮鉴权失败续跑时重置已用次数保留联网搜索机会。
 */
import { browser } from 'wxt/browser';
import type { ModelConfig } from '@webguide/model-client/guide';
import { bindGuide, readActiveBinding } from './browser-link.js';
import { goalDraftKey, initialGuideView, modelSessionKey, modelSettingsKey } from './control-messages.js';
import type { GuideControl, GuideViewState, ModelSession, ModelSettings } from './control-messages.js';
import { configureSelectedModel, restoreModelSettings } from './model-providers.js';
import { loadHostedSession } from './hosted-client.js';
import { chooseGuide } from './model-client.js';
import { createGuideSession } from './session.js';
import { guideRequestLimit } from './model-round.js';
import type { GuideProgress, GuideStatus } from './session.js';
import { loadSessionExperience } from './session-experience.js';
import type { Interruption } from './diagnostics.js';
import { beginNavigationTrace } from './trace-recorder.js';
import type { RecordTrace } from './trace-recorder.js';
import type { RequestDiagnostic } from './diagnostics.js';
import type { TraceOutcome } from '@webguide/shared/navigation-trace';

function traceModelOutcome(result: RequestDiagnostic): TraceOutcome {
  if (result.outcome === 'ok' || result.outcome === 'web-sources') return 'ok';
  if (result.outcome === 'decision-rejected' || result.outcome === 'input-rejected') return 'rejected';
  if (result.outcome === 'request-deadline' || result.outcome === 'round-deadline') return 'timeout';
  if (result.outcome === 'guide-interrupted') return 'cancelled';
  return 'failed';
}

type Checkpoint = { goal: string; used: number; progress?: GuideProgress; runId?: string;
  finished?: GuideStatus; tabId?: number; allowOpenPage?: boolean; settings?: ModelSettings };

// 每个窗口只有一个引导。卡片和悬浮球共用这一份状态。
export function createGuideController(windowId: number, publish: (state: GuideViewState) => void, onConnected: (tabId: number) => void) {
  const key = 'guide-draft:' + windowId;
  let view = initialGuideView;
  let draft: Checkpoint | undefined;
  let session: ReturnType<typeof createGuideSession> | undefined;
  let connection: ReturnType<typeof bindGuide> | undefined;
  let finishTimer: ReturnType<typeof setTimeout> | undefined;
  // 串行化写入 storage.session 的 Promise 队列：确保前一次较慢的进度保存不会覆盖后发生的 stop/清空。
  let pendingWrite = Promise.resolve();
  // 单调递增的任务代次计数器：启动新任务、停止或关闭窗口时自增，所有异步流程在 await 之后核对
  // `action === task`（或 `currentAction === action`），以此取消过期的恢复、加载或回调。
  let action = 0;
  let trace: RecordTrace | undefined;

  function update(changes: Partial<GuideViewState>) {
    view = { ...view, ...changes };
    refreshCompact();
    publish(view);
  }

  function refreshCompact() {
    connection?.showCompact(view.compact && (view.active || view.status.kind === 'complete')
      ? { kind: view.status.kind, text: view.status.text, active: view.active, pausedByUser: view.pausedByUser } : undefined);
  }

  const ready = browser.storage.session.get(key)
    .then(async values => {
      const previous = values[key] as Checkpoint | undefined;
      if (!previous?.goal) return;
      draft = previous.finished ? undefined : previous;
      update({ goal: previous.goal, active: !previous.finished, allowOpenPage: previous.allowOpenPage ?? initialGuideView.allowOpenPage,
        status: previous.finished ?? { kind: 'paused', text: '上次的目标可以继续。' } });
      await syncSavedTaskTab();
    }).catch(() => {});

  // 暂停期间后台可能休眠。用浏览器会话里保存的标签认回原任务。
  async function syncSavedTaskTab() {
    const tabId = draft?.tabId;
    if (session || tabId === undefined) return;
    const tab = await browser.tabs.get(tabId).catch(() => undefined);
    if (session || draft?.tabId !== tabId) return;
    const returnTabId = tab?.windowId === windowId && !tab.active ? tabId : undefined;
    if (view.returnTabId !== returnTabId) update({ returnTabId });
  }

  // 顺序保存额度和证据，避免旧请求在停止之后覆盖新的进度。
  function save(value?: Checkpoint) {
    pendingWrite = pendingWrite.catch(() => {}).then(async () => {
      if (value) await browser.storage.session.set({ [key]: value });
      else await browser.storage.session.remove(key);
    });
    return pendingWrite;
  }

  function detach(trigger: Interruption) {
    if (trigger !== 'task-complete') trace?.('result', 'stopped');
    trace = undefined;
    clearTimeout(finishTimer);
    connection?.dispose(trigger);
    connection = undefined;
    session = undefined;
  }

  function stop() {
    const used = draft?.used ?? 0;
    action++;
    detach('user-stop');
    draft = undefined;
    const status: GuideStatus = { kind: 'waiting', text: '已停止引导。' };
    update({ active: false, status, pausedByUser: false, returnTabId: undefined });
    void save(view.goal ? { goal: view.goal, used, allowOpenPage: view.allowOpenPage, finished: status } : undefined).catch(() => {});
  }

  function pause() {
    if (!session || !view.active || view.status.kind === 'paused') return;
    session.pause();
    trace?.('result', 'paused');
    const status: GuideStatus = { kind: 'paused', text: '已暂停引导。可以随时继续。' };
    update({ status, pausedByUser: true });
  }

  function resumePaused() {
    if (!session || !view.pausedByUser) return;
    update({ status: { kind: 'reading', text: '正在继续引导…' }, pausedByUser: false });
    void session.resume();
  }

  async function returnToTask() {
    const tabId = view.returnTabId;
    if (tabId === undefined) return;
    const currentAction = action;
    const tab = await browser.tabs.get(tabId).catch(() => undefined);
    if (view.returnTabId !== tabId || currentAction !== action) return;
    if (tab?.windowId !== windowId) {
      update({ returnTabId: undefined, status: { kind: 'paused', text: '原标签页已离开此窗口。可以在当前页继续引导。' } });
      return;
    }
    await browser.tabs.update(tabId, { active: true });
    if (currentAction !== action) return;
    if (session) {
      resumePaused();
      return;
    }
    const saved = (await browser.storage.session.get(modelSessionKey))[modelSessionKey] as ModelSession | undefined;
    const activeTab = await readActiveBinding(windowId);
    if (!saved || currentAction !== action || draft?.tabId !== tabId || activeTab?.tabId !== tabId) return;
    // 另一个窗口可能改过模型配置。只用与原任务匹配的会话密钥自动恢复。
    const settings = draft.settings;
    if (settings?.address !== saved.settings.address || settings.name !== saved.settings.name) return;
    await start({ kind: 'start', goal: '', resume: true, settings, key: saved.key,
      allowOpenPage: view.allowOpenPage }, activeTab);
  }

  async function start(input: Extract<GuideControl, { kind: 'start' }>, taskTab?: Awaited<ReturnType<typeof readActiveBinding>>) {
    const { key: modelKey, resume, allowOpenPage } = input;
    const settings = restoreModelSettings(input.settings);
    const goal = (resume ? draft?.goal : input.goal)?.trim();
    if (!goal) return;
    let model: ModelConfig | 'hosted';
    try {
      if (settings.provider === 'hosted') {
        const currentAction = action;
        const access = await loadHostedSession();
        if (currentAction !== action) return;
        if (!access) throw new Error('请先登录托管服务。');
        model = 'hosted';
      } else {
        model = configureSelectedModel(settings, modelKey);
      }
    } catch (error) {
      const text = error instanceof Error ? error.message : '请检查模型设置。';
      // 本地校验失败时继续保留暂停原因，改好地址或名称后仍能恢复原任务。
      const status = resume && view.status.kind === 'paused' ? { ...view.status, text } : { kind: 'waiting' as const, text };
      update({ status });
      return;
    }
    const task = ++action;
    detach('task-replaced');
    // 若仅用掉了第 1 次请求就因密钥/权限等模型访问错误而暂停，用户修好配置继续时重置 used 为 0，
    // 让新任务重新获得原本只在首条请求开放的联网搜索机会。
    const retryFirstRequest = resume && view.status.kind === 'paused' && view.status.modelAccessProblem && draft?.used === 1;
    const used = resume && !retryFirstRequest && draft && draft.used < guideRequestLimit ? draft.used : 0;
    const progress = resume ? draft?.progress : undefined;
    const runId = (resume ? draft?.runId : undefined) ?? crypto.randomUUID();
    draft = { goal, used, progress, runId, allowOpenPage, settings };
    update({ goal, allowOpenPage, active: true, pausedByUser: false, returnTabId: undefined,
      status: { kind: 'reading', text: '正在连接当前标签页…' } });

    let finished = false;
    let taskTrace: RecordTrace | undefined;
    function report(next: GuideStatus) {
      if (action !== task || finished || view.pausedByUser) return;
      update({ status: next, active: next.kind !== 'complete' });
      if (next.kind === 'complete') {
        taskTrace?.('result', 'complete');
        trace = undefined;
        finished = true;
        void save({ goal: goal!, used: draft?.used ?? used, allowOpenPage: view.allowOpenPage, finished: next }).catch(() => {});
        draft = undefined;
        // 任务完成后延迟断开页面连接（紧凑悬浮球模式留 8 秒，展开卡片留 4.2 秒），
        // 让用户来得及看清最后一个蓝框与完成提示，再清理内容脚本资源。
        finishTimer = setTimeout(() => detach('task-complete'), view.compact ? 8_000 : 4_200);
      } else if (next.kind === 'paused') taskTrace?.('result', 'paused');
    }

    try {
      const binding = taskTab ?? await readActiveBinding(windowId);
      if (action !== task) return;
      if (binding && draft) draft = { ...draft, tabId: binding.tabId };
      // 模型密钥只随这次浏览器会话保存，普通模型设置可以跨浏览器重启保留。
      await Promise.all([
        browser.storage.local.set({ [modelSettingsKey]: settings }),
        browser.storage.session.set({ [modelSessionKey]: { settings, key: model === 'hosted' ? '' : model.key } satisfies ModelSession }),
        browser.storage.session.remove(goalDraftKey(windowId)),
        save(draft),
      ]);
      if (action !== task) return;
      if (!binding) {
        report({ kind: 'paused', text: '切到要引导的网页，再选择继续引导。' });
        return;
      }
      taskTrace = await beginNavigationTrace(model === 'hosted' ? 'hosted' : 'direct');
      if (action !== task) return;
      trace = taskTrace;
      // 开页前读取当前开关，已运行的任务也能立即使用修改后的权限。
      const mayOpen = () => view.allowOpenPage;
      const experience = settings.useExperience
        ? await loadSessionExperience(binding.site, goal, runId, () => action === task, taskTrace) : undefined;
      if (action !== task) return;
      const guiding = createGuideSession(goal, {
        used, progress, report, resumed: resume, ...experience, trace: taskTrace,
        choose: (observation, signal, webSearch, localHints) => {
          let requestId: string | undefined;
          return chooseGuide(observation, model, signal, {
            useExperience: settings.useExperience, allowOpenPage: mayOpen(), webSearch, localHints,
            onHostedRequestId(id) { requestId = id; },
            onDiagnostic(info) {
              taskTrace?.('model', traceModelOutcome(info), { requestId, durationMs: info.elapsedMs, headersMs: info.headersMs });
            },
            onHostedProgress(stage) {
              if (signal.aborted) return;
              if (stage === 'fallback') taskTrace?.('fallback', 'ok');
              const text = stage === 'fallback' ? '正在切换备用模型…' : stage === 'checking' ? '正在核对模型指引…' : '正在等待托管模型…';
              report({ kind: 'reading', text });
            },
          });
        },
        useNativeSearch: (!resume || retryFirstRequest) && settings.useWebSearch,
        saveUsed(count) {
          if (action !== task) return Promise.resolve();
          draft = { ...draft, goal, used: count };
          return save(draft);
        },
        saveProgress(next) {
          if (action !== task || !draft) return;
          draft = { ...draft, progress: next };
          void save(draft).catch(() => {});
        },
      });
      session = guiding;
      connection = bindGuide(binding, windowId, guiding, report, mayOpen, {
        stop, pause, resume: resumePaused,
        refresh(tabId) {
          if (draft && draft.tabId !== tabId) {
            draft = { ...draft, tabId };
            void save(draft).catch(() => {});
          }
          refreshCompact();
          onConnected(tabId);
        },
        away(returnTabId) { if (view.active && view.returnTabId !== returnTabId) update({ returnTabId }); },
      });
    } catch {
      report({ kind: 'paused', text: '暂时无法启动引导，请重试。' });
    }
  }

  function setCompact(compact: boolean) {
    if (view.compact !== compact) update({ compact });
  }

  return {
    setCompact,
    taskOnAnotherTab: () => view.returnTabId !== undefined,
    async checkSavedTaskTab() { await ready; await syncSavedTaskTab(); },
    dispose() {
      action++;
      detach('window-closed');
      void save().catch(() => {});
    },
    async control(command: GuideControl) {
      await ready;
      switch (command.kind) {
        case 'start': void start(command); break;
        case 'stop': stop(); break;
        case 'close-dock':
          setCompact(false);
          if (view.active) stop();
          else detach('user-stop');
          break;
        case 'pause': pause(); break;
        case 'resume': resumePaused(); break;
        case 'return-to-task': await returnToTask(); break;
        case 'reply': void session?.reply(command.text); break;
        case 'confirm': void session?.confirm(command.index); break;
        case 'allow-open':
          if (view.returnTabId !== undefined || view.allowOpenPage === command.allowed) break;
          update({ allowOpenPage: command.allowed });
          if (draft && draft.allowOpenPage !== command.allowed) {
            draft = { ...draft, allowOpenPage: command.allowed };
            void save(draft).catch(() => {});
          }
          break;
        case 'minimize': setCompact(true); break;
        case 'fold-ball': setCompact(view.active); break;
        case 'expand': setCompact(false); break;
        case 'state': break;
      }
      return view;
    },
  };
}
