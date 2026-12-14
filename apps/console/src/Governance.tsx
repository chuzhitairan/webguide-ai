import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { ConsoleSession, DirectoryStatus, OutcomeDay } from '@webguide/shared/console';
import type { SharedExperienceInput } from '@webguide/shared/shared-lookup';
import { ApiError, messageOf, request } from './api.js';

/**
 * 经验目录治理工作台（仅对 `maintainer` 审核者与 `admin` 发布管理员开放）。
 *
 * 交互与安全机制：
 * 1. **为何调用 `/api/v2/admin/experience/`**：生产环境中 Caddy 网关将浏览器发往该前缀的公网请求
 *    透明重写到后端的 `/api/v2/console/experience/`（仅认 Web 会话 Cookie + CSRF），
 *    从而把后端原生的 CLI Bearer 令牌入口完全封锁在内网容器里。
 * 2. **两段式变更预览 + 409 乐观锁自动刷新**：发布、停用、恢复、回滚均先调用 `POST preview`
 *    展示目录条目增删改差异，再由管理员填写审计原因提交 `POST releases`；若期间世代已被他人推进，
 *    后端返回 409，`recover()` 会自动清空当前草稿并刷新最新站点快照。
 */

const endpoint = '/api/v2/admin/experience/';
type Sites = { sites: DirectoryStatus[]; next?: string };
type Candidate = { id: string; entry?: SharedExperienceInput; source: string; status: string; receivedAt: number };
type Release = { id: string; generation: number; action: string; created_at: number };
type Site = { site: string; generation: number; entries: (SharedExperienceInput & { id: string })[]; days: OutcomeDay[];
  checkedAt: number; paused: { id: string; kind: string; reason: string }[]; conflicts: { control: string; destinations: number }[] };
type Review = { candidateId: string; status: 'approved' | 'rejected' };
type Change = { action: 'publish'; candidateId: string } | { action: 'rollback'; releaseId: string }
  | { action: 'pause' | 'restore'; experienceId: string };
type Preview = { generation: number; previousCount: number; nextCount: number; added: string[]; removed: string[]; updated: string[] };
type Job = { title: string; review: Review } | { title: string; change: Change; preview: Preview };
const actionNames: Record<string, string> = { publish: '发布', rollback: '回滚', pause: '停用', restore: '恢复', import: '导入' };
const stateNames: Record<string, string> = { pending: '待审核', approved: '已批准', rejected: '已驳回', expired: '已过期' };
const formatDate = (time: number) => new Date(time).toLocaleDateString('zh-CN');

function name(entry: SharedExperienceInput | undefined) {
  if (!entry) return '未读取到内容';
  if (!('kind' in entry)) return entry.term;
  if (entry.kind === 'entrance') return entry.control.label;
  if (entry.kind === 'heading') return entry.caption;
  if (entry.kind === 'interaction') return entry.steps.map(step => step.control.label).join(' → ');
  return entry.navigation.map(hop => hop.control.label).join(' → ');
}

function Trend({ days }: { days: OutcomeDay[] }) {
  const upper = Math.max(1, ...days.map(day => day.matched + day.mismatch));
  return <section className="surface" aria-label="最近 30 天核验">
    <div className="section-title"><h2>最近 30 天核验</h2><span className="legend">命中 <i />　失配 <i className="warning" /></span></div>
    <div className="trend" aria-hidden="true">{days.map(day => <div key={day.day} title={`${formatDate(day.day * 86400000)} 命中 ${day.matched} / 失配 ${day.mismatch}`}>
      <i className="warning" style={{ height: `${day.mismatch / upper * 100}%` }} />
      <i style={{ height: `${day.matched / upper * 100}%` }} />
    </div>)}</div>
    <details><summary>逐日数值</summary><table><thead><tr><th>日期（UTC）</th><th>命中</th><th>失配</th></tr></thead>
      <tbody>{days.map(day => <tr key={day.day}><td>{new Date(day.day * 86400000).toISOString().slice(0, 10)}</td><td>{day.matched}</td><td>{day.mismatch}</td></tr>)}</tbody>
    </table></details>
  </section>;
}

