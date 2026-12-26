/**
 * 导航诊断 Trace（阶段耗时追踪）的折叠开关与独立 GitHub 登录管理组件。
 *
 * 调用方：由 `src/sidepanel/App.tsx` 在表单可见阶段渲染于主界面底部。
 * 核心能力：导出 `TraceSettings`，通过 `src/guide/hosted-client.ts` 的 `loadTraceSession`、`signInTrace` 与 `signOutTrace` 管理诊断上传登录态，结合 `AbortController`（异步取消控制器）支持取消登录；仅上传阶段、耗时与结果等脱敏指标。
 */
import { useEffect, useRef, useState } from 'react';
import { loadTraceSession, signInTrace, signOutTrace } from '../guide/hosted-client.js';

export function TraceSettings() {
  const [connected, setConnected] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const login = useRef<AbortController>(null);
  useEffect(() => {
    let active = true;
    void loadTraceSession().then(session => { if (active) setConnected(Boolean(session)); }).catch(() => {});
    return () => { active = false; login.current?.abort(); };
  }, []);

  async function toggle() {
    setBusy(true);
    setMessage('');
    try {
      if (connected) await signOutTrace();
      else {
        login.current = new AbortController();
        setMessage('请在新窗口完成 GitHub 登录。');
        await signInTrace(login.current.signal);
      }
      setConnected(!connected);
      setMessage(connected ? '诊断上传已关闭。' : '下一次引导开始时记录阶段数据。');
    } catch (error) {
      setMessage(login.current?.signal.aborted ? '已取消登录。'
        : error instanceof Error ? error.message : '暂时无法连接诊断。');
    } finally { login.current = null; setBusy(false); }
  }

  return <details className="sharing-settings"><summary>导航诊断</summary>
    <p>开启后，控制台可以查看引导的阶段、耗时和结果。上传内容不含任务原文、网页正文和截图。</p>
    <div className="actions"><button type="button" className="quiet" disabled={busy} onClick={() => void toggle()}>
      {connected ? '关闭诊断上传' : '登录并开启诊断'}
    </button>{busy && login.current && <button type="button" className="quiet" onClick={() => login.current?.abort()}>取消登录</button>}</div>
    {message && <p role="status">{message}</p>}
  </details>;
}
