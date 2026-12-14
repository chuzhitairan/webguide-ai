import { useEffect, useRef, useState } from 'react';
import { consoleApi, consolePath } from '@webguide/shared/console';
import { evalSummary, isEvalReport, isPublicEval, pairedEval } from '@webguide/shared/harness-eval';
import type { EvalReport, EvalRun, EvalStrategy, EvalTrial } from '@webguide/shared/harness-eval';
import { messageOf, request } from './api.js';

/**
 * Harness Eval 可复现评测对比面板。
 * 支持公开快照内策略对比（如“关闭经验” vs “复用经验”），以及治理角色登录后的跨报告档案对比；
 * 通过 `sameConditions` 门禁防止把不同来源、套件、浏览器或随机种子的报告强行混做配对检验。
 */

const sources = { replay: '离线回放', simulation: '模拟页面', 'real-site': '真实站点抽样' };
const strategies = { off: '关闭经验', learn: '首次学习', reuse: '复用经验' };
const metric = (value: number | null, unit = '') => value === null ? '无数据' : value.toLocaleString() + unit;
const pct = (value: number) => value.toLocaleString('zh-CN', { style: 'percent', maximumFractionDigits: 1 });

function Summary({ caption, trials }: { caption: string; trials: EvalTrial[] }) {
  const stats = evalSummary(trials);
  const planned = trials.filter(trial => trial.expected === 'complete').length;
  const completed = trials.filter(trial => trial.expected === 'complete' && trial.truth && trial.announced).length;
  return <tr><th scope="row">{caption}</th><td>{stats.trials}</td>
    <td>{planned ? pct(completed / planned) + `（${completed}/${planned}）` : '无正例'}</td>
    <td>{stats.falseCompletions}/{stats.trials}</td>
    <td>{stats.announcements ? `${stats.falseCompletions}/${stats.announcements}` : '无宣告'} </td>
    <td>{metric(stats.p50, ' ms')} / {metric(stats.p95, ' ms')}</td>
    <td>{stats.unhighlighted}</td><td>{stats.calls}</td></tr>;
}

function ReportDescription({ report }: { report: EvalReport }) {
  return <p className="muted">{sources[report.source]} · {report.date} · <code>{report.revision.slice(0, 10)}</code> ·
    {' '}{report.suite} · {report.browser} · {report.environment} · {report.model} · 种子 {report.seed} · {report.passed ? '通过' : '未通过'}</p>;
}

function runLabel(run: EvalRun) {
  return `${sources[run.source]} · ${run.date} · ${run.model} · ${run.revision.slice(0, 10)} · ${run.id.slice(0, 7)}`;
}

function TrialResults({ title, report }: { title: string; report: EvalReport }) {
  return <section className="surface">
    <div className="section-title"><h2>{title}</h2><span>{report.trials.length} 次观察</span></div>
    <div className="scroll"><table><thead><tr><th>任务</th><th>试次</th><th>策略</th><th>DOM 真值</th><th>引导结果</th>
      <th>首次高亮</th><th>模型调用</th></tr></thead><tbody>
      {report.trials.map(trial => <tr key={`${trial.caseId}:${trial.trial}:${trial.strategy}`}><th scope="row">{trial.caseId}</th>
        <td>{trial.trial}</td><td>{strategies[trial.strategy]}</td>
        <td>{trial.truth ? '目标已实现' : '目标未实现'}（预期{trial.expected === 'complete' ? '完成' : '阻断'}）</td>
        <td>{trial.announced ? trial.truth ? '完成' : '误收尾' : '未宣布完成'}</td>
        <td>{metric(trial.highlightMs, ' ms')}</td><td>{trial.calls}</td></tr>)}
    </tbody></table></div>
  </section>;
}