export function Governance({ session }: { session: ConsoleSession }) {
  const [sites, setSites] = useState<Sites>({ sites: [] });
  const [selected, setSelected] = useState('');
  const [detail, setDetail] = useState<Site>();
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [releases, setReleases] = useState<Release[]>([]);
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [job, setJob] = useState<Job>();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const publish = session.role === 'admin';
  const query = '?' + new URLSearchParams({ site: selected, page: String(page) });

  useEffect(() => {
    const controller = new AbortController();
    void request<Sites>(endpoint + 'sites', { signal: controller.signal }).then(result => {
      setSites(result);
      setSelected(current => current || result.sites[0]?.site || '');
    }).catch(error => { if (!controller.signal.aborted) setNotice(messageOf(error)); });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    void Promise.all([request<Site>(endpoint + 'site' + query, options), request<Candidate[]>(endpoint + 'candidates' + query, options),
      request<Release[]>(endpoint + 'releases' + query, options)]).then(([site, pending, history]) => {
      setDetail(site); setCandidates(pending); setReleases(history);
    }).catch(error => { if (!options.signal.aborted) setNotice(messageOf(error)); });
    return () => controller.abort();
  }, [selected, query, reload]);

  async function loadMore() {
    if (!sites.next || busy) return;
    setBusy(true);
    try {
      const result = await request<Sites>(endpoint + 'sites?after=' + encodeURIComponent(sites.next));
      setSites({ ...result, sites: [...sites.sites, ...result.sites] });
    } catch (error) { setNotice(messageOf(error)); }
    finally { setBusy(false); }
  }

  function chooseSite(site: string) {
    if (site === selected) return;
    setSelected(site); setDetail(undefined); setJob(undefined); setNotice(''); setPage(1);
  }

  function recover(error: unknown) {
    setNotice(messageOf(error));
    // 409 代表目录世代已变更（乐观锁冲突）：丢弃基于旧世代的预览表单并立刻重新拉取最新数据。
    if (error instanceof ApiError && error.status === 409) {
      setJob(undefined);
      setReload(value => value + 1);
    }
  }

  async function prepare(title: string, change: Change) {
    if (!detail || busy) return;
    setBusy(true); setReason(''); setNotice('');
    try {
      const preview = await request<Preview>(endpoint + 'preview', {
        data: { site: selected, expectedGeneration: detail.generation, ...change }, csrf: session.csrf,
      });
      setJob({ title, change, preview });
    } catch (error) { recover(error); }
    finally { setBusy(false); }
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (!job || busy || !reason.trim()) return;
    setBusy(true);
    const review = 'review' in job;
    try {
      const result = await request<{ synchronization?: string }>(endpoint + (review ? 'review' : 'releases'), {
        data: { site: selected, reason: reason.trim(), ...(review ? job.review : { ...job.change, expectedGeneration: job.preview.generation }) },
        csrf: session.csrf,
      });
      setNotice(result.synchronization === 'pending' ? '已保存，目录同步中。' : '已保存。');
      setJob(undefined); setReason(''); setReload(value => value + 1);
    } catch (error) { recover(error); }
    finally { setBusy(false); }
  }

  /** 为发布预览列表解析条目的可读名称：优先从线上条目找，新增发布时回退到当前待发布候选。 */
  function previewEntryLabel(id: string) {
    const published = detail?.entries.find(entry => entry.id === id);
    const candidateId = job && 'change' in job && 'candidateId' in job.change ? job.change.candidateId : undefined;
    const pending = candidateId ? candidates.find(entry => entry.entry && entry.id === candidateId)?.entry : undefined;
    return name(published ?? pending);
  }

  const hits = detail?.days.reduce((sum, day) => sum + day.matched, 0) ?? 0;
  const misses = detail?.days.reduce((sum, day) => sum + day.mismatch, 0) ?? 0;
  return <div className="governance">
    <aside className="surface sites" aria-label="站点列表">
      <h2>站点目录</h2>
      {sites.sites.length === 0 && <p>暂无站点。</p>}
      {sites.sites.map(item => <button key={item.site} className="site" aria-current={item.site === selected ? 'true' : undefined}
        disabled={busy} onClick={() => chooseSite(item.site)}><strong>{item.site}</strong><small>{item.activeCount} 条 · {item.pendingCount} 待审</small></button>)}
      {sites.next && <button className="secondary" disabled={busy} onClick={() => void loadMore()}>更多站点</button>}
    </aside>
    <div className="stack">
      {notice && <p role="status" className="notice">{notice}</p>}
      {detail && <>
        <div className="site-title"><h2>{selected}</h2><span>目录世代 {detail.generation}</span></div>
        <div className="metrics"><div><small>当前条目</small><strong>{detail.entries.length}</strong></div>
          <div><small>核验命中</small><strong>{hits}</strong></div><div><small>核验失配</small><strong>{misses}</strong></div></div>
        {(detail.conflicts.length > 0 || misses > 0 && misses >= hits && hits + misses >= 5) && <div className="notice alert" role="status">
          <strong>待复核</strong>{detail.conflicts.map(({ control, destinations }, index) => <p key={index}>{control} 有 {destinations} 个目的地。</p>)}
          {misses >= hits && hits + misses >= 5 && <p>近 30 天失配达到一半，可检查近期页面变动。</p>}
        </div>}
        <Trend days={detail.days} />
        {job && <form className="surface confirmation" onSubmit={event => void confirm(event)}>
          <h2>{job.title}</h2>
          {'preview' in job && <p>世代 {job.preview.generation} · 条目 {job.preview.previousCount} → {job.preview.nextCount} ·
            新增 {job.preview.added.length} · 停止分发 {job.preview.removed.length} · 更新 {job.preview.updated.length}</p>}
          {'preview' in job && <ul>{[...job.preview.added, ...job.preview.removed, ...job.preview.updated].map(id =>
            <li key={id}>{previewEntryLabel(id)} · {id.slice(0, 10)}</li>)}</ul>}
          <label>原因<input autoFocus maxLength={200} required value={reason} onChange={event => setReason(event.target.value)} /></label>
          <div className="actions"><button disabled={busy || !reason.trim()}>确认</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => setJob(undefined)}>取消</button></div>
        </form>}
        <section className="surface"><h2>候选经验</h2>{!candidates.length && <p>本页没有候选。</p>}
          {candidates.map(candidate => <div className="row" key={candidate.id}>
            <div><strong>{name(candidate.entry)}</strong><small>{stateNames[candidate.status] ?? candidate.status} · {formatDate(candidate.receivedAt)}</small>
              {candidate.entry && <details><summary>查看经验内容</summary><pre>{JSON.stringify(candidate.entry, null, 2)}</pre></details>}</div>
            {publish && candidate.status === 'approved' && <button disabled={busy} onClick={() => void prepare('发布候选', { action: 'publish', candidateId: candidate.id })}>预览发布</button>}
            {!publish && candidate.status === 'pending' && <div className="actions">{(['approved', 'rejected'] as const).map(status =>
              <button key={status} className="secondary" disabled={busy} onClick={() => { setReason(''); setJob({ title: stateNames[status], review: { candidateId: candidate.id, status } }); }}>{stateNames[status]}</button>)}</div>}
          </div>)}
        </section>
        <section className="surface"><h2>已发布与停用</h2>
          {!detail.entries.length && !detail.paused.length && <p>暂无已发布或停用条目。</p>}
          {detail.entries.map(entry => <div className="row" key={entry.id}><strong>{name(entry)}</strong>{publish &&
            <button disabled={busy} className="secondary" onClick={() => void prepare('停用经验', { action: 'pause', experienceId: entry.id })}>停用</button>}</div>)}
          {detail.paused.map(entry => <div className="row" key={entry.id}><div><strong>{entry.id.slice(0, 10)}</strong><small>{entry.reason}</small></div>{publish &&
            <button disabled={busy} className="secondary" onClick={() => void prepare('恢复经验', { action: 'restore', experienceId: entry.id })}>恢复</button>}</div>)}
        </section>
        <section className="surface"><h2>发布历史</h2>{!releases.length && <p>本页没有发布记录。</p>}
          {releases.map(release => <div className="row" key={release.id}><div><strong>世代 {release.generation} · {actionNames[release.action] ?? release.action}</strong>
            <small>{formatDate(release.created_at)}</small></div>{publish && release.generation !== detail.generation &&
            <button disabled={busy} className="secondary" onClick={() => void prepare(`回滚到世代 ${release.generation}`, { action: 'rollback', releaseId: release.id })}>预览回滚</button>}</div>)}
          <div className="actions"><button className="secondary" disabled={page === 1 || busy} onClick={() => setPage(page - 1)}>上一页</button>
            <span>第 {page} 页</span><button className="secondary" disabled={busy || Math.max(releases.length, candidates.length, detail.paused.length) < 25}
              onClick={() => setPage(page + 1)}>下一页</button></div>
        </section>
      </>}
    </div>
  </div>;
}
