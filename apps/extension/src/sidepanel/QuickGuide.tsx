/**
 * 【它是干什么的】
 * 主界面顶部的「使用指南」按钮与说明弹窗组件，向新用户直观介绍扩展的上手步骤与数据使用说明。
 *
 * 【谁会用到它】
 * 嵌入在主界面 `src/sidepanel/App.tsx` 的顶部操作栏中，原生侧栏和网页浮窗都会显示。
 *
 * 【核心做的事】
 * - 点击按钮时调用 HTML（网页结构语言）原生 `<dialog>`（模态弹窗元素）的 `showModal()` 打开引导说明。
 * - 分步说明填写 API（应用程序接口）密钥/托管登录、输入操作目标、跟随高亮蓝框以及本机/共享导航经验的基本用法。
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
