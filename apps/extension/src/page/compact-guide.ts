import { compactGuideTag } from '../guide/page-messages.js';
import type { CompactState } from '../guide/control-messages.js';

const labels: Record<CompactState['kind'], string> = {
  reading: '正在判断', guiding: '等你操作', waiting: '等待中', asking: '待补充', confirm: '待确认', paused: '已暂停', complete: '已完成',
};

export function createCompactGuide(document: Document, actions: { expand(): void; stop(): void }) {
  const host = document.createElement(compactGuideTag);
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; }
    :host([data-side="left"]) { left: 16px; right: auto; }
    .bar { display: flex; align-items: center; gap: 8px; padding: 5px 6px 5px 12px; max-width: calc(100vw - 32px);
      color: #f3faf7; background: #172f2c; border: 1px solid #ffffff24; border-radius: 12px;
      box-shadow: 0 4px 18px #1427253b; font: 600 13px/1.25 system-ui, sans-serif; box-sizing: border-box; }
    .dot { width: 8px; height: 8px; background: #92e5bd; border-radius: 50%; flex: none; }
    .bar[data-kind="paused"] .dot, .bar[data-kind="confirm"] .dot, .bar[data-kind="asking"] .dot { background: #fac680; }
    .bar[data-kind="reading"] .dot { box-shadow: 0 0 0 3px #92e5bd44; }
    .text { white-space: nowrap; }
    button { color: inherit; background: #ffffff13; border: 0; padding: 5px 8px; border-radius: 6px;
      font: inherit; cursor: pointer; white-space: nowrap; }
    button:hover { background: #ffffff26; }
    button:focus-visible { outline: 2px solid #92e5bd; outline-offset: 2px; }
    button[hidden] { display: none; }
  `;
  const bar = document.createElement('div');
  bar.className = 'bar';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'WebGuide AI 引导状态');
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.className = 'text';
  text.setAttribute('role', 'status');
  const expand = document.createElement('button');
  expand.type = 'button';
  expand.textContent = '展开';
  const stop = document.createElement('button');
  stop.type = 'button';
  stop.textContent = '停止';
  expand.addEventListener('click', event => { if (event.isTrusted) actions.expand(); });
  stop.addEventListener('click', event => { if (event.isTrusted) actions.stop(); });
  bar.append(dot, text, expand, stop);
  root.append(style, bar);
  let last: CompactState | undefined;

  return {
    show(state?: CompactState) {
      if (!state) { host.remove(); last = undefined; return; }
      if (host.isConnected && last?.kind === state.kind && last.text === state.text && last.active === state.active) return;
      if (!host.isConnected) document.documentElement.append(host);
      last = state;
      bar.dataset.kind = state.kind;
      if (text.textContent !== labels[state.kind]) text.textContent = labels[state.kind];
      text.title = state.text;
      expand.textContent = state.kind === 'asking' ? '补充' : state.kind === 'confirm' ? '去确认'
        : state.kind === 'complete' ? '查看结果' : '展开';
      stop.hidden = !state.active;
    },
    avoid(target?: Element) {
      const rect = target?.getBoundingClientRect();
      host.dataset.side = rect && rect.right > document.documentElement.clientWidth - 240
        && rect.bottom > document.documentElement.clientHeight - 92 ? 'left' : 'right';
    },
  };
}
