/**
 * 运行于网页 Content Script（网页注入脚本）的终点证据核验模块，通过重读实时网页状态防止大模型误判任务已完成。
 *
 * 协作关系：entrypoints/guide-page.ts → 本模块 → @webguide/shared/guide-protocol、../guide/completion.ts、locator.ts、page-semantics.ts
 * 核心职责：
 * 1. 实时断言重验（matchesProof）：按编号重读 DOM（文档对象模型）与站点扩展状态，核对每条检查项的字段值与视口可见性要求。
 * 2. 四类完成条件校验（verifyPageProof）：分别验证指向控件（point）、面板开合（disclosure）、界面到达（arrival）与页面状态变更（page）的充分性。
 * 3. 同域内容归属判定（verifyArrival / verifyState）：核验标题与正文、编辑器、术语定义或同页头当前页标签属于同一内容区，排除导航栏同名链接干扰。
 * 4. 已学路线到达复验（verifiesArrivalControl）：复用历史路线时允许主标题位于屏外，凭视口内同内容区的可用操作控件确认已到达。
 * 约束边界：仅凭导航链接文本不可判定到达；隐藏态证据（stateOnly）仅在勾选、未变更、受控面板展开态等限定场景放行，禁止冒充可见控件。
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
