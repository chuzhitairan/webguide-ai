/**
 * 「使用指南」弹出说明对话框组件。
 * 向首次使用或需要查阅的用户展示扩展的基本用法、快捷操作与隐私边界说明。
 */
import { useRef } from 'react';

export function QuickGuide() {
  const dialog = useRef<HTMLDialogElement>(null);

  return <>
    <button className="quiet" type="button" aria-haspopup="dialog"
      onClick={() => dialog.current?.showModal()}>使用指南</button>
    <dialog ref={dialog} className="quick-guide" aria-labelledby="quick-guide-title">
      <h2 id="quick-guide-title">使用指南</h2>
      <ol>
        <li><strong>填入模型密钥</strong>
          <p>选择「模型服务」，填入在该服务控制台创建的 API 密钥。默认选中 DeepSeek 官方。获邀账号也可以选择「WebGuide 托管」并用 GitHub 登录。</p>
        </li>
        <li><strong>说出你想做什么</strong>
          <p>在要操作的网页打开扩展，输入目标，例如「找到仓库的 Releases」，再点「开始引导」。</p>
        </li>
        <li><strong>跟着蓝框操作</strong>
          <p>按提示点击或输入。收起后点悬浮球可暂停、继续或看详情。切到别的标签页时，可点「回到原页继续」。</p>
        </li>
      </ol>
      <p>扩展默认在本机记住已核对的入口、查找词和操作步骤。打开「经验共享」后，也可以使用其他用户贡献的经验。</p>
      <div className="actions">
        <button className="primary" type="button" onClick={() => dialog.current?.close()}>返回引导</button>
      </div>
    </dialog>
  </>;
}
