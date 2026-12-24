/**
 * 「托管模式」GitHub 登录卡片组件（嵌入在主界面设置区）。
 * 负责发起邀请制托管 OAuth 登录、展示登录态与退出登录，不触碰模型推理细节。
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
