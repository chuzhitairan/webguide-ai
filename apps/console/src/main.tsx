import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { consoleApi, consolePath, isPublicDirectory } from '@webguide/shared/console';
import type { ConsoleSession, PublicDirectory } from '@webguide/shared/console';
import { ApiError, messageOf, request } from './api.js';
import { Governance } from './Governance.js';
import { Trace } from './Trace.js';
import { Eval } from './Eval.js';
import './styles.css';

/**
 * WebGuide AI Phase 3 控制台前端入口。
 *
 * 双模式架构：
 * - **公开演示模式（`?mode=demo` 或未登录）**：只读取随前端一起构建的静态快照
 *   `demo/{directory,trace,eval}.json`，不向在线 API 发请求，便于脱敏公开展示与离线答辩演示。
 * - **实时鉴权模式**：请求 `/api/v2/console/session` 验证 HttpOnly 会话 Cookie，按角色
 *   （`user / maintainer / admin`）解锁个人诊断 Trace、经验审核与目录发布界面。
 */

const pages = [{ path: '', title: '经验治理' }, { path: 'trace', title: 'Agent Trace' }, { path: 'eval', title: 'Harness Eval' }] as const;
const roles = { user: '用户', maintainer: '经验维护者', admin: '发布管理员' };
type Usage = { day: number; dailyTokens: number | null; summaries: { status: string; calls: number; tokens: number; micros: number }[] };

function DemoDirectory() {
  const [snapshot, setSnapshot] = useState<PublicDirectory>();
  const [status, setStatus] = useState('正在读取公开目录…');
  useEffect(() => {
    const controller = new AbortController();
    void request<unknown>(consolePath + 'demo/directory.json', { signal: controller.signal }).then(value => {
      if (!isPublicDirectory(value)) { setStatus('快照格式无效。'); return; }
      setSnapshot(value);
    }).catch(() => { if (!controller.signal.aborted) setStatus('暂无公开目录快照。'); });
    return () => controller.abort();
  }, []);
  if (!snapshot) return <p className="surface" role="status">{status}</p>;
  return <section className="surface"><div className="section-title"><h2>站点目录</h2>
    <span>{snapshot.source === 'fixture' ? '模拟数据' : '公开快照'} · {snapshot.date}</span></div>
    <div className="scroll"><table><thead><tr><th>站点</th><th>目录世代</th><th>可用经验</th><th>30 天命中</th><th>30 天失配</th></tr></thead>
      <tbody>{snapshot.sites.map(item => <tr key={item.site}><th scope="row">{item.site}</th><td>{item.generation}</td>
        <td>{item.active}</td><td>{item.matched}</td><td>{item.mismatch}</td></tr>)}</tbody>
    </table></div>
  </section>;
}

function UsagePanel() {
  const [usage, setUsage] = useState<Usage>();
  const [notice, setNotice] = useState('正在读取…');
  useEffect(() => {
    const controller = new AbortController();
    void request<Usage>(consoleApi + '/usage', { signal: controller.signal }).then(setUsage).catch(error => {
      if (!controller.signal.aborted) setNotice(messageOf(error));
    });
    return () => controller.abort();
  }, []);
  return <details className="surface"><summary>我的托管用量</summary>
    {usage ? <><p>{new Date(usage.day * 86400000).toISOString().slice(0, 10)}（UTC） · {usage.dailyTokens?.toLocaleString() ?? '未开放'} Token 日额度</p>
      {usage.summaries.length ? <ul>{usage.summaries.map(item => <li key={item.status}>
        {{ measured: '已计量', reserved: '暂扣', estimated: '估算' }[item.status] ?? item.status} · {item.calls} 次 · {item.tokens.toLocaleString()} Token</li>)}</ul> : <p>今天暂无托管调用。</p>}</> : <p role="status">{notice}</p>}
  </details>;
}

function App() {
  const page = pages.find(item => (consolePath + item.path).replace(/\/$/, '') === location.pathname.replace(/\/$/, '')) ?? pages[0];
  // 显式 `?mode=demo` 跳过 `/session` 探活，确保纯静态演示不会触发任何在线 API 请求。
  const demo = new URLSearchParams(location.search).get('mode') === 'demo';
  const [session, setSession] = useState<ConsoleSession>();
  const [notice, setNotice] = useState(new URLSearchParams(location.search).has('login') ? '该 GitHub 账号暂未开通控制台。' : '');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (demo) return;
    const controller = new AbortController();
    void request<ConsoleSession>(consoleApi + '/session', { signal: controller.signal }).then(setSession).catch(error => {
      if (!controller.signal.aborted && !(error instanceof ApiError && [401, 404].includes(error.status))) setNotice(messageOf(error));
    });
    return () => controller.abort();
  }, [demo]);

  async function login() {
    setBusy(true); setNotice('');
    try {
      const { authorize } = await request<{ authorize: string }>(consoleApi + '/login', { data: {} });
      const destination = URL.parse(authorize);
      // 防开放重定向：前端二次核验跳转目标严格指向 GitHub 官方 OAuth 授权端点。
      if (destination?.origin !== 'https://github.com' || destination.pathname !== '/login/oauth/authorize') {
        throw new ApiError(502, '暂时无法开启 GitHub 登录。');
      }
      location.assign(destination.href);
    } catch (error) { setNotice(messageOf(error)); setBusy(false); }
  }

  async function logout() {
    if (!session) return;
    setBusy(true);
    try { await request(consoleApi + '/logout', { data: {}, csrf: session.csrf }); setSession(undefined); }
    catch (error) { setNotice(messageOf(error)); }
    finally { setBusy(false); }
  }

  return <>
    <header className="topbar"><div className="frame bar-inner"><a className="brand" href="/"><span className="brand-mark" aria-hidden="true" />WebGuide AI</a>
      <div className="actions">{session ? <><a href={consolePath + page.path + '?mode=demo'}>公开演示</a>
        <span className="identity">{roles[session.role]}</span><button className="secondary" disabled={busy} onClick={() => void logout()}>退出</button></>
        : demo ? <a href={consolePath + page.path}>进入控制台</a> : <button disabled={busy} onClick={() => void login()}>用 GitHub 登录</button>}</div>
    </div></header>
    <main className="frame content">
      <nav className="tabs" aria-label="控制台视图">{pages.map(item => <a key={item.path}
        href={consolePath + item.path + (demo ? '?mode=demo' : '')} aria-current={page === item ? 'page' : undefined}>{item.title}</a>)}</nav>
      <div className="page-title"><h1>{page.title}</h1>{!session && <span>公开只读</span>}</div>
      {notice && <p className="notice" role="status">{notice}</p>}
      {page.path === '' && (session && session.role !== 'user' ? <Governance session={session} /> : <DemoDirectory />)}
      {page.path === 'trace' && <Trace authenticated={Boolean(session)} />}
      {page.path === 'eval' && <Eval internal={Boolean(session && session.role !== 'user')} />}
      {session && <UsagePanel />}
    </main>
  </>;
}

createRoot(document.getElementById('app')!).render(<App />);
