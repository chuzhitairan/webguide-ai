/**
 * 【它是干什么的】
 * 网页侧的终点真值核验器（防止 AI 大模型“凭空宣称任务已完成”的最后一道防线）：
 * 当 AI 给出完成依据（`checks`）时，本模块会到真实网页里逐条重读实时状态，确认结果确实成立后才放行。
 *
 * 【上下游关系】
 * - 上游：`entrypoints/guide-page.ts`（在每轮判定终点或复现历史路线时调用 `verifyPageProof` 和 `verifiesArrivalControl`）。
 * - 下游：调用 `@webguide/shared/guide-protocol` 的单条断言匹配、`../guide/completion.ts` 的归属范围解析，
 *   以及 `locator.ts`（范围包含判定）和 `page-semantics.ts`（术语与定义归属校验）。
 *
 * 【文件内部主要干哪几件事】
 * 1. 实时状态重读与门槛检查（`matchesProof`）：
 *    逐条按编号重查真实 DOM（文档对象模型，浏览器里的网页节点树）与站点扩展状态，核对字段值与预期完全吻合且满足可见性要求。
 * 2. 四类完成条件的充分性校验（`verifyPageProof`）：
 *    - `point`（指向控件）：目标控件必须可用、属可操作类型、名称匹配，且通过同名控件范围消歧（`provesScope`）。
 *    - `disclosure`（面板展开/收起）：必须核实折叠按钮或受控面板的真实展开态（`expanded`）。
 *    - `arrival`（到达目标界面，`verifyArrival`、`arrivalScope`、`isCurrentPageTab`、`provesScopedContent`）：
 *      编辑器需核对同内容区标题 + 可编辑区；术语页需核对同组词条 + 解释；普通界面需核对标题/区域 + 同内容区的正文、非链接控件或同页头当前页标签。
 *    - `page`（页面状态变更，`verifyState`）：核对真实的勾选、选中、字号变化、状态未变（`unchanged`）、收起态下拉摘要或结果提示。
 * 3. 已确认路线的到达复验（`verifiesArrivalControl`）：
 *    复用历史路线时，允许正文标题已滚出视口（当前可见窗口），只要视口内同内容区的操作控件真实可用即可确认到达。
 *
 * 【关键防坑与边界】
 * - 对抗模型幻觉：仅看到导航菜单里的链接或按钮文字不能算“已到达该页面”，必须同时在同一内容区内查到真实正文、编辑器或当前页自指标签。
 * - 隐藏状态严格受限：`stateOnly`（收起后仅剩状态可读、不在视口的证据）只在勾选、未变动、受控面板展开态等限定场景放行，绝不冒充可见控件。
 */
import { matchesEvidenceCheck, pointRoles } from '@webguide/shared/guide-protocol';
import type { Evidence, EvidenceCheck } from '@webguide/shared/guide-protocol';
import { pointScopeIds } from '../guide/completion.js';
import type { PageProof } from '../guide/page-messages.js';
import { insidePageScope } from './locator.js';
import { describesTerm } from './page-semantics.js';
import type { ObservedTarget } from './snapshot.js';

type ProofPage = {
  resolve(id: number): ObservedTarget | undefined;
  visibleTarget(id: number): ObservedTarget | undefined;
  provesScope(target: ObservedTarget, scopeIds: number[], onScreen: boolean, statement?: string): boolean;
  isCurrentLink(target: ObservedTarget): boolean;
  readSiteState(): Evidence[];
  panelForId(id: number): Element | undefined;
};
type Match = { check: EvidenceCheck; evidence: Evidence };

const resultRoles = new Set(['status', 'dialog', 'alertdialog']);
const arrivalRegions = new Set(['main', 'article', 'region', 'dialog', 'alertdialog', 'tabpanel', 'form']);
const headerRegions = new Set(['banner', 'group']);

function arrivalScope(identity: Evidence, page: ProofPage): ObservedTarget | undefined {
  if (identity.role !== 'heading') return arrivalRegions.has(identity.role) ? page.resolve(identity.id) : undefined;
  const object = identity.object === undefined ? undefined : page.resolve(identity.object);
  for (let id = identity.region; id !== undefined;) {
    const region = page.resolve(id);
    if (!region) return;
    if (arrivalRegions.has(region.evidence.role)) {
      // 列表项里的标题不能借用它外面的主体控件作为已到达的证据。
      return object && !insidePageScope(region.element, object.element) ? undefined : region;
    }
    // 正文标题常包在页头。只穿过布局分组，到最近的实际内容区为止。
    if (!headerRegions.has(region.evidence.role)) return;
    id = region.evidence.region;
  }
}

function isCurrentPageTab(target: ObservedTarget, identity: Evidence, page: ProofPage): boolean {
  if (identity.role !== 'heading' || identity.object !== undefined || target.evidence.role !== 'link'
    || target.control.getAttribute('aria-current') !== 'page' || !page.isCurrentLink(target)) return false;
  const heading = page.resolve(identity.id);
  const navigation = target.element.closest('nav, [role="navigation"]');
  const header = heading?.element.closest('header, [role="banner"]');
  // 页面标题和自指标签必须在同一页头。外层导航也可能标着当前页。
  return !!header && navigation?.closest('header, [role="banner"]') === header;
}

function provesScopedContent(page: ProofPage, identities: Evidence[], contents: Evidence[],
  acceptsContent: (content: ObservedTarget, identity: Evidence) => boolean): boolean {
  return identities.some(identity => {
    if (identity.label === identity.role) return false;
    const region = arrivalScope(identity, page);
    if (!region) return false;
    return contents.some(content => {
      if (content.id === identity.id || (content.label === identity.label && !content.editable) || !content.available) return false;
      const target = page.resolve(content.id);
      return !!target && insidePageScope(target.element, region.element) && acceptsContent(target, identity);
    });
  });
}

