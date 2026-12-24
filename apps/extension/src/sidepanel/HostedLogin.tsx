/**
 * 【它是干什么的】
 * 「WebGuide 托管模式」的 GitHub（代码托管平台）账号登录卡片组件，用来完成邀请制托管服务的登录、状态展示与退出。
 *
 * 【谁会用到它】
 * 当用户在主界面 `src/sidepanel/App.tsx` 中将模型服务切换为「WebGuide 托管」时自动渲染。
 *
 * 【核心做的事】
 * - 调用 `src/guide/hosted-client.ts` 的 `signInHosted` 发起外部 OAuth（开放授权登录）流程，并用 `AbortController`（浏览器异步取消控制器）支持中途点击「取消登录」或组件卸载时自动中止。
 * - 展示当前登录状态与错误/超时提示，点击「退出托管」后调用 `signOutHosted` 并通知主界面暂停正在进行的引导任务。
 */
import { useEffect, useRef, useState } from 'react';
import { signInHosted, signOutHosted } from '../guide/hosted-client.js';

export function HostedLogin({ signedIn, onLogout }: { signedIn: boolean; onLogout(): void }) {
  const [busy, setBusy] = useState<'signin' | 'signout'>();
  const [message, setMessage] = useState('');
  const login = useRef<AbortController>(null);
  useEffect(() => () => login.current?.abort(), []);

  async function signIn() {
    if (login.current) return;
    const task = new AbortController();
    login.current = task;
    setBusy('signin');
    setMessage('请在新窗口选择 GitHub 账号。');
    try {
      await signInHosted(task.signal);
      setMessage('');
    } catch (error) {
      setMessage(task.signal.aborted ? '' : error instanceof Error && error.name !== 'TimeoutError'
        ? error.message : '登录已超时，可以重新开始。');
    } finally {
      login.current = null;
      setBusy(undefined);
    }
  }

  async function signOut() {
    setBusy('signout');
    setMessage('');
    try { await signOutHosted(); onLogout(); }
    catch { setMessage('退出失败，请稍后重试。'); }
    finally { setBusy(undefined); }
  }

  return <div className="settings">
    <p className="setting-note">托管仅向获邀 GitHub 账号开放。任务目标与必要的页面线索经 WebGuide 服务发给模型。</p>
    <div className="actions">
      {signedIn ? <><span>托管已登录</span><button type="button" className="quiet" disabled={Boolean(busy)}
        onClick={() => void signOut()}>退出托管</button></> : busy === 'signin'
        ? <button type="button" className="quiet" onClick={() => login.current?.abort()}>取消登录</button>
        : <button type="button" onClick={() => void signIn()}>用 GitHub 登录</button>}
    </div>
    {message && <p role="status" className="setting-note">{message}</p>}
  </div>;
}
