/**
 * 【它是干什么的】
 * WebGuide AI 的交互主界面 React（前端界面框架）组件，同时复用于 3 种外壳：浏览器原生侧边栏、网页内嵌浮窗卡片，以及页面禁止嵌入时弹出的独立小窗口。
 * 组件本身不执行网页分析或大模型推理，只负责展示引导状态、收集用户输入与设置，并把操作指令发给后台。
 *
 * 【上下游关系】
 * - 上游挂载：被 `entrypoints/sidepanel/main.tsx`（原生侧栏）和 `entrypoints/dock/main.tsx`（浮窗卡片与独立小窗）直接渲染。
 * - 下游协作：通过 `controlMessage`（控制指令消息）与后台 `entrypoints/background.ts` / `src/guide/controller.ts` 双向通信；内部组合 `QuickGuide`、`HostedLogin`、`SharingSettings`、`TraceSettings` 四个子组件，并读写模型/共享/托管登录存储。
 *
 * 【文件内部主要干哪几件事】
 * 1. 窗口握手与状态同步：确定当前浏览器窗口编号（`windowId`），原生侧栏建立 `nativePanelPort`（后台长连接）上报在场状态，拉取当前引导快照并从 `storage.session`（会话存储）和 `storage.local`（本地存储）恢复草稿、模型选项、共享偏好与托管登录有效期。
 * 2. 浮窗自适应与快捷键：浮窗模式下用 `ResizeObserver`（元素尺寸监听器）和 `MutationObserver`（页面节点变动监听器）实时量取卡片与弹窗高度及标题栏拖拽区（`grip`）发给外层宿主，并支持按 `Escape`（退出键）收起浮窗。
 * 3. 浮窗自动收起状态机（`condense`）：点「开始引导」后依次跟踪「等待 → 读取页面 → 首次给出可执行指引」，就绪时自动折成悬浮球；遇到模型追问、人工确认或异常暂停则留在展开卡片中。
 * 4. 表单与模型配置管理：管理目标输入、模型服务切换、API（应用程序接口）密钥、联网搜索、导航经验与允许直接开页开关，以及提交补充回答、确认步骤和暂停/继续/停止按钮。
 * 5. 异常与跨标签视图分支：自动处理「任务停在其他标签页（回到原页 / 开启新任务）」「模型密钥异常（自动展开设置并聚焦）」「联网异常（一键关闭联网并继续）」等场景。
 *
 * 【关键防坑与边界】
 * - 切服务商必清密钥：`changeProvider` 切换服务商或 `changeModelAddress` 更换不同源（协议、域名、端口不同）的自定义接口地址时立即清空当前 API 密钥，防止把旧服务密钥误发给新服务。
 * - 草稿留存与响应防串台：浮窗收起成球时随 `fold-ball`（收起成悬浮球指令）保存尚未提交的目标文字；所有后台广播均校验 `windowId`，避免多窗口同时开着扩展时界面状态互相串扰。
 */
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { browser } from 'wxt/browser';
import { controlMessage, goalDraftKey, guideUpdate, initialGuideView, initialStatus, modelSessionKey, modelSettingsKey, nativePanelPort } from '../guide/control-messages.js';
import type { DockGrip, GuideControl, GuideViewState, ModelSession, ModelSettings } from '../guide/control-messages.js';
import { defaultSettings, hostedPreset, modelProviderGroups, modelProviders, modelSearchNote, restoreModelSettings } from '../guide/model-providers.js';
import type { ProviderId } from '../guide/model-providers.js';
import { hostedSessionKey, loadHostedSession } from '../guide/hosted-client.js';
import { sharingPreferenceKeys, sharingPreference } from '../guide/sharing-preferences.js';
import { QuickGuide } from './QuickGuide.js';
import { SharingSettings } from './SharingSettings.js';
import { HostedLogin } from './HostedLogin.js';
import { TraceSettings } from './TraceSettings.js';

