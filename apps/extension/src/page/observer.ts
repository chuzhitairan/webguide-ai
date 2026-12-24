/**
 * 【它是干什么的】
 * 网页实时变化总监听器：统一捕捉真实用户交互、DOM（文档对象模型，网页节点树）增删改、路由跳转和页面显隐变化，驱动后台刷新观察。
 * 【谁会用到它】
 * `entrypoints/guide-page.ts`（引导连接建立时调用 `watchPage` 启动监听，结束或页面离开时调用返回的清理函数一键关闭）。
 * 【核心做的事】
 * - 真实用户操作过滤（`userAction`）：只响应 `isTrusted`（真实用户触发）且非扩展界面的点击、变更、表单提交与独立搜索框回车，不打断普通打字。
 * - 穿透 Shadow DOM（影子 DOM，组件内部独立子树）监听（`observe`、`findShadowRoots`）：用 `MutationObserver`（节点变动监听器）监控变动并补挂表单提交事件。
 * - 路由与生命周期监听：订阅缩放、原生开关、页面显隐/离开及单页路由变化（Navigation API 或后退与页内地址变化事件），由 `AbortController`（一键取消控制器）统一注销。
 */
import { isGuideUi } from '../guide/page-messages.js';

type PageEvent = 'page-left' | 'page-route' | 'page-hidden' | 'page-visible' | 'user-action' | 'user-click';

const actionable = 'a[href], button, input, select, textarea, summary, [role="button"], [role="link"],'
  + ' [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="tab"],'
  + ' [role="row"], [role="treeitem"], [role="option"], [role="switch"], [contenteditable]:not([contenteditable="false"])';

const textInputTypes = new Set(['text', 'search', 'email', 'url', 'tel', 'password']);

function isTextEntry(element: Element) {
  if (element.localName === 'input') return textInputTypes.has((element as HTMLInputElement).type);
  return element.localName === 'textarea' || (element as HTMLElement).isContentEditable;
}

// 引导开始时订阅页面变化，调用方在引导结束或离开页面后停止监听。
export function watchPage(
  document: Document,
  checkTarget: () => void,
  notify: (event: PageEvent, path?: EventTarget[], plainClick?: boolean) => void,
  followsHighlight: (path: EventTarget[]) => boolean,
): () => void {
  const view = document.defaultView;
  if (!view) return () => {};
  const controller = new view.AbortController();
  const options = { signal: controller.signal, capture: true };
  const userAction = (event: Event) => {
    if (!event.isTrusted) return;
    const path = event.composedPath();
    if (path.some(node => node instanceof view.Element && isGuideUi(node))) return;
    if (event.type === 'submit') { notify('user-action', path); return; }
    const control = path.find((node): node is Element => node instanceof view.Element && node.matches(actionable));
    // 编辑过程保留原指引。页面若展示了新结果，下面的 DOM 观察仍会看到变化。
    if (event instanceof view.KeyboardEvent) {
      // 有表单时由 submit 确认提交。独立的搜索框也常用回车执行搜索。
      const field = control?.localName === 'input' ? control as HTMLInputElement : undefined;
      if (event.key === 'Enter' && !event.isComposing && !event.repeat && field && !field.form && isTextEntry(field)) {
        notify('user-action', path);
      }
      return;
    }
    // CSS 可能隐藏实际的单选框和复选框，用户点击的是与它关联的原生标签。
    const choiceLabel = event.type === 'click' && path.some(node => node instanceof view.HTMLLabelElement
      && node.control?.matches('input[type="checkbox"], input[type="radio"]'));
    // 有些网站把点击交给父节点处理，没有给控件加角色。只对当前高亮接受这种点击。
    if (control ? isTextEntry(control) : !choiceLabel && (event.type !== 'click' || !followsHighlight(path))) return;
    const plainClick = event instanceof view.MouseEvent && event.button === 0
      && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
    notify(event.type === 'click' ? 'user-click' : 'user-action', path, plainClick);
  };
  const registered = new WeakSet<Document | ShadowRoot>();
  const watchOptions = { subtree: true, childList: true, attributes: true, characterData: true };
  const observer = new view.MutationObserver(changes => {
    let pageChanged = false;
    for (const change of changes) {
      // 拖动悬浮球只挪动扩展的界面，别让这类位置变化触发网页复查。
      if (change.target instanceof view.Element && isGuideUi(change.target)) continue;
      pageChanged = true;
      for (const child of change.addedNodes) if (child instanceof view.Element) findShadowRoots(child);
    }
    if (pageChanged) checkTarget();
  });

  function observe(root: Document | ShadowRoot) {
    if (registered.has(root)) return;
    registered.add(root);
    observer.observe(root, watchOptions);
    // submit 不会穿过 Shadow DOM 边界，因此在每个可读根节点上监听。
    root.addEventListener('submit', userAction, options);
    findShadowRoots(root);
  }

  function findShadowRoots(root: Document | ShadowRoot | Element) {
    if (root instanceof view!.Element && root.shadowRoot && !isGuideUi(root)) observe(root.shadowRoot);
    for (const element of root.querySelectorAll('*')) if (element.shadowRoot && !isGuideUi(element)) observe(element.shadowRoot);
  }
  observe(document);

  document.addEventListener('visibilitychange', () => {
    notify(document.visibilityState === 'hidden' ? 'page-hidden' : 'page-visible');
  }, options);
  // 真实操作可以改变指引。原生 tooltip 也会触发 toggle，只用它检查页面状态。
  document.addEventListener('click', userAction, options);
  document.addEventListener('change', userAction, options);
  document.addEventListener('input', userAction, options);
  document.addEventListener('keydown', userAction, options);
  document.addEventListener('toggle', checkTarget, options);
  view.addEventListener('resize', checkTarget, options);
  view.addEventListener('pagehide', () => notify('page-left'), options);
  const changeRoute = () => notify('page-route');
  if ('navigation' in view && view.navigation instanceof view.EventTarget) {
    // 同一个文档内，锚点、前进后退和 History API 共用这一个通知。
    view.navigation.addEventListener('currententrychange', changeRoute, options);
  } else {
    view.addEventListener('popstate', changeRoute, options);
    view.addEventListener('hashchange', changeRoute, options);
  }
  return () => {
    observer.disconnect();
    controller.abort();
  };
}
