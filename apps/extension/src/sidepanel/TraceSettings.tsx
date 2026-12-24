/**
 * 【它是干什么的】
 * 「导航诊断（Trace，链路阶段耗时记录）」的折叠开关与独立登录组件，用于控制是否把脱敏后的引导阶段数据上传到个人控制台。
 *
 * 【谁会用到它】
 * 渲染在主界面 `src/sidepanel/App.tsx` 的任务表单下方，方便需要排查耗时与失败原因的用户按需开启。
 *
 * 【核心做的事】
 * - 挂载时调用 `src/guide/hosted-client.ts` 的 `loadTraceSession` 检查独立的诊断 GitHub（代码托管平台）登录态。
 * - 点击按钮切换开启/关闭诊断上传（调用 `signInTrace` / `signOutTrace`），并用 `AbortController`（异步取消控制器）支持随时取消登录。
 * - 明确向用户说明上传内容仅含阶段、耗时和结果，不含任务原文、网页正文与截图。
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
