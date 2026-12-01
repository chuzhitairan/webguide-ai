import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { browser } from 'wxt/browser';
import { deepSeekOrigin } from '../../../api/src/deepseek-search.js';
import { controlMessage, defaultSettings, guideUpdate, initialStatus, modelSessionKey, modelSettingsKey } from '../guide/control-messages.js';
import type { GuideControl, GuideViewState, ModelSession, ModelSettings } from '../guide/control-messages.js';
import { trialConsentKey } from '../guide/trial-client.js';
import { TrialFeedback } from './TrialFeedback.js';
import { TrialSettings } from './TrialSettings.js';

const emptyView: GuideViewState = { goal: '', status: initialStatus, active: false, compact: false, trialNotice: '' };

export function App() {
  const [goal, setGoal] = useState('');
  const [settings, setSettings] = useState(defaultSettings);
  const [allowOpenPage, setAllowOpenPage] = useState(true);
  const [modelKey, setModelKey] = useState('');
  const [answer, setAnswer] = useState('');
  const [view, setView] = useState(emptyView);
  const [reportTrial, setReportTrial] = useState<GuideViewState['trial']>();
  const [trialConsent, setTrialConsent] = useState<boolean>();
  const [askTrialConsent, setAskTrialConsent] = useState(false);
  const windowId = useRef<number | undefined>(undefined);
  const { status, active } = view;
  const officialDeepSeek = URL.parse(settings.address.trim())?.origin === deepSeekOrigin;

  function control(command: GuideControl): Promise<GuideViewState | undefined> {
    if (windowId.current === undefined) return Promise.resolve(undefined);
    return browser.runtime.sendMessage({ type: controlMessage, windowId: windowId.current, command }).catch(() => undefined);
  }

  useEffect(() => {
    let mounted = true;
    function onUpdate(message: { type?: string; windowId?: number; state?: GuideViewState }) {
      if (message.type === guideUpdate && message.windowId === windowId.current && message.state) setView(message.state);
    }
    browser.runtime.onMessage.addListener(onUpdate);
    void browser.windows.getCurrent().then(async current => {
      if (!mounted || current.id === undefined) return;
      windowId.current = current.id;
      const [view, model, preferences] = await Promise.all([
        control({ kind: 'expand' }), browser.storage.session.get(modelSessionKey),
        browser.storage.local.get([modelSettingsKey, trialConsentKey]),
      ]);
      if (!mounted) return;
      if (view) { setView(view); setGoal(view.goal); }
      const session = model[modelSessionKey] as ModelSession | undefined;
      const savedSettings = session?.settings ?? preferences[modelSettingsKey] as ModelSettings | undefined;
      if (savedSettings) setSettings({ ...defaultSettings, ...savedSettings });
      if (session) setModelKey(session.key);
      const consent = preferences[trialConsentKey];
      if (typeof consent === 'boolean') setTrialConsent(consent);
      else setAskTrialConsent(true);
    }).catch(() => {});
    return () => { mounted = false; browser.runtime.onMessage.removeListener(onUpdate); };
  }, []);

  function start(resume: boolean) {
    setAnswer('');
    void control({ kind: 'start', goal, settings, key: modelKey, allowOpenPage, resume });
  }

  function changeModelAddress(address: string) {
    // 切换服务时重新填写对应的密钥，避免把上一个服务的密钥带过去。
    if (URL.parse(address)?.origin !== URL.parse(settings.address)?.origin) setModelKey('');
    setSettings({ ...settings, address });
  }

  function reply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!answer.trim()) return;
    void control({ kind: 'reply', text: answer.trim() });
    setAnswer('');
  }

  const heading = <header className="panel-heading">
    <div className="brand"><span className="brand-mark" aria-hidden="true" /><h1>WebGuide AI</h1></div>
    {active && !view.compact && <button className="quiet" type="button" onClick={() => void control({ kind: 'minimize' })}>收起侧栏</button>}
  </header>;

  if (view.compact) return <main className="panel">
    {heading}
    <p className="guide-state" data-kind={status.kind} role="status">{status.text}</p>
    <div className="actions">
      <button type="button" onClick={() => void control({ kind: 'expand' })}>展开详情</button>
      {active && <button className="quiet" type="button" onClick={() => void control({ kind: 'stop' })}>停止</button>}
    </div>
  </main>;

  return <main className="panel">
    {heading}
    <p className="intro">说出你想在当前网页完成的事。扩展会把目标和必要的页面线索发给你配置的模型。</p>
    <form className="task-form" onSubmit={event => { event.preventDefault(); start(false); }}>
      <label>我想做什么
        <textarea value={goal} onChange={event => setGoal(event.target.value)} rows={3} maxLength={500}
          placeholder="例如：带我找到这个页面的导出设置" />
      </label>
      <label>模型 API 密钥
        <input type="password" value={modelKey} onChange={event => setModelKey(event.target.value)} autoComplete="off" />
      </label>
      <details className="settings">
        <summary>模型设置</summary>
        <label>模型 API 地址
          <input value={settings.address} onChange={event => changeModelAddress(event.target.value)} />
        </label>
        <label>模型名称
          <input value={settings.name} onChange={event => setSettings({ ...settings, name: event.target.value })} />
        </label>
        {officialDeepSeek && <label className="checkbox">
          <input type="checkbox" checked={settings.useDeepSeekSearch}
            onChange={event => setSettings({ ...settings, useDeepSeekSearch: event.target.checked })} />
          启用 DeepSeek 内置联网搜索
        </label>}
        <label className="checkbox">
          <input type="checkbox" checked={settings.useExperience}
            onChange={event => setSettings({ ...settings, useExperience: event.target.checked })} />
          启用导航经验（试验）
        </label>
        <label className="checkbox">
          <input type="checkbox" checked={allowOpenPage} onChange={event => {
            setAllowOpenPage(event.target.checked);
            void control({ kind: 'allow-open', allowed: event.target.checked });
          }} />
          允许引导直接打开网页
        </label>
      </details>
      <div className="actions">
        <button type="submit" disabled={!goal.trim() || !modelKey.trim()}>开始引导</button>
        {active && status.kind === 'paused' && <button type="button" onClick={() => start(true)}>继续引导</button>}
        {active && <button className="quiet" type="button" onClick={() => void control({ kind: 'stop' })}>停止</button>}
      </div>
    </form>
    <p className="guide-state" data-kind={status.kind} role="status">{status.text}</p>
    {status.kind === 'asking' && <form onSubmit={reply}>
      <label>补充说明<input value={answer} onChange={event => setAnswer(event.target.value)} maxLength={500} /></label>
      <button type="submit" disabled={!answer.trim()}>回答并继续</button>
    </form>}
    {status.kind === 'confirm' && <div className="actions">
      <p>{status.result}</p>
      <button type="button" onClick={() => void control({ kind: 'confirm', index: status.index })}>
        {status.source === 'point' ? '查看下一个入口' : '确认这项已完成'}
      </button>
    </div>}
    <TrialSettings enabled={trialConsent === true} firstUse={askTrialConsent} notice={view.trialNotice} onChange={enabled => {
      setTrialConsent(enabled);
      setAskTrialConsent(false);
      void control({ kind: 'consent', enabled });
    }} />
    {reportTrial ? <TrialFeedback id={reportTrial.id} summary={reportTrial} close={() => setReportTrial(undefined)} />
      : view.trial && <button className="quiet trial-feedback" type="button" onClick={() => setReportTrial(view.trial)}>{trialConsent ? '补充结果或卡点' : '记录本次试用'}</button>}
  </main>;
}
