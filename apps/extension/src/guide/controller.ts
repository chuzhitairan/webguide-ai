import { browser } from 'wxt/browser';
import { configureModel } from '../../../api/src/guide.js';
import type { ModelConfig } from '../../../api/src/guide.js';
import type { SharedExperience } from '../../../api/src/shared-lookup.js';
import { trialTraceLimits } from '../../../api/src/trial-record.js';
import type { TrialEvent, TrialSnapshot, TrialSummary } from '../../../api/src/trial-record.js';
import { bindGuide, readActiveBinding } from './browser-link.js';
import { goalDraftKey, initialStatus, modelSessionKey, modelSettingsKey } from './control-messages.js';
import type { GuideControl, GuideViewState, ModelSession, ModelSettings } from './control-messages.js';
import { modelProviders, restoreModelSettings } from './model-providers.js';
import { mentionsSubject } from './experience-map.js';
import { chooseGuide } from './model-client.js';
import { headingSizeDirection, readExperienceComparison, recallHeadingSizes, recallScopedEntrances, recallScopedLookups, saveHeadingSize,
  saveScopedEntrance, saveScopedLookup } from './learned-experience.js';
import { createGuideSession, guideRequestLimit } from './session.js';
import type { GuideProgress, GuideStatus } from './session.js';
import { describeModelStep, sendTrial, trialConsentKey } from './trial-client.js';
import { contributeSharedExperience, prepareSharedLookups, sharedExperienceFor } from './shared-lookups.js';
import type { HighlightDiagnostic, Interruption, RequestDiagnostic } from './diagnostics.js';

type TrialRun = TrialSummary & { id: string; revision: number; startedAt: number; events: TrialEvent[] };
type Checkpoint = { goal: string; used: number; progress?: GuideProgress; trial?: TrialSummary & Partial<TrialRun>;
  finished?: GuideStatus; tabId?: number; allowOpenPage?: boolean; settings?: ModelSettings };