// 复用已确认路线时，正文标题可以在屏外，实际状态仍由视口中的同一控件证明。
export function verifiesArrivalControl(page: ProofPage, heading: Evidence, control: Evidence): boolean {
  return heading.role === 'heading' && control.viewport && pointRoles.has(control.role)
    && provesScopedContent(page, [heading], [control], () => true);
}

function verifyArrival(page: ProofPage, proof: Extract<PageProof, { source: 'arrival' }>, matches: Match[], labels: Evidence[]): boolean {
  if (proof.editor) {
    const editors = matches.flatMap(({ check, evidence }) => check.field === 'editable' && check.equals === true
      && evidence.editable ? [evidence] : []);
    return provesScopedContent(page, labels, editors, target => target.evidence.editable === true);
  }
  // 文档定义的名称和说明必须属于同一组，普通的同名引用无法证明到达。
  const terms = labels.filter(node => node.role === 'term');
  if (terms.length) return terms.some(term => {
    const identity = page.resolve(term.id);
    return identity?.evidence.available && labels.some(node => {
      const content = node.role === 'text' && node.available ? page.resolve(node.id) : undefined;
      return content && describesTerm(identity.element, content.element);
    });
  });
  const selectedLinks = matches.flatMap(({ check, evidence }) => check.field === 'selected' && check.equals === true
    && evidence.role === 'link' && evidence.label ? [evidence] : []);
  return provesScopedContent(page, labels, [...labels, ...selectedLinks], (target, identity) => {
    const { role } = target.evidence;
    return role === 'text' || (role === 'link' ? isCurrentPageTab(target, identity, page) : pointRoles.has(role));
  });
}

function verifyState(page: ProofPage, matches: Match[], labels: Evidence[]): boolean {
  const controlShowsResult = matches.some(({ check, evidence }) => {
    if (check.field === 'fontSize') return labels.some(label => label.id === check.id);
    if (evidence.stateOnly && evidence.role === 'status') return check.field === 'unchanged' && check.equals === true;
    if (check.field === 'checked' || check.field === 'selected') return true;
    if (check.field !== 'label' || !evidence.label) return false;
    // 收起的选择控件可以显示当前值。展开时应核对实际选项。
    const choiceSummary = evidence.expanded === false && (evidence.role === 'button' || evidence.role === 'combobox');
    return choiceSummary || resultRoles.has(evidence.role) || (evidence.role === 'textbox' && evidence.available);
  });
  // 声明当前对象的正文必须仍属于所指界面。
  return controlShowsResult || provesScopedContent(page, labels, labels,
    target => target.evidence.role === 'text' && target.element.localName === 'p');
}

/**
 * 逐条重读 `proof.checks` 的实时 DOM 值并校验可见性。
 * `stateOnly` 例外规则：当用户刚操作过的选项或面板被收起后，节点不再位于视口内（`viewport: false`），
 * 仅允许在严格限定的只读状态场景下放行（`page` 的 `checked`/`unchanged`/`label`、
 * `disclosure` 的面板 `expanded`/`label`、或 `point` 关联受控面板的 `label`），绝不允许伪装成可见控件。
 */
function matchesProof(page: ProofPage, proof: PageProof, mayBeOffscreen: boolean): Match[] | undefined {
  const pointPanel = proof.source === 'point' ? page.resolve(proof.targetId)?.panel : undefined;
  const siteStates = page.readSiteState();
  const matches: Match[] = [];
  for (const check of proof.checks) {
    const evidence = page.resolve(check.id)?.evidence ?? siteStates.find(state => state.id === check.id);
    if (!evidence || !matchesEvidenceCheck(evidence, check) || (check.field === 'fontSize' && proof.source !== 'page')) return;
    if (!mayBeOffscreen && !evidence.viewport) {
      // 收起后仍能读取部分状态，但这种证据不能充当屏幕上的普通控件。
      if (!evidence.stateOnly) return;
      const field = check.field;
      const stateMatches = proof.source === 'page' && ['checked', 'unchanged', 'label'].includes(field);
      const panelMatches = proof.source === 'disclosure' && (evidence.role === 'region' || evidence.panel)
        && ['expanded', 'label'].includes(field);
      const pointPanelMatches = pointPanel && field === 'label' && page.panelForId(check.id) === pointPanel;
      if (!(stateMatches || panelMatches || pointPanelMatches)) return;
    }
    matches.push({ check, evidence });
  }
  return matches.length ? matches : undefined;
}

// 先重读每条证据，再按目标类型核对它是否足以证明结果。
export function verifyPageProof(page: ProofPage, proof: PageProof, reveal = false, statement?: string): boolean {
  const mayBeOffscreen = reveal && proof.source === 'point';
  const matches = matchesProof(page, proof, mayBeOffscreen);
  if (!matches) return false;
  if (proof.source === 'point') {
    const target = mayBeOffscreen ? page.resolve(proof.targetId) : page.visibleTarget(proof.targetId);
    return Boolean(target?.evidence.available && pointRoles.has(target.evidence.role)
      && matches.some(({ check }) => check.id === proof.targetId && check.field === 'label')
      && page.provesScope(target, pointScopeIds(proof), !mayBeOffscreen, statement));
  }
  if (proof.source === 'disclosure') {
    return matches.some(({ check, evidence }) => check.field === 'expanded' && evidence.label
      && (pointRoles.has(evidence.role) || evidence.stateOnly && evidence.role === 'region'));
  }
  const labels = matches.flatMap(({ check, evidence }) => check.field === 'label' && evidence.label ? [evidence] : []);
  return proof.source === 'arrival' ? verifyArrival(page, proof, matches, labels) : verifyState(page, matches, labels);
}
