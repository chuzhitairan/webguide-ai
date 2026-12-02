import { useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { trialConsentKey } from '../guide/trial-client.js';

export function TrialSettings({ enabled, firstUse, notice, onChange }: {
  enabled: boolean; firstUse: boolean; notice: string; onChange(enabled: boolean): void;
}) {
  const [showConsent, setShowConsent] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const open = firstUse || showConsent;

  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
  }, [open]);

  async function save(value: boolean) {
    try {
      await browser.storage.local.set({ [trialConsentKey]: value });
      setShowConsent(false);
      setAccepted(false);
      setError('');
      onChange(value);
    } catch {
      setError('无法保存试用设置，请重试。');
    }
  }

  return <>
    <details className="trial-record">
      <summary>{enabled ? '组内试用 · 自动记录已开启' : '组内试用 · 开启自动记录'}</summary>
      <p>{enabled ? '引导期间会自动分享试用记录。' : '将引导经过分享给项目组，帮助我们找出卡点。'}</p>
      <button type="button" onClick={() => enabled ? void save(false) : setShowConsent(true)}>
        {enabled ? '关闭自动记录' : '查看说明并开启'}
      </button>
      {!open && error && <p>{error}</p>}
      {notice && <p>{notice}</p>}
    </details>
    {open && <dialog ref={dialog} className="trial-consent" aria-labelledby="trial-consent-title" onCancel={event => {
      event.preventDefault();
      void save(false);
    }}>
      <h2 id="trial-consent-title">分享试用记录</h2>
      <p>开启后，WebGuide AI 会把任务原文、站点和页面标题、模型看到的部分控件名称、引导决定与提示、点击的控件、请求耗时和高亮结果发给项目组，用于分析卡点和整理导航经验。</p>
      <p>这些记录可能包含你输入的任务文字或网页显示的名称。试用记录不包含模型 API 密钥、网站 Cookie、表单输入值或网页截图。你可随时在「组内试用」关闭。</p>
      <label className="checkbox"><input type="checkbox" checked={accepted} onChange={event => setAccepted(event.target.checked)} />
        我同意自动分享上述试用记录
      </label>
      <div className="actions">
        <button type="button" disabled={!accepted} onClick={() => void save(true)}>同意并开启</button>
        <button type="button" onClick={() => void save(false)}>暂不开启</button>
      </div>
      {error && <p>{error}</p>}
    </dialog>}
  </>;
}
