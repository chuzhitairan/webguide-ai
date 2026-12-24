/**
 * 【它是干什么的】
 * 「共享导航经验」的首次知情弹窗与后续设置管理组件，确保用户先明确同意才会参与经验共享，绝不静默上传。
 *
 * 【谁会用到它】
 * 渲染在主界面 `src/sidepanel/App.tsx` 底部，由主界面传入当前共享开关状态与变更回调。
 *
 * 【核心做的事】
 * - 首次使用（开关状态未决定）时自动打开原生 `<dialog>`（模态弹窗）说明分享字段与隐私边界，直接关闭弹窗会默认保存为「暂不开启」。
 * - 非首次使用时折叠成底部「经验共享」设置区，用户可随时重新打开弹窗切换开关。
 * - 调用 `src/guide/sharing-preferences.ts` 的 `saveSharingPreference` 持久化选择，并防止保存期间重复点击。
 */
import { useEffect, useRef, useState } from 'react';
import { saveSharingPreference } from '../guide/sharing-preferences.js';

export function SharingSettings({ enabled, onChange }: {
  enabled: boolean | undefined; onChange(enabled: boolean): void;
}) {
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const firstUse = enabled === undefined;
  const open = firstUse || reviewing;

  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
  }, [open]);

  async function save(next: boolean) {
    if (saving) return;
    setSaving(true);
    try {
      await saveSharingPreference(next);
      setReviewing(false);
      setError('');
      onChange(next);
    } catch {
      setError('无法保存共享设置，请重试。');
    } finally {
      setSaving(false);
    }
  }

  function dismiss() {
    if (saving) return;
    if (firstUse) void save(false);
    else { setReviewing(false); setError(''); }
  }

  return <>
    {!firstUse && <details className="sharing-settings">
      <summary>经验共享</summary>
      <p>{enabled ? '已开启。引导时会使用并贡献共享经验。' : '已关闭。引导时使用本机经验。'}</p>
      <button type="button" disabled={saving} onClick={() => { setError(''); setReviewing(true); }}>管理经验共享</button>
    </details>}
    {open && <dialog ref={dialog} className="sharing-dialog" aria-labelledby="sharing-title" onCancel={event => {
      event.preventDefault();
      dismiss();
    }}>
      <h2 id="sharing-title">共享导航经验</h2>
      <p>开启后，WebGuide AI 可以复用其他用户验证过的路线，也会把你走通的步骤和查找线索贡献给经验库。</p>
      <p>会分享站点、控件短名称、用于匹配页面的摘要，以及经验是否有效。不会发送任务原文或完整操作记录。你可以随时在「经验共享」关闭。</p>
      <div className="actions">
        <button type="button" className="primary" disabled={saving} onClick={() => void save(!enabled)}>{enabled ? '关闭经验共享' : '开启经验共享'}</button>
        <button type="button" disabled={saving} onClick={dismiss}>{firstUse ? '暂不开启' : '取消'}</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </dialog>}
  </>;
}
