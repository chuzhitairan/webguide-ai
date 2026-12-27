/**
 * 托管模式的 GitHub 账号登录卡片组件，负责邀请制托管服务的登录、状态展示与退出。
 *
 * 调用方：由 `src/sidepanel/App.tsx` 在选中「WebGuide 托管」模型服务时渲染。
 * 核心能力：导出 `HostedLogin`，调用 `src/guide/hosted-client.ts` 的 `signInHosted` / `signOutHosted` 执行外部 OAuth（开放授权登录）并在退出时触发 `onLogout`；使用 `AbortController`（异步取消控制器）在手动取消或组件卸载时中止未完成登录。
 */
import { useEffect, useRef, useState } from 'react';
import { hostedOrigin } from '@webguide/shared/hosted';
import { signInHosted, signOutHosted } from '../guide/hosted-client.js';

const privacyUrl = hostedOrigin + '/privacy';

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
      setMessage(task.signal.aborted ? ''
        : error instanceof TypeError ? '网络连接失败，请稍后重试。'
          : error instanceof Error && error.name !== 'TimeoutError' ? error.message : '登录已超时，可以重新开始。');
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
    <p className="setting-note">托管仅向获邀 GitHub 账号开放。任务目标与必要的页面线索经 WebGuide 服务发给模型，详见 <a href={privacyUrl} target="_blank" rel="noopener noreferrer">隐私政策</a>。</p>
    <div className="actions">
      {signedIn ? <><span>托管已登录</span><button type="button" className="quiet" disabled={Boolean(busy)}
        onClick={() => void signOut()}>退出托管</button></> : busy === 'signin'
        ? <button type="button" className="quiet" onClick={() => login.current?.abort()}>取消登录</button>
        : <button type="button" onClick={() => void signIn()}>用 GitHub 登录</button>}
    </div>
    {message && <p role="status" className="setting-note">{message}</p>}
  </div>;
}
