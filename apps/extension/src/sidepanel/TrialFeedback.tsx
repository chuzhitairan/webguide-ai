import { useState } from 'react';
import type { FormEvent } from 'react';
import { parseTrialRecord, trialOutcomes, trialStages, trialTextLimits } from '../../../api/src/trial-record.js';
import type { TrialRecord, TrialSummary } from '../../../api/src/trial-record.js';
import { sendTrial } from '../guide/trial-client.js';

export function TrialFeedback({ id, summary, close }: { id: string; summary: TrialSummary; close(): void }) {
  const [goal, setGoal] = useState(summary.goal);
  const [site, setSite] = useState(summary.site);
  const [outcome, setOutcome] = useState<TrialRecord['outcome'] | ''>('');
  const [feedback, setFeedback] = useState('');
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');
  const [receipt, setReceipt] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || receipt || !outcome) return;
    const { guideStage, modelCalls, experienceEnabled } = summary;
    const payload = parseTrialRecord({ id, goal: goal.trim(), site: site.trim(), guideStage, modelCalls,
      experienceEnabled, outcome, feedback: feedback.trim() });
    if (!payload) {
      setMessage('请检查任务和站点字段。站点只填域名，也可留空。');
      return;
    }
    setSending(true);
    setMessage('正在提交试用记录…');
    try {
      const result = await sendTrial(payload);
      if (result === 'conflict') {
        setMessage('本次试用已有一条补充记录。');
        return;
      }
      if (result === 'failed') {
        setMessage('暂未收到提交确认。可以再试一次。');
        return;
      }
      setReceipt(id);
      setMessage('试用记录已提交。');
    } finally {
      setSending(false);
    }
  }

  return <section className="trial-record" aria-label="试用记录">
    <h2>试用记录</h2>
    {receipt ? <>
      <p role="status">{message}</p>
      <p>记录编号 <code>{receipt}</code></p>
      <button type="button" onClick={close}>关闭</button>
    </> : <form onSubmit={submit}>
      <p>提交前可以改写任务和反馈，请去掉账号、项目名等私人信息。提交后，项目组可查看以下记录。</p>
      <label>要分享的任务
        <textarea required value={goal} onChange={event => setGoal(event.target.value)} rows={2}
          maxLength={trialTextLimits.goal} disabled={sending} />
      </label>
      <label>起始站点域名（可留空）
        <input value={site} onChange={event => setSite(event.target.value)} maxLength={trialTextLimits.site} disabled={sending} />
      </label>
      <p>引导进度为{trialStages[summary.guideStage]}，模型调用 {summary.modelCalls} 次，期间{summary.experienceEnabled ? '启用过' : '未启用'}导航经验。</p>
      <label>实际结果
        <select required value={outcome} onChange={event => setOutcome(event.target.value as TrialRecord['outcome'] | '')} disabled={sending}>
          <option value="">请选择</option>
          {Object.entries(trialOutcomes).map(([value, name]) => <option value={value} key={value}>{name}</option>)}
        </select>
      </label>
      <label>卡点或反馈（可留空）
        <textarea value={feedback} onChange={event => setFeedback(event.target.value)} rows={2}
          maxLength={trialTextLimits.feedback} disabled={sending} placeholder="例如：能找到导出面板，但高亮了另一个加号" />
      </label>
      <div className="actions">
        <button type="submit" disabled={sending || !outcome || !goal.trim()}>提交试用记录</button>
        <button type="button" disabled={sending} onClick={close}>取消</button>
      </div>
      {message && <p role="status">{message}</p>}
    </form>}
  </section>;
}
