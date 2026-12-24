/**
 * 【它是干什么的】
 * 网页端用户交互轨迹记录与路线复现跟踪器：捕捉带开关/展开/选中状态控件的真实点击变化，并在终点确认后提炼可复用的操作步骤。
 * 【谁会用到它】
 * `entrypoints/guide-page.ts`（在用户点击、表单操作、新一轮观察刷新、复现历史路线和任务完成核验时调用）。
 * 【核心做的事】
 * - 点击暂存与状态结算（`clicked`、`otherAction`、`settle`）：先记下点击前状态，等下一轮观察核实同一控件确实改变后再记为有效步骤。
 * - 历史路线复现校验（`start`、`shown`、`waitingOn`、`remaining`、`replayCompleted`、`replayMismatch`）：推进已学步骤，状态未变或走偏即退回常规引导。
 * - 可学习路线提纯（`learned`）：终点核验通过后，反向截取出真正促成结果的一段连续步骤交给后台保存，剔除无关手动点击。
 */
import { interactionStepLimit } from '@webguide/shared/guide-protocol';
import type { Evidence, EvidenceCheck } from '@webguide/shared/guide-protocol';
import { observedStep, sameInteraction, sameInteractionScope } from '../guide/interaction-experience.js';
import type { InteractionScope, InteractionStep } from '../guide/interaction-experience.js';

type Target = { element: Element; control: Element; evidence: Evidence; panel?: Element };
type PendingInteraction = { target: Target; before: Evidence; guided: boolean; scope: InteractionScope; address: string };

// 只在引导进行时暂存真实点击。下一次观察能复验同一个控件后，才记下这一步。
export function createInteractionTrace() {
  let pending: PendingInteraction | undefined;
  let steps: { step: InteractionStep; control: Element; panel?: Element; guided: boolean; address: string }[] = [];
  let replay: { steps: InteractionStep[]; waiting?: Target } | undefined;
  let replayMismatch = false;
  let skippedKnownStep = false;

  function reset() {
    pending = undefined;
    steps = [];
    replay = undefined;
    replayMismatch = false;
  }

  return {
    reset,
    clicked(path: EventTarget[], target: Target | undefined, before: Evidence | undefined, guided: boolean, scope: InteractionScope, address: string) {
      // 点击标签后，浏览器还会向关联输入框转发一次 click。它仍属于同一次操作。
      if (pending && (pending.target.control === target?.control || path.includes(pending.target.control))) return;
      if (!target || !before || (before.expanded === undefined && before.checked === undefined && before.selected === undefined)) {
        reset();
        return;
      }
      if (pending || replay?.waiting && replay.waiting.control !== target.control) reset();
      pending = { target, before, scope, guided, address };
    },
    otherAction(path?: EventTarget[]) {
      // checkbox 和 radio 的原生 input/change 仍属于刚才这次点击。
      if (!pending || !path?.includes(pending.target.control)) reset();
    },
    settle(read: (target: Target) => (Target & { scope: InteractionScope }) | undefined) {
      if (!pending) return;
      const { target, before, scope, guided, address } = pending;
      const { control } = target;
      pending = undefined;
      const fresh = read(target);
      // 收起面板后，隐藏控件不再有可见的区域。观察器仍会核对原节点和关联面板。
      const after = fresh?.control === control && fresh.panel === target.panel
        && (fresh.evidence.stateOnly || sameInteractionScope(scope, fresh.scope)) ? fresh : undefined;
      const [expected] = replay?.waiting?.control === control ? replay.steps : [];
      const unchanged = Boolean(guided && expected && after?.evidence[expected.field] === expected.before);
      const step = after && observedStep(before, after.evidence, scope);
      if (!step || steps.length === interactionStepLimit) {
        reset();
        // 用户确实点了高亮，重新读取同一控件仍是原状态。
        replayMismatch = unchanged;
        return;
      }
      steps.push({ step, control, panel: after.panel, guided, address });
      if (replay?.waiting?.control === control) {
        replay = expected && sameInteraction(step, expected) ? { steps: replay.steps.slice(1) } : undefined;
        replayMismatch = unchanged;
      }
    },
    learned(checks: EvidenceCheck[], resolve: (id: number) => Pick<Target, 'control' | 'panel'> | undefined) {
      // 已经生效的步骤可以跳过一次，本轮走过的短路线仍然依赖那些状态。
      if (skippedKnownStep) return;
      // 最终核验至少确认了其中一步的实际效果，点击和高亮本身不算成功证据。
      const verified = steps.map(({ step, control, panel }) => checks.some(check => {
        if (check.field !== step.field || check.equals !== step.after) return false;
        const proof = resolve(check.id);
        // 展开控件和关闭控件可以不同。证明仍要指向这一操作所改变的同一个面板。
        return proof?.control === control || Boolean(panel && (proof?.panel === panel || proof?.control === panel));
      }));
      const until = verified.lastIndexOf(true);
      if (until < 0) return;
      // 用户自己走通的一步可以入库，但无关的手动操作不能顺带变成指引。
      const from = steps.map((item, index) => index < until && !item.guided && !verified[index]).lastIndexOf(true) + 1;
      // 地址可以在每次操作后变化。把经验留给实际第一步所在的起点。
      return { address: steps[from].address, steps: steps.slice(from, until + 1).map(({ step }) => step) };
    },
    start(steps: InteractionStep[], skipped: boolean) {
      replay = { steps };
      replayMismatch = false;
      skippedKnownStep ||= skipped;
    },
    remaining() {
      // 用户没有执行这一步就改变了现场时，让普通引导重新判断。
      if (replay?.waiting) replay = undefined;
      return replay?.steps ?? [];
    },
    replayCompleted() { return replay?.steps.length === 0 && !replay.waiting; },
    replayMismatch() { return replayMismatch; },
    shown(target: Target) {
      if (replay) replay.waiting = target;
    },
    waitingOn(path: EventTarget[] = []) {
      const target = replay?.waiting;
      const step = replay?.steps[0];
      if (target && step && (path.includes(target.element) || path.includes(target.control))) return { target, step };
    },
    stopReplay() {
      replay = undefined;
      replayMismatch = false;
    },
  };
}