export function Eval({ internal }: { internal: boolean }) {
  const [snapshot, setSnapshot] = useState<EvalReport>();
  const [runs, setRuns] = useState<EvalRun[]>([]);
  const [selected, setSelected] = useState('');
  const [compare, setCompare] = useState('');
  const [loaded, setLoaded] = useState<Record<string, EvalReport>>({});
  const loadedRef = useRef<Record<string, EvalReport>>({});
  const [left, setLeft] = useState<EvalStrategy>('off');
  const [right, setRight] = useState<EvalStrategy>('reuse');
  const [notice, setNotice] = useState('正在读取公开评测…');
  const [serverNotice, setServerNotice] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void request<unknown>(consolePath + 'demo/eval.json', { signal: controller.signal }).then(value => {
      if (isPublicEval(value)) setSnapshot(value.report);
      else setNotice('公开评测快照格式无效。');
    }).catch(() => { if (!controller.signal.aborted) setNotice('暂无公开评测快照。'); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!internal) return;
    const controller = new AbortController();
    void request<EvalRun[]>(consoleApi + '/evaluations', { signal: controller.signal }).then(setRuns).catch(error => {
      if (!controller.signal.aborted) setServerNotice(messageOf(error));
    });
    return () => controller.abort();
  }, [internal]);
  useEffect(() => {
    if (!internal) return;
    // 只拉取尚未缓存在 loaded 中的报告，避免反复切换下拉选项时重复请求同一份不可变评测档案。
    const ids = [...new Set([selected, compare])].filter(id => id && !loadedRef.current[id]);
    setServerNotice('');
    if (!ids.length) return;
    const controller = new AbortController();
    for (const id of ids) {
      void request<unknown>(consoleApi + '/evaluation?id=' + id, { signal: controller.signal }).then(report => {
        if (isEvalReport(report)) {
          loadedRef.current[id] = report;
          setLoaded(previous => ({ ...previous, [id]: report }));
        } else setServerNotice('评测报告格式无效。');
      }).catch(error => { if (!controller.signal.aborted) setServerNotice(messageOf(error)); });
    }
    return () => controller.abort();
  }, [internal, selected, compare]);

  const report = internal && selected ? loaded[selected] : snapshot;
  const other = internal && compare ? loaded[compare] : report;
  // 配对检验前提门禁：仅当两份报告的评测来源、套件、浏览器、系统环境与随机种子完全一致时才做配对统计与 Token 节省率计算。
  const sameConditions = report && other && report.source === other.source && report.suite === other.suite
    && report.browser === other.browser && report.environment === other.environment && report.seed === other.seed;
  const baseline = report?.trials.filter(trial => trial.strategy === left) ?? [];
  const comparison = other?.trials.filter(trial => trial.strategy === right) ?? [];
  const result = sameConditions && pairedEval(baseline, comparison);
  const pairs = result ? result.paired : [];

  return <>
    <section className="surface">
      <div className="section-title"><h2>策略对比</h2><span>{internal ? '评测档案' : '公开评测快照'}</span></div>
      <div className="eval-controls">
        {internal && <><label>基准报告<select value={selected} onChange={event => setSelected(event.target.value)}>
          <option value="">公开快照</option>{runs.map(run => <option value={run.id} key={run.id}>{runLabel(run)}</option>)}
        </select></label><label>对比报告<select value={compare} onChange={event => setCompare(event.target.value)}>
          <option value="">与基准相同</option>{runs.map(run => <option value={run.id} key={run.id}>{runLabel(run)}</option>)}
        </select></label></>}
        <label>基准策略<select value={left} onChange={event => setLeft(event.target.value as EvalStrategy)}>
          {Object.entries(strategies).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select></label><label>对比策略<select value={right} onChange={event => setRight(event.target.value as EvalStrategy)}>
          {Object.entries(strategies).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select></label>
      </div>
      {serverNotice && <p role="status">{serverNotice}</p>}
      {report ? <ReportDescription report={report} /> : !serverNotice && <p role="status">{selected ? '正在读取评测档案…' : notice}</p>}
      {report && !other && !serverNotice && <p role="status">正在读取对比报告…</p>}
      {other && other !== report && <ReportDescription report={other} />}
      {report && other && <>
        <p>{sameConditions ? `已配对 ${pairs.length} 组试次。按任务、重复序号和预期结果对应。` : '评测来源或环境不同，分别展示统计。'}</p>
        {sameConditions && pairs.length === 0 && <p>未找到相同试次，分别展示统计。</p>}
        <div className="scroll"><table><thead><tr><th>策略</th><th>试次</th><th>正例完成率</th><th>误收尾 / 试次</th>
          <th>误收尾 / 宣告完成</th><th>首次高亮 P50 / P95</th><th>未高亮</th><th>模型调用合计</th></tr></thead><tbody>
          <Summary caption={strategies[left]} trials={pairs.length ? pairs.map(pair => pair.left) : baseline} />
          <Summary caption={strategies[right]} trials={pairs.length ? pairs.map(pair => pair.right) : comparison} />
        </tbody></table></div>
        {result && <p className="muted">Token 节省率 {result.tokenSavings === null ? '无实测数据' : pct(result.tokenSavings)} ·
          {' '}{result.measured}/{pairs.length} 对有双方实测用量</p>}
      </>}
    </section>
    {report && <TrialResults title="基准报告逐项结果" report={report} />}
    {other && other !== report && <TrialResults title="对比报告逐项结果" report={other} />}
  </>;
}
