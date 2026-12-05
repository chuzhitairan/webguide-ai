import { isGuideUi } from '../guide/page-messages.js';

type PageEvent = 'page-left' | 'page-hidden' | 'page-visible' | 'user-action' | 'user-click';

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
  notify: (event: PageEvent, path?: EventTarget[]) => void,
  followsHighlight: (path: EventTarget[]) => boolean,
): () => void {
  const view = document.defaultView;
  if (!view) return () => {};
  const controller = new view.AbortController();
  const options = { signal: controller.signal, capture: true };
  const leavePage = () => notify('page-left');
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
    // 有些网站把点击交给父节点处理，没有给控件加角色。只对当前高亮接受这种点击。
    if (control ? isTextEntry(control) : event.type !== 'click' || !followsHighlight(path)) return;
    notify(event.type === 'click' ? 'user-click' : 'user-action', path);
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
  view.addEventListener('pagehide', leavePage, options);
  view.addEventListener('popstate', leavePage, options);
  view.addEventListener('hashchange', leavePage, options);
  if ('navigation' in view) {
    // Chromium 的 Navigation API 同时覆盖站内 pushState 与 replaceState。
    (view.navigation as EventTarget).addEventListener('currententrychange', leavePage, options);
  }
  return () => {
    observer.disconnect();
    controller.abort();
  };
}