export function App({ dock = false }: { dock?: boolean }) {
  const [goal, setGoal] = useState('');
  const [settings, setSettings] = useState(defaultSettings);
  const [newTaskAllowOpenPage, setNewTaskAllowOpenPage] = useState(initialGuideView.allowOpenPage);
  const [modelKey, setModelKey] = useState('');
  const [answer, setAnswer] = useState('');
  const [view, setView] = useState(initialGuideView);
  const [sharing, setSharing] = useState<boolean | undefined | null>(null);
  const [ready, setReady] = useState(!dock);
  const [editing, setEditing] = useState(false);
  const [showWindowActions, setShowWindowActions] = useState(false);
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [hostedExpiry, setHostedExpiry] = useState(0);
  const windowId = useRef<number | undefined>(undefined);
  const panel = useRef<HTMLElement>(null);
  const windowActions = useRef<HTMLDivElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const modelDetails = useRef<HTMLDetailsElement>(null);
  // 浮窗自动收起状态机（仅 dock 模式生效）：
  // null（空闲）→ 点击「开始引导」置为 'waiting' → 收到后台 'reading' 置为 'running' 并关闭编辑态
  // → 首次出现可执行的 'guiding'/'waiting' 指引时自动调用 minimize 折叠成悬浮球并归零；
  // 若结果是 'asking'（需回答）、'confirm'（需确认）或暂停出错，则留在展开卡片内等待用户交互。
  const condense = useRef<'waiting' | 'running' | null>(null);
  const { status, active } = view;
  // 派生视图状态：区分内嵌卡片/独立小窗、任务是否停留在别的标签页、是否显示输入表单与异常修复入口。
  const embeddedDock = dock && window.parent !== window;
  const taskOnAnotherTab = view.returnTabId !== undefined;
  const allowOpenPage = taskOnAnotherTab ? newTaskAllowOpenPage : view.allowOpenPage;
  const showForm = editing || (!taskOnAnotherTab && (!dock || (!active && !view.goal)));
  const searchProblem = status.kind === 'paused' && status.searchProblem;
  const modelAccessProblem = !taskOnAnotherTab && status.kind === 'paused' && status.modelAccessProblem;
  const fixingModel = modelAccessProblem && editing;
  const resumeAfterModelChange = fixingModel && goal.trim() === view.goal;
  const searchNote = settings.useWebSearch ? modelSearchNote(settings.address) : undefined;
  const hosted = settings.provider === 'hosted';
  const signedIn = hostedExpiry > Date.now();
  const showStatusBanner = !dock || (status.text !== initialStatus.text && (active || !editing));

  useEffect(() => {
    if (!hosted) return;
    let mounted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function readSession() {
      void loadHostedSession().then(session => {
        if (!mounted) return;
        clearTimeout(timer);
        setHostedExpiry(session?.expiresAt ?? 0);
        if (session) timer = setTimeout(readSession, Math.max(1, session.expiresAt - Date.now()));
      }).catch(() => {});
    }
    function onChange(changes: Record<string, unknown>, area: string) {
      if (area === 'session' && hostedSessionKey in changes) readSession();
    }
    browser.storage.onChanged.addListener(onChange);
    readSession();
    return () => {
      mounted = false;
      clearTimeout(timer);
      browser.storage.onChanged.removeListener(onChange);
    };
  }, [hosted]);

  useEffect(() => {
    if (!fixingModel) return;
    if (modelDetails.current) modelDetails.current.open = true;
    panel.current?.querySelector<HTMLInputElement>('input[type="password"]')?.focus();
  }, [fixingModel]);

  function control(command: GuideControl): Promise<GuideViewState | undefined> {
    if (windowId.current === undefined) return Promise.resolve(undefined);
    return browser.runtime.sendMessage({ type: controlMessage, windowId: windowId.current, command }).catch(() => undefined);
  }

  useEffect(() => {
    let mounted = true;
    let receivedUpdate = false;
    let sharingUpdated = false;
    let port: ReturnType<typeof browser.runtime.connect> | undefined;
    function onUpdate(message: { type?: string; windowId?: number; state?: GuideViewState }) {
      if (message.type === guideUpdate && message.windowId === windowId.current && message.state) {
        receivedUpdate = true;
        setView(message.state);
      }
    }
    function onSharingChanged(changes: Record<string, unknown>, area: string) {
      if (area !== 'local' || !sharingPreferenceKeys.some(key => key in changes)) return;
      sharingUpdated = true;
      void browser.storage.local.get(sharingPreferenceKeys).then(values => {
        if (mounted) setSharing(sharingPreference(values));
      }).catch(() => {});
    }
    browser.runtime.onMessage.addListener(onUpdate);
    browser.storage.onChanged.addListener(onSharingChanged);
    void (async () => {
      const id = dock ? Number(new URLSearchParams(location.search).get('window')) : (await browser.windows.getCurrent()).id;
      if (!mounted || id === undefined || !Number.isSafeInteger(id)) return;
      windowId.current = id;
      if (!dock) port = browser.runtime.connect({ name: nativePanelPort + id });
      const accepted = await control({ kind: 'expand' });
      if (!mounted || !accepted) return;
      const [model, preferences] = await Promise.all([
        browser.storage.session.get([modelSessionKey, goalDraftKey(id)]),
        browser.storage.local.get([modelSettingsKey, ...sharingPreferenceKeys]),
      ]);
      if (!mounted) return;
      if (!receivedUpdate) setView(accepted);
      const savedGoal = model[goalDraftKey(id)];
      setGoal(dock && !accepted.active && typeof savedGoal === 'string' ? savedGoal : accepted.goal);
      const session = model[modelSessionKey] as ModelSession | undefined;
      // 当前浏览器会话保存密钥和运行配置。重开浏览器时从本地恢复模型选项。
      const savedSettings = session?.settings ?? preferences[modelSettingsKey] as ModelSettings | undefined;
      if (savedSettings) setSettings(restoreModelSettings(savedSettings));
      if (session) { setModelKey(session.key); setHasSavedKey(Boolean(session.key)); }
      if (!sharingUpdated) setSharing(sharingPreference(preferences));
      setReady(true);
    })().catch(() => {});
    return () => {
      mounted = false;
      port?.disconnect();
      browser.runtime.onMessage.removeListener(onUpdate);
      browser.storage.onChanged.removeListener(onSharingChanged);
    };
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
  }, [dock, ready]);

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
    void control({ kind: 'start', goal, settings: options, key: modelKey, allowOpenPage, resume });
  }

  let pauseOrContinue: ReactNode;
  if (active && !taskOnAnotherTab) {
    if (status.kind !== 'paused') {
      pauseOrContinue = <button className="quiet" type="button" onClick={() => void control({ kind: 'pause' })}>暂停</button>;
    } else if (modelAccessProblem) {
      pauseOrContinue = !fixingModel && <button type="button" onClick={() => {
        setGoal(view.goal);
        setEditing(true);
      }}>检查模型设置</button>;
    } else if (searchProblem) {
      pauseOrContinue = <button type="button" onClick={() => {
        const options = { ...settings, useWebSearch: false };
        setSettings(options);
        start(true, options);
      }}>关闭联网并继续</button>;
    } else {
      pauseOrContinue = <button type="button" onClick={() => view.pausedByUser ? void control({ kind: 'resume' }) : start(true)}>继续引导</button>;
    }
  }

  function changeProvider(provider: ProviderId) {
    if (provider === settings.provider) return;
    setModelKey('');
    setHasSavedKey(false);
    const preset = provider === 'hosted' ? hostedPreset : provider === 'custom'
      ? { address: settings.address, name: settings.name } : modelProviders[provider];
    setSettings({ ...settings, provider, address: preset.address, name: preset.name,
      useWebSearch: provider === 'hosted' ? false : settings.useWebSearch });
  }

  function changeModelAddress(address: string) {
    // 切换服务时重新填写对应的密钥，避免把上一个服务的密钥带过去。
    if (URL.parse(address)?.origin !== URL.parse(settings.address)?.origin) { setModelKey(''); setHasSavedKey(false); }
    setSettings({ ...settings, address });
  }

  function changeAllowOpenPage(allowed: boolean) {
    if (taskOnAnotherTab) {
      setNewTaskAllowOpenPage(allowed);
      return;
    }
    // 立即显示本次点击，后台随后把同一设置同步给窗口里的其他界面。
    setView(current => ({ ...current, allowOpenPage: allowed }));
    void control({ kind: 'allow-open', allowed });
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

  const apiKeyField = <label>模型 API 密钥
    <input type="password" value={modelKey} onChange={event => setModelKey(event.target.value)} autoComplete="off" />
  </label>;

  const modelSettingsSection = <details className="settings" ref={modelDetails}>
    <summary>模型设置</summary>
    {!hosted && dock && hasSavedKey && apiKeyField}
    {settings.provider === 'custom' && <label>模型 API 地址
      <input value={settings.address} onChange={event => changeModelAddress(event.target.value)} />
    </label>}
    {!hosted && <><label>模型名称
      <input value={settings.name} onChange={event => setSettings({ ...settings, name: event.target.value })} />
    </label>
    <label className="checkbox">
      <input type="checkbox" checked={settings.useWebSearch}
        aria-describedby={searchNote ? 'model-search-note' : undefined}
        onChange={event => setSettings({ ...settings, useWebSearch: event.target.checked })} />
      联网搜索
    </label>
    {searchNote && <p id="model-search-note" className="search-note">{searchNote}</p>}</>}
    <label className="checkbox">
      <input type="checkbox" checked={settings.useExperience}
        onChange={event => setSettings({ ...settings, useExperience: event.target.checked })} />
      <span>使用导航经验<small className="setting-note">引导时在本机学习和复用经验。开启经验共享后，也会查询共享经验库。</small></span>
    </label>
    <label className="checkbox">
      <input type="checkbox" checked={allowOpenPage} onChange={event => changeAllowOpenPage(event.target.checked)} />
      允许引导直接打开网页
    </label>
  </details>;

  const statusBanner = taskOnAnotherTab ? <>
    {!editing && <p className="guide-state" data-kind="paused" role="status">原任务已暂停。</p>}
    {editing && status.kind === 'waiting' && <p className="guide-state" data-kind={status.kind} role="status">{status.text}</p>}
    <div className="actions task-actions">
      <button type="button" onClick={() => { setEditing(false); setGoal(view.goal); void control({ kind: 'return-to-task' }); }}>回到原页继续</button>
      {!editing && <button className="quiet" type="button" onClick={() => {
        setGoal('');
        setNewTaskAllowOpenPage(view.allowOpenPage);
        setEditing(true);
      }}>在此页开始新任务</button>}
    </div>
  </> : showStatusBanner && <p className="guide-state" data-kind={status.kind} role="status">{status.text}</p>;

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
    <form className="task-form" onSubmit={event => { event.preventDefault(); start(Boolean(resumeAfterModelChange)); }}>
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
          <option value="hosted">WebGuide 托管（邀请制）</option>
        </select>
      </label>
      {hosted && <HostedLogin signedIn={signedIn} onLogout={() => { if (active) void control({ kind: 'pause' }); }} />}
      {!hosted && (!dock || !hasSavedKey) && apiKeyField}
      {modelSettingsSection}
      <div className="actions">
        <button type="submit" disabled={!goal.trim() || (hosted ? !signedIn : !modelKey.trim())}>{resumeAfterModelChange ? '保存并继续' : '开始引导'}</button>
        {pauseOrContinue}
        {active && !taskOnAnotherTab && <button className="quiet" type="button" onClick={() => void control({ kind: 'stop' })}>停止</button>}
      </div>
    </form>
    </>}
    {(dock || taskOnAnotherTab) && !showForm && view.goal && <h2 className="current-goal">{view.goal}</h2>}
    {statusBanner}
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
      {active && status.kind === 'paused' && !view.pausedByUser && !modelAccessProblem && <button className="quiet" type="button"
        onClick={() => { setGoal(view.goal); setEditing(true); }}>修改目标</button>}
      {active ? <button className="quiet" type="button" onClick={() => void control({ kind: 'stop' })}>停止引导</button>
        : <button className="primary" type="button" onClick={() => { setGoal(''); setEditing(true); setHasSavedKey(Boolean(modelKey)); }}>新任务</button>}
    </div>}
    {sharing !== null && <SharingSettings enabled={sharing} onChange={setSharing} />}
    {showForm && <TraceSettings />}
  </main>;
}
