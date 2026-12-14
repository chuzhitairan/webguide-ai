import { useEffect, useState } from 'react';
import { consoleApi, consolePath } from '@webguide/shared/console';
import { isPublicTrace } from '@webguide/shared/navigation-trace';
import type { PublicTrace, TraceDetail, TraceMode, TraceOutcome, TraceSpan, TraceStage } from '@webguide/shared/navigation-trace';
import { messageOf, request } from './api.js';

/**
 * Agent Trace 阶段瀑布流视图。
 * 未登录时展示脱敏构建样例（`demo/trace.json`）；登录后按页拉取本人上传的诊断记录，
 * 并在每个模型判断 Span 下方关联展示托管网关记录的模型切换、响应头耗时与 Token 结算明细。
 */

const stages: Record<TraceStage, string> = { observe: '页面观察', read: '补看', cache: '会话目录缓存', experience: '导航经验',
  model: '模型判断', fallback: '切换备用模型', retry: '重新判断', verify: 'DOM 核验', result: '引导状态' };
const outcomes: Record<TraceOutcome, string> = { ok: '通过', empty: '无结果', hit: '命中', miss: '未命中', wait: '等待',
  rejected: '未通过', timeout: '超时', cancelled: '取消', failed: '失败', complete: '已完成', paused: '已暂停', stopped: '已停止' };
const modeLabel: Record<TraceMode, string> = { hosted: '托管', direct: '直连' };
type Listing = { id: string; createdAt: number; mode: TraceMode; result: TraceOutcome | null };

function Timeline({ rows }: { rows: (TraceSpan & { attempts?: TraceDetail['events'][number]['attempts'] })[] }) {
  // 甘特图相对偏移缩放：取整轮最晚结束时刻作为 100% 基准，各阶段条按 `atMs / maximum` 与 `durationMs / maximum` 映射位置和宽度。
  const maximum = Math.max(1, ...rows.map(row => row.atMs + row.durationMs));
  const ordered = [...rows].sort((a, b) => a.atMs - b.atMs);
  return <section className="surface trace-timeline" aria-label="阶段时间轴">
    <div className="section-title"><h2>阶段时间轴</h2><span>0–{maximum.toLocaleString()} ms</span></div>
    {ordered.map((row, index) => <div key={index} className="trace-step">
      <div className="trace-meta"><strong>{stages[row.stage]}</strong><small>{outcomes[row.outcome]} · {row.durationMs.toLocaleString()} ms
        {row.count !== null && ` · ${row.count} 项`}{row.headersMs !== null && ` · 响应头 ${row.headersMs} ms`}</small></div>
      <div className="trace-bar" aria-label={`开始于 ${row.atMs} 毫秒`}><i data-outcome={row.outcome}
        style={{ left: `${row.atMs / maximum * 100}%`, width: `${row.durationMs / maximum * 100}%` }} /></div>
      {Boolean(row.attempts?.length) && <details className="trace-attempts"><summary>模型尝试与用量</summary>
        <table><thead><tr><th>模型</th><th>结果</th><th>响应头 / 总耗时</th><th>Token 输入 / 输出</th></tr></thead>
          <tbody>{row.attempts?.map((attempt, attemptIndex) => <tr key={attemptIndex}><td>{attempt.model}</td><td>{attempt.result ?? '等待结算'}</td>
            <td>{attempt.headersMs ?? '—'} / {attempt.durationMs ?? '—'} ms</td>
            <td>{attempt.inputTokens} / {attempt.outputTokens} · {{ measured: '计量', reserved: '暂扣', estimated: '估算' }[attempt.status]}</td>
          </tr>)}</tbody>
        </table>
      </details>}
    </div>)}
  </section>;
}

export function Trace({ authenticated }: { authenticated: boolean }) {
  const [demo, setDemo] = useState<PublicTrace>();
  const [list, setList] = useState<Listing[]>([]);
  const [detail, setDetail] = useState<TraceDetail>();
  const [selected, setSelected] = useState('');
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState('正在读取 Trace…');

  useEffect(() => {
    const controller = new AbortController();
    if (authenticated) {
      void request<Listing[]>(`${consoleApi}/traces?page=${page}`, { signal: controller.signal }).then(items => {
        setList(items); setSelected(items[0]?.id ?? ''); setNotice(items.length ? '' : '暂无本人的诊断记录。');
      }).catch(error => { if (!controller.signal.aborted) setNotice(messageOf(error)); });
    } else {
      // 公开快照独立于登录和在线 API。
      void request<unknown>(consolePath + 'demo/trace.json', { signal: controller.signal }).then(value => {
        if (isPublicTrace(value)) { setDemo(value); setNotice(''); }
        else setNotice('Trace 快照格式无效。');
      }).catch(() => { if (!controller.signal.aborted) setNotice('暂无已发布的 Trace 样例。'); });
    }
    return () => controller.abort();
  }, [authenticated, page]);

  useEffect(() => {
    if (!selected || !authenticated) return;
    const controller = new AbortController();
    void request<TraceDetail>(`${consoleApi}/trace?id=${selected}`, { signal: controller.signal }).then(setDetail)
      .catch(error => { if (!controller.signal.aborted) setNotice(messageOf(error)); });
    return () => controller.abort();
  }, [authenticated, selected]);

  if (!authenticated) return demo ? <div className="stack"><p>Chromium 联测样例 · 模拟模型上游 · {demo.date} · {modeLabel[demo.mode]}</p>
    <Timeline rows={demo.spans} /></div> : <p className="surface" role="status">{notice}</p>;
  return <div className="governance">
    <aside className="surface sites" aria-label="本人的诊断记录"><h2>我的诊断记录</h2>
      {list.map(item => <button key={item.id} className="site" aria-current={item.id === selected ? 'true' : undefined}
        onClick={() => { if (selected !== item.id) { setDetail(undefined); setNotice(''); setSelected(item.id); } }}>
        <strong>{new Date(item.createdAt).toLocaleString('zh-CN')}</strong>
        <small>{modeLabel[item.mode]} · {item.result ? outcomes[item.result] : '进行中或记录不全'}</small>
      </button>)}
      {(page > 1 || list.length === 25) && <div className="actions"><button className="secondary" disabled={page === 1}
        onClick={() => { setDetail(undefined); setPage(page - 1); }}>上一页</button><button className="secondary" disabled={list.length < 25}
        onClick={() => { setDetail(undefined); setPage(page + 1); }}>下一页</button></div>}
    </aside>
    <div className="stack">{notice && <p className="notice" role="status">{notice}</p>}
      {detail && <><p>模型响应头和总耗时来自可用记录。未返回的用量保留为估算或暂扣。</p><Timeline rows={detail.events} /></>}
    </div>
  </div>;
}
