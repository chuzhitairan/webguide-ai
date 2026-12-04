import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { deleteGuideHistory, historyConsentKey, historyRecordPrefix, readGuideHistory } from '../guide/guide-history.js';
import type { HistoryRecord } from '../guide/guide-history.js';

const sourceLabels = { page: '网页已核对', user: '用户已确认' };

export function GuideHistory({ notice }: { notice?: string }) {
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState<boolean>();
  const [records, setRecords] = useState<HistoryRecord[]>();
  const [pending, setPending] = useState(false);
  const [deleting, setDeleting] = useState<string>();
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    let revision = 0;
    function refresh() {
      const request = ++revision;
      void Promise.all([browser.storage.local.get(historyConsentKey), readGuideHistory()]).then(([preferences, history]) => {
        if (request !== revision) return;
        setEnabled(typeof preferences[historyConsentKey] === 'string');
        setRecords(history);
      }).catch(() => { if (request === revision) setError('无法读取本机引导历史。'); });
    }
    const onChanged: Parameters<typeof browser.storage.local.onChanged.addListener>[0] = changes => {
      if (Object.keys(changes).some(key => key === historyConsentKey || key.startsWith(historyRecordPrefix))) refresh();
    };
    browser.storage.local.onChanged.addListener(onChanged);
    refresh();
    return () => { revision++; browser.storage.local.onChanged.removeListener(onChanged); };
  }, [open]);

  async function changeConsent(value: boolean) {
    setPending(true);
    setError('');
    try {
      if (value) await browser.storage.local.set({ [historyConsentKey]: crypto.randomUUID() });
      else await browser.storage.local.remove(historyConsentKey);
      setEnabled(value);
    } catch {
      setError('无法保存本机记录设置，请重试。');
    } finally {
      setPending(false);
    }
  }

  async function remove(id: string) {
    setPending(true);
    setError('');
    try {
      await deleteGuideHistory(id);
      setRecords(current => current?.filter(record => record.id !== id));
      setDeleting(undefined);
    } catch {
      setError('无法删除这条记录，请重试。');
    } finally {
      setPending(false);
    }
  }

  return <details className="guide-history" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>本机引导历史</summary>
    <p>开启后，新引导结束时会把目标、关键步骤和结果保存在此浏览器。</p>
    <label className="checkbox"><input type="checkbox" checked={enabled === true} disabled={enabled === undefined || pending}
      onChange={event => void changeConsent(event.target.checked)} />开启本机记录</label>
    {records?.length === 0 && <p>还没有本机引导记录。</p>}
    {records && records.length > 0 && <ul className="guide-history-list" aria-label="引导记录">
      {records.map(({ id, goal, endedAt, steps, result }) => <li key={id}>
        <details onToggle={event => { if (!event.currentTarget.open && deleting === id) setDeleting(undefined); }}>
          <summary>{goal}<time dateTime={new Date(endedAt).toISOString()}>{new Date(endedAt).toLocaleString()}</time></summary>
          <p><strong>结果来源</strong> {result.sources.map(source => sourceLabels[source]).join('、') || '结果未知'}</p>
          <p>{result.text}</p>
          <p><strong>关键步骤</strong></p>
          {steps.length ? <ol>{steps.map((step, index) => <li key={index}>
            {step.kind === 'click' ? '点击' : '提示'} · {step.text}
          </li>)}</ol> : <p>没有记录到关键步骤。</p>}
          {deleting === id ? <div className="actions">
            <button type="button" disabled={pending} onClick={() => void remove(id)}>确认删除</button>
            <button className="quiet" type="button" disabled={pending} onClick={() => setDeleting(undefined)}>取消</button>
          </div> : <button className="quiet" type="button" disabled={pending} onClick={() => setDeleting(id)}>删除记录</button>}
        </details>
      </li>)}
    </ul>}
    {(error || notice) && <p role="alert">{error || notice}</p>}
  </details>;
}