// 每个窗口只有一个引导。卡片和悬浮球共用这一份状态。
export function createGuideController(windowId: number, publish: (state: GuideViewState) => void, onConnected: (tabId: number) => void) {
  const key = 'guide-draft:' + windowId;
  let view: GuideViewState = { goal: '', status: initialStatus, active: false, compact: false, trialNotice: '' };
  let draft: Checkpoint | undefined;
  let trial: TrialRun | undefined;
  let session: ReturnType<typeof createGuideSession> | undefined;
  let connection: ReturnType<typeof bindGuide> | undefined;
  let finishTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingWrite = Promise.resolve();
  let action = 0;
  let mayOpenPage = true;
  let recording = false;

  function visibleTrial() {
    if (!trial) return;
    const { id, goal, site, guideStage, modelCalls, experienceEnabled } = trial;
    return { id, goal, site, guideStage, modelCalls, experienceEnabled };
  }

  function update(changes: Partial<GuideViewState>) {
    view = { ...view, ...changes };
    refreshCompact();
    publish(view);
  }

  function refreshCompact() {
    connection?.showCompact(view.compact && (view.active || view.status.kind === 'complete')
      ? { kind: view.status.kind, text: view.status.text, active: view.active, pausedByUser: view.pausedByUser } : undefined);
  }

  const ready = Promise.all([browser.storage.session.get(key), browser.storage.local.get(trialConsentKey)])
    .then(async ([values, preferences]) => {
      recording = preferences[trialConsentKey] === true;
      const previous = values[key] as Checkpoint | undefined;
      if (!previous?.goal) return;
      draft = previous.finished ? undefined : previous;
      if (previous.trial) trial = { ...previous.trial, id: previous.trial.id ?? crypto.randomUUID(),
        revision: previous.trial.revision ?? 0, startedAt: previous.trial.startedAt ?? Date.now(),
        events: previous.trial.events ?? [], guideStage: previous.finished ? previous.trial.guideStage : 'paused' };
      update({ goal: previous.goal, active: !previous.finished, trial: visibleTrial(),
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
    clearTimeout(finishTimer);
    connection?.dispose(trigger);
    connection = undefined;
    session = undefined;
  }

  function changeTrial(change: Partial<TrialSummary>, event?: Omit<TrialEvent, 'atMs'>) {
    const previous = trial;
    if (!previous) return;
    const last = previous.events.at(-1);
    const addEvent = recording && event && (last?.kind !== event.kind || last.detail !== event.detail);
    if (!addEvent && Object.entries(change).every(([field, value]) => previous[field as keyof TrialSummary] === value)) return;
    const now = Date.now();
    const events = addEvent && event ? [...previous.events, { kind: event.kind, atMs: Math.max(0, now - previous.startedAt),
      detail: event.detail.slice(0, trialTraceLimits.detail) }].slice(-trialTraceLimits.events) : previous.events;
    const next = { ...previous, ...change, events, revision: Math.max(now, previous.revision + 1) };
    trial = next;
    if (draft) draft = { ...draft, trial: next };
    update({ trial: visibleTrial() });
    if (!recording) return;
    const hostname = next.site;
    const site = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(hostname) && !/\.(local|internal|localhost|lan)$/i.test(hostname) ? hostname : '';
    // 试用记录逐字段构造，模型设置不随记录发送。
    const snapshot: TrialSnapshot = { kind: 'snapshot', id: next.id, revision: next.revision, site, guideStage: next.guideStage,
      modelCalls: next.modelCalls, experienceEnabled: next.experienceEnabled, goal: next.goal, events };
    void upload(snapshot);
  }

  async function upload(snapshot: TrialSnapshot) {
    try {
      if ((await browser.storage.local.get(trialConsentKey))[trialConsentKey] !== true) return;
      let result = await sendTrial(snapshot);
      if (result === 'failed' && (await browser.storage.local.get(trialConsentKey))[trialConsentKey] === true) result = await sendTrial(snapshot);
      if (!recording || trial?.id !== snapshot.id || trial.revision !== snapshot.revision) return;
      update({ trialNotice: result === 'saved' ? '最新进度已自动记录。' : '暂时未能保存进度，下次更新时会再尝试。' });
    } catch { /* 保存试用记录无需阻塞引导。 */ }
  }

  function stop() {
    const used = draft?.used ?? 0;
    action++;
    detach('user-stop');
    draft = undefined;
    changeTrial({ guideStage: 'stopped' }, { kind: 'stage', detail: '用户停止引导' });
    const status: GuideStatus = { kind: 'waiting', text: '已停止引导。' };
    update({ active: false, status, pausedByUser: false, returnTabId: undefined });
    void save(view.goal ? { goal: view.goal, trial, used, finished: status } : undefined).catch(() => {});
  }

  function pause() {
    if (!session || !view.active || view.status.kind === 'paused') return;
    session.pause();
    const status: GuideStatus = { kind: 'paused', text: '已暂停引导。可以随时继续。' };
    changeTrial({ guideStage: 'paused' }, { kind: 'stage', detail: '用户暂停引导' });
    update({ status, pausedByUser: true });
  }

  function resumePaused() {
    if (!session || !view.pausedByUser) return;
    changeTrial({ guideStage: 'reading' }, { kind: 'stage', detail: '用户恢复引导' });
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
      allowOpenPage: draft.allowOpenPage ?? true }, activeTab);
  }

  async function start(input: Extract<GuideControl, { kind: 'start' }>, taskTab?: Awaited<ReturnType<typeof readActiveBinding>>) {
    const { key: modelKey, resume, allowOpenPage } = input;
    const settings = restoreModelSettings(input.settings);
    const goal = (resume ? draft?.goal : input.goal)?.trim();
    if (!goal) return;
    let model: ModelConfig;
    try {
      const isOpenAIPreset = settings.provider === 'openai' && settings.name === modelProviders.openai.name;
      model = configureModel(settings.address, settings.name, modelKey, isOpenAIPreset ? 'low' : undefined);
      if (new URL(model.url).origin === new URL(modelProviders.tongji.address).origin
        && model.name.toLowerCase() === modelProviders.tongji.name.toLowerCase()) model.reasoningEffort = 'low';
    } catch (error) {
      update({ status: { kind: 'waiting', text: error instanceof Error ? error.message : '请检查模型设置。' } });
      return;
    }
    const task = ++action;
    detach('task-replaced');
    const used = resume && draft && draft.used < guideRequestLimit ? draft.used : 0;
    const progress = resume ? draft?.progress : undefined;
    const previous = resume ? draft?.trial : undefined;
    trial = { id: previous?.id ?? (resume ? trial?.id : undefined) ?? crypto.randomUUID(),
      revision: previous?.revision ?? 0, startedAt: previous?.startedAt ?? Date.now(), events: previous?.events ?? [],
      goal, site: previous?.site ?? '', guideStage: 'reading', modelCalls: previous?.modelCalls ?? (resume ? draft?.used ?? 0 : 0),
      experienceEnabled: Boolean(previous?.experienceEnabled || settings.useExperience) };
    const earlierCalls = trial.modelCalls - used;
    const trialId = trial.id;
    function log(kind: 'model' | 'highlight' | 'experience', detail: string) {
      if (recording && trial?.id === trialId) changeTrial({}, { kind, detail });
    }
    function logHighlight(event: HighlightDiagnostic, site: string, call: number) {
      log('highlight', JSON.stringify({ call, site, ...event }));
    }
    draft = { goal, used, progress, trial, allowOpenPage, settings };
    mayOpenPage = allowOpenPage;
    update({ goal, active: true, pausedByUser: false, returnTabId: undefined, trial: visibleTrial(), trialNotice: '',
      status: { kind: 'reading', text: '正在连接当前标签页…' } });

    let finished = false;
    function report(next: GuideStatus) {
      if (action !== task || finished || view.pausedByUser) return;
      changeTrial({ guideStage: next.kind }, { kind: 'stage', detail: next.kind === 'confirm' ? `${next.text} ${next.result}` : next.text });
      update({ status: next, active: next.kind !== 'complete' });
      if (next.kind === 'complete') {
        finished = true;
        void save({ goal: goal!, used: draft?.used ?? used, trial, finished: next }).catch(() => {});
        draft = undefined;
        finishTimer = setTimeout(() => detach('task-complete'), view.compact ? 8_000 : 4_200);
      }
    }

    try {
      const binding = taskTab ?? await readActiveBinding(windowId);
      if (action !== task) return;
      if (binding && draft) draft = { ...draft, tabId: binding.tabId };
      changeTrial({ site: trial.site || binding?.site || '' }, { kind: 'stage', detail: resume ? '继续引导' : '开始引导' });
      // 模型密钥只随这次浏览器会话保存，普通模型设置可以跨浏览器重启保留。
      await Promise.all([
        browser.storage.local.set({ [modelSettingsKey]: settings }),
        browser.storage.session.set({ [modelSessionKey]: { settings, key: model.key } satisfies ModelSession }),
        browser.storage.session.remove(goalDraftKey(windowId)),
        save(draft),
      ]);
      if (action !== task) return;
      if (!binding) {
        report({ kind: 'paused', text: '切到要引导的网页，再选择继续引导。' });
        return;
      }
      const mayOpen = () => allowOpenPage && mayOpenPage;
      const startingSite = binding.site;
      const prefetched = settings.useExperience ? prepareSharedLookups(startingSite) : undefined;
      const catalogs = new Map<string, Promise<SharedExperience[]>>();
      function sharedCatalog(site: string) {
        let catalog = catalogs.get(site);
        if (!catalog) {
          catalog = sharedExperienceFor(site, site === startingSite ? prefetched : undefined).catch(() => []);
          catalogs.set(site, catalog);
        }
        return catalog;
      }
      const direction = settings.useExperience ? headingSizeDirection(goal) : undefined;
      const mode = direction ? await readExperienceComparison().catch(() => 'adaptive' as const) : 'adaptive';
      if (action !== task) return;
      const guiding = createGuideSession(goal, {
        used, progress, report,
        entranceExperience: settings.useExperience ? {
          async recall(site) {
            const [local, shared] = await Promise.all([recallScopedEntrances(site), sharedCatalog(site)]);
            return [...local, ...shared.filter(entry => 'kind' in entry && entry.kind === 'entrance')];
          },
          async save(entry) {
            await saveScopedEntrance(entry);
            // 同页快捷定位的摘要只用于原安装。服务器收发可在当前页面复查的入口线索。
            const { site, subjectRole, panel, control, intents } = entry;
            await contributeSharedExperience({ kind: 'entrance', site, subjectRole, panel, control, ...(intents ? { intents } : {}) });
          },
          async recallLookups(site, taskGoal) {
            const [local, entries] = await Promise.all([recallScopedLookups(site, taskGoal).catch(() => []), sharedCatalog(site)]);
            const shared = entries.flatMap(entry => 'kind' in entry || !mentionsSubject(taskGoal, entry.term) ? []
              : [{ site, term: entry.term, query: entry.query, panel: entry.panel, sharedId: entry.id }]).slice(0, 3);
            for (const entry of shared) log('experience', JSON.stringify({ id: entry.sharedId, outcome: 'received' }));
            return [...local, ...shared];
          },
          async saveLookup(entry) {
            await saveScopedLookup(entry);
            const { site, term, query, panel } = entry;
            await contributeSharedExperience({ site, term, query, panel });
          },
          recordShared(id, outcome) { log('experience', JSON.stringify({ id, outcome })); },
        } : undefined,
        headingExperience: direction ? { direction, mode,
          async recall(site, requestedDirection) {
            const [local, shared] = await Promise.all([recallHeadingSizes(site, requestedDirection), sharedCatalog(site)]);
            const matching = shared.filter(entry => 'kind' in entry && entry.kind === 'heading')
              .filter(entry => entry.direction === requestedDirection);
            return [...local, ...matching];
          },
          async save(entry, source) {
            await saveHeadingSize(entry, source);
            await contributeSharedExperience({ kind: 'heading', ...entry });
          },
        } : undefined,
        highlight(event, site, call) { logHighlight(event, site, earlierCalls + call); },
        async choose(observation, signal, context, experience) {
          const call = trial?.modelCalls ?? 0;
          let diagnostic: RequestDiagnostic | undefined;
          try {
            const result = await chooseGuide(observation, model, signal, settings.useExperience, mayOpen(), context,
              value => { diagnostic = value; }, experience);
            if (recording && trial?.id === trialId) log('model', describeModelStep(model.name, observation, result, call, diagnostic));
            return result;
          } catch (error) {
            if (recording && trial?.id === trialId) log('model', describeModelStep(model.name, observation, undefined, call, diagnostic));
            throw error;
          }
        },
        useNativeSearch: !resume && settings.useWebSearch,
        saveUsed(count) {
          if (action !== task) return Promise.resolve();
          draft = { ...draft, goal, used: count };
          changeTrial({ modelCalls: earlierCalls + count });
          return save(draft);
        },
        saveProgress(next) {
          if (action !== task || !draft) return;
          const click = next.recentClick;
          const lastClick = draft.progress?.recentClick;
          if (click && (lastClick?.site !== click.site || lastClick.role !== click.role || lastClick.label !== click.label)) {
            changeTrial({}, { kind: 'click', detail: `${click.site} · ${click.role} · ${click.label}` });
          }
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
        call: () => trial?.modelCalls ?? 0, highlight: logHighlight,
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
    dispose() { action++; detach('window-closed'); void save().catch(() => {}); },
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
          mayOpenPage = command.allowed;
          if (draft && draft.allowOpenPage !== command.allowed) {
            draft = { ...draft, allowOpenPage: command.allowed };
            void save(draft).catch(() => {});
          }
          break;
        case 'consent': recording = command.enabled; update({ trialNotice: '' }); break;
        case 'minimize': setCompact(true); break;
        case 'fold-ball': setCompact(view.active); break;
        case 'expand': setCompact(false); break;
        case 'state': break;
      }
      return view;
    },
  };
}
