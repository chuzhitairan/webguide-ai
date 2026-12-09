import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { browser } from 'wxt/browser';
import { controlMessage, defaultSettings, goalDraftKey, guideUpdate, initialStatus, modelSessionKey, modelSettingsKey, nativePanelPort } from '../guide/control-messages.js';
import type { DockGrip, GuideControl, GuideViewState, ModelSession, ModelSettings } from '../guide/control-messages.js';
import { modelProviderGroups, modelProviders, restoreModelSettings } from '../guide/model-providers.js';
import type { ProviderId } from '../guide/model-providers.js';
import { trialConsentKey } from '../guide/trial-client.js';
import { sharedLookupEnabledKey } from '../guide/shared-lookups.js';
import { QuickGuide } from './QuickGuide.js';
import { TrialFeedback } from './TrialFeedback.js';
import { TrialSettings } from './TrialSettings.js';

const emptyView: GuideViewState = { goal: '', status: initialStatus, active: false, compact: false, trialNotice: '' };

export function App({ dock = false }: { dock?: boolean }) {
  const [goal, setGoal] = useState('');
  const [settings, setSettings] = useState(defaultSettings);
  const [useSharedLookups, setUseSharedLookups] = useState(true);
  const [allowOpenPage, setAllowOpenPage] = useState(true);
  const [modelKey, setModelKey] = useState('');
  const [answer, setAnswer] = useState('');
  const [view, setView] = useState(emptyView);
  const [reportTrial, setReportTrial] = useState<GuideViewState['trial']>();
  const [trialConsent, setTrialConsent] = useState<boolean>();
  const [askTrialConsent, setAskTrialConsent] = useState(false);
  const [ready, setReady] = useState(!dock);
  const [editing, setEditing] = useState(false);
  const [showWindowActions, setShowWindowActions] = useState(false);
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const windowId = useRef<number | undefined>(undefined);
  const panel = useRef<HTMLElement>(null);
  const windowActions = useRef<HTMLDivElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const condense = useRef<'waiting' | 'running' | null>(null);
  const sharedSettingWrite = useRef(Promise.resolve());
  const { status, active } = view;
  const embeddedDock = dock && window.parent !== window;
  const taskOnAnotherTab = view.returnTabId !== undefined;
  const showForm = editing || (!taskOnAnotherTab && (!dock || (!active && !view.trial)));
  const searchProblem = status.kind === 'paused' && status.searchProblem;

  function control(command: GuideControl): Promise<GuideViewState | undefined> {
    if (windowId.current === undefined) return Promise.resolve(undefined);
    return browser.runtime.sendMessage({ type: controlMessage, windowId: windowId.current, command }).catch(() => undefined);
  }

  useEffect(() => {
    let mounted = true;
    let receivedUpdate = false;
    let port: ReturnType<typeof browser.runtime.connect> | undefined;
    function onUpdate(message: { type?: string; windowId?: number; state?: GuideViewState }) {
      if (message.type === guideUpdate && message.windowId === windowId.current && message.state) {
        receivedUpdate = true;
        setView(message.state);
      }
    }
    browser.runtime.onMessage.addListener(onUpdate);
    void (async () => {
      const id = dock ? Number(new URLSearchParams(location.search).get('window')) : (await browser.windows.getCurrent()).id;
      if (!mounted || id === undefined || !Number.isSafeInteger(id)) return;
      windowId.current = id;
      if (!dock) port = browser.runtime.connect({ name: nativePanelPort + id });
      const accepted = await control({ kind: 'expand' });
      if (!mounted || !accepted) return;
      const [model, preferences] = await Promise.all([
        browser.storage.session.get([modelSessionKey, goalDraftKey(id)]),
        browser.storage.local.get([modelSettingsKey, trialConsentKey, sharedLookupEnabledKey]),
      ]);
      if (!mounted) return;
      if (!receivedUpdate) setView(accepted);
      const savedGoal = model[goalDraftKey(id)];
      setGoal(dock && !accepted.active && typeof savedGoal === 'string' ? savedGoal : accepted.goal);
      const session = model[modelSessionKey] as ModelSession | undefined;
      // 当前浏览器会话保存密钥和运行配置。重开浏览器时从本地恢复模型选项。
      const savedSettings = session?.settings ?? preferences[modelSettingsKey] as ModelSettings | undefined;
      if (savedSettings) setSettings(restoreModelSettings(savedSettings));
      setUseSharedLookups(preferences[sharedLookupEnabledKey] !== false);
      if (session) { setModelKey(session.key); setHasSavedKey(Boolean(session.key)); }
      const consent = preferences[trialConsentKey];
      if (typeof consent === 'boolean') setTrialConsent(consent);
      else setAskTrialConsent(true);
      setReady(true);
    })().catch(() => {});
    return () => { mounted = false; port?.disconnect(); browser.runtime.onMessage.removeListener(onUpdate); };
  }, [dock]);

  useEffect(() => {
    if (!dock || !ready || !panel.current) return;
    const card = panel.current;
    const dragTitle = card.querySelector('.dock-brand');
    let size = '';
    function resize() {
      const dialog = card.querySelector('dialog[open]');
      if (dialog) observer.observe(dialog);
      const cardHeight = card.getBoundingClientRect().height;
      if (!cardHeight) return;
      const height = Math.ceil(Math.max(cardHeight, dialog ? dialog.scrollHeight + 24 : 0)) + 2;
      const rect = !dialog && dragTitle ? dragTitle.getBoundingClientRect() : undefined;
      const grip: DockGrip | undefined = rect && [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)];
      const measurement = [height, ...(grip ?? [])].join(',');
      if (measurement !== size) { size = measurement; void control({ kind: 'dock-size', height, grip }); }
    }
    const observer = new ResizeObserver(resize);
    observer.observe(card);
    if (dragTitle) observer.observe(dragTitle);
    const dialogs = new MutationObserver(resize);
    dialogs.observe(card, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    window.addEventListener('scroll', resize);
    resize();
    return () => { observer.disconnect(); dialogs.disconnect(); window.removeEventListener('scroll', resize); };
  }, [dock, ready, askTrialConsent, trialConsent]);

  function foldCard() {
    condense.current = null;
    setShowWindowActions(false);
    void control({ kind: 'fold-ball', goalDraft: showForm && !active ? goal : undefined });
  }

  useEffect(() => {
    if (!dock) return;
    function onEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || panel.current?.querySelector('dialog[open]')) return;
      event.preventDefault();
      if (showWindowActions) {
        setShowWindowActions(false);
        moreButton.current?.focus();
      } else foldCard();
    }
    document.addEventListener('keydown', onEscape);
    return () => document.removeEventListener('keydown', onEscape);
  }, [dock, showWindowActions, goal, active, showForm]);

  useEffect(() => {
    if (!showWindowActions) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !windowActions.current?.contains(event.target)) setShowWindowActions(false);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [showWindowActions]);

  useEffect(() => {
    if (!dock || !condense.current) return;
    if (status.kind === 'reading') {
      condense.current = 'running';
      setEditing(false);
    } else if (condense.current === 'running') {
      condense.current = null;
      // 首次有了可执行指引再收成状态球。需要输入或确认时留在卡片里。
      if (active && (status.kind === 'guiding' || status.kind === 'waiting')) {
        setShowWindowActions(false);
        void control({ kind: 'minimize' });
      }
    }
  }, [dock, active, status.kind]);

  function start(resume: boolean, options = settings) {
    setAnswer('');
    if (dock) condense.current = 'waiting';
    // 用户可以在打开共享后立刻开始。先让后台读到刚保存的选择。
    // 用户刚切换共享开关时，等设置写入后再让后台决定这次是否取共享经验。
    void sharedSettingWrite.current.then(() => control({ kind: 'start', goal, settings: options, key: modelKey, allowOpenPage, resume }));
  }

  const pauseOrContinue = active && !taskOnAnotherTab && (status.kind === 'paused'
    ? searchProblem ? <button type="button" onClick={() => {
      const options = { ...settings, useWebSearch: false };
      setSettings(options);
      start(true, options);
    }}>关闭联网并继续</button>
      : <button type="button" onClick={() => view.pausedByUser ? void control({ kind: 'resume' }) : start(true)}>继续引导</button>
    : <button className="quiet" type="button" onClick={() => void control({ kind: 'pause' })}>暂停</button>);

  function changeProvider(provider: ProviderId) {
    if (provider === settings.provider) return;
    setModelKey('');
    setHasSavedKey(false);
    const preset = provider === 'custom' ? { address: settings.address, name: settings.name } : modelProviders[provider];
    setSettings({ ...settings, provider, address: preset.address, name: preset.name });
  }

  function changeModelAddress(address: string) {
    // 切换服务时重新填写对应的密钥，避免把上一个服务的密钥带过去。
    if (URL.parse(address)?.origin !== URL.parse(settings.address)?.origin) { setModelKey(''); setHasSavedKey(false); }
    setSettings({ ...settings, address });
  }

  function reply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!answer.trim()) return;
    void control({ kind: 'reply', text: answer.trim() });
    setAnswer('');
  }

  const heading = <header className="panel-heading">
    <div className={embeddedDock ? 'brand dock-brand' : 'brand'}>
      <img className="brand-mark" src="/icon/48.png" alt="" width="24" height="24" />
      <h1>WebGuide AI</h1>
    </div>
    <div className={dock ? 'dock-window-actions' : 'actions'} ref={windowActions}>
      <QuickGuide />
      {dock ? <>
        <button className="quiet dock-fold" type="button" aria-label="收起卡片" onClick={foldCard}>收起</button>
        <button className="quiet dock-more" type="button" aria-label="更多操作" title="更多操作" ref={moreButton}
          aria-expanded={showWindowActions} aria-controls="dock-window-menu"
          onClick={() => setShowWindowActions(open => !open)}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
            <circle cx="3" cy="8" r="1.25" /><circle cx="8" cy="8" r="1.25" /><circle cx="13" cy="8" r="1.25" />
          </svg>
        </button>
        <div className="dock-window-menu" id="dock-window-menu" hidden={!showWindowActions}>
          <button className="quiet dock-close" type="button" onClick={() => {
            condense.current = null;
            setShowWindowActions(false);
            void control({ kind: 'close-dock' });
          }}>{active ? '关闭并结束引导' : '关闭 WebGuide AI'}</button>
        </div>
      </> : active && !view.compact && <button className="quiet" type="button"
        onClick={() => void control({ kind: 'minimize' })}>收起侧栏</button>}
    </div>
  </header>;

  if (!ready) return <main className="panel" aria-busy="true"><p>正在打开 WebGuide AI…</p></main>;

  if (!dock && view.compact) return <main className="panel">
    {heading}
    <p className="guide-state" data-kind={status.kind} role="status">{status.text}</p>
    <div className="actions">
      <button type="button" onClick={() => void control({ kind: 'expand' })}>展开详情</button>
      {active && <button className="quiet" type="button" onClick={() => void control({ kind: 'stop' })}>停止</button>}
    </div>
  </main>;

  return <main className={dock ? 'panel dock-panel' : 'panel'} ref={panel}>
    {heading}
    {showForm && <>
    {!dock && <p className="intro">说出你想在当前网页完成的事。扩展会把目标和必要的页面线索发给你配置的模型。</p>}
    <form className="task-form" onSubmit={event => { event.preventDefault(); start(false); }}>
      {taskOnAnotherTab && <p className="intro">开始新任务会结束「{view.goal}」。</p>}
      <label>我想做什么
        <textarea value={goal} onChange={event => setGoal(event.target.value)} rows={dock ? 2 : 3} maxLength={500}
          placeholder="例如：带我找到这个页面的导出设置" />
      </label>
      <label>模型服务
        <select value={settings.provider} onChange={event => changeProvider(event.target.value as ProviderId)}>
          {modelProviderGroups.map(group => <optgroup key={group.label} label={group.label}>
            {group.providers.map(id => <option key={id} value={id}>{modelProviders[id].label}</option>)}
          </optgroup>)}
          <option value="custom">自定义接口</option>
        </select>
      </label>
      {(!dock || !hasSavedKey) && <label>模型 API 密钥
        <input type="password" value={modelKey} onChange={event => setModelKey(event.target.value)} autoComplete="off" />
      </label>}
      <details className="settings">
        <summary>模型设置</summary>
        {dock && hasSavedKey && <label>模型 API 密钥
          <input type="password" value={modelKey} onChange={event => setModelKey(event.target.value)} autoComplete="off" />
        </label>}
        {settings.provider === 'custom' && <label>模型 API 地址
          <input value={settings.address} onChange={event => changeModelAddress(event.target.value)} />
        </label>}
        <label>模型名称
          <input value={settings.name} onChange={event => setSettings({ ...settings, name: event.target.value })} />
        </label>
        <label className="checkbox">
          <input type="checkbox" checked={settings.useWebSearch}
            onChange={event => setSettings({ ...settings, useWebSearch: event.target.checked })} />
          联网搜索
        </label>
        <label className="checkbox">
          <input type="checkbox" checked={settings.useExperience}
            onChange={event => setSettings({ ...settings, useExperience: event.target.checked })} />
          启用导航经验（试验）
        </label>
        {settings.useExperience && <label className="checkbox">
          <input type="checkbox" checked={useSharedLookups} onChange={event => {
            const enabled = event.target.checked;
            setUseSharedLookups(enabled);
            sharedSettingWrite.current = sharedSettingWrite.current.then(() =>
              browser.storage.local.set({ [sharedLookupEnabledKey]: enabled })).catch(() => {
              setUseSharedLookups(current => current === enabled ? !enabled : current);
            });
          }} />
          <span>共享导航经验（试验）
            <small className="setting-note">通过组内服务器收发核对过的入口、查找词和标题字号设置。</small>
          </span>
        </label>}
        <label className="checkbox">
          <input type="checkbox" checked={allowOpenPage} onChange={event => {
            setAllowOpenPage(event.target.checked);
            if (!taskOnAnotherTab) void control({ kind: 'allow-open', allowed: event.target.checked });
          }} />
          允许引导直接打开网页
        </label>
      </details>
      <div className="actions">
        <button type="submit" disabled={!goal.trim() || !modelKey.trim()}>开始引导</button>
        {pauseOrContinue}
        {active && !taskOnAnotherTab && <button className="quiet" type="button" onClick={() => void control({ kind: 'stop' })}>停止</button>}
      </div>
    </form>
    </>}
    {(dock || taskOnAnotherTab) && !showForm && view.goal && <h2 className="current-goal">{view.goal}</h2>}
    {taskOnAnotherTab ? <>
      {!editing && <p className="guide-state" data-kind="paused" role="status">原任务已暂停。</p>}
      {editing && status.kind === 'waiting' && <p className="guide-state" data-kind={status.kind} role="status">{status.text}</p>}
      <div className="actions task-actions">
        <button type="button" onClick={() => { setEditing(false); setGoal(view.goal); void control({ kind: 'return-to-task' }); }}>回到原页继续</button>
        {!editing && <button className="quiet" type="button" onClick={() => { setGoal(''); setEditing(true); }}>在此页开始新任务</button>}
      </div>
    </> : (!dock || status.text !== initialStatus.text && (active || !editing)) && <p className="guide-state" data-kind={status.kind} role="status">{status.text}</p>}
    {!taskOnAnotherTab && status.kind === 'asking' && <form onSubmit={reply}>
      <label>补充说明<input value={answer} onChange={event => setAnswer(event.target.value)} maxLength={500} /></label>
      <button type="submit" disabled={!answer.trim()}>回答并继续</button>
    </form>}
    {!taskOnAnotherTab && status.kind === 'confirm' && <div className="actions">
      <p>{status.result}</p>
      <button type="button" onClick={() => void control({ kind: 'confirm', index: status.index })}>
        {status.source === 'point' ? '查看下一个入口' : '确认这项已完成'}
      </button>
    </div>}
    {dock && !showForm && !taskOnAnotherTab && <div className="actions task-actions">
      {pauseOrContinue}
      {active && status.kind === 'paused' && !view.pausedByUser && <button className="quiet" type="button"
        onClick={() => { setGoal(view.goal); setEditing(true); }}>修改目标</button>}
      {active ? <button className="quiet" type="button" onClick={() => void control({ kind: 'stop' })}>停止引导</button>
        : <button className="primary" type="button" onClick={() => { setGoal(''); setEditing(true); setHasSavedKey(Boolean(modelKey)); }}>新任务</button>}
    </div>}
    <TrialSettings enabled={trialConsent === true} firstUse={askTrialConsent} notice={view.trialNotice} onChange={enabled => {
      setTrialConsent(enabled);
      setAskTrialConsent(false);
      void control({ kind: 'consent', enabled });
    }} />
    {reportTrial ? <TrialFeedback id={reportTrial.id} summary={reportTrial} close={() => setReportTrial(undefined)} />
      : view.trial && (!dock || !showForm) && <button className="quiet trial-feedback" type="button" onClick={() => setReportTrial(view.trial)}>{trialConsent ? '补充结果或卡点' : '记录本次试用'}</button>}
  </main>;
}
