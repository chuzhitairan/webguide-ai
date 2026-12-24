/**
 * 单次引导会话的「本机经验 + 云端共享经验」统一调度桥梁。
 * 会话启动时预拉站点 v2 治理目录、合并本地与云端召回结果，并在采用共享经验时异步领取分发凭据与上报核验。
 */
import { isSharedInteraction, isSharedNavigation } from '@webguide/shared/shared-lookup';
import type { GovernedSharedExperience } from '@webguide/shared/shared-lookup';
import { arrivalEvidence, recallArrivalHint } from './arrival-experience.js';
import { shareEvidence } from './experience-evidence-client.js';
import { sharedNavigationHop } from './interaction-experience.js';
import { mentionsSubject } from './experience-map.js';
import {
  headingSizeDirection, readExperienceComparison, recallHeadingSizes, recallScopedEntrances, recallScopedLookups,
  saveHeadingSize, saveScopedEntrance, saveScopedLookup, recallInteractions, saveInteraction,
} from './learned-experience.js';
import {
  contributeSharedExperience, issueDistributionCredential, prepareSharedLookups, reportGovernedOutcome, sharedExperienceFor,
} from './shared-lookups.js';
import type { DistributionCredential } from './shared-lookups.js';
import type { SessionOptions } from './session.js';
import type { RecordTrace } from './trace-recorder.js';

type ExperienceOptions = Pick<SessionOptions, 'entranceExperience' | 'headingExperience' | 'interactionExperience'
  | 'arrivalExperience' | 'verifiedArrival' | 'markExperienceUsed' | 'reportExperienceOutcome'>;

// 会话按站点共用一次目录读取。换页后仍按当前站点取经验，网页负责检查这条经验是否适用。
export async function loadSessionExperience(startingSite: string, goal: string, runId: string,
  isCurrent: () => boolean, trace?: RecordTrace): Promise<ExperienceOptions> {
  const prefetched = prepareSharedLookups(startingSite);
  const catalogs = new Map<string, Promise<GovernedSharedExperience[]>>();
  const metaByExperience = new Map<string, { site: string; versionId: string }>();
  const credentials = new Map<string, Promise<DistributionCredential | undefined>>();
  const reported = new Set<string>();
  let usedHintId: string | undefined;

  function sharedCatalog(site: string) {
    let catalog = catalogs.get(site);
    if (!catalog) {
      const start = performance.now();
      catalog = sharedExperienceFor(site, site === startingSite ? prefetched : undefined).then(entries => {
        trace?.('cache', 'miss', { durationMs: performance.now() - start, count: entries.length });
        // 引导换站后也可以查目录。核验结果跟随经验原来的站点与版本编号。
        for (const { id, versionId } of entries) metaByExperience.set(id, { site, versionId });
        return entries;
      }).catch(() => []);
      catalogs.set(site, catalog);
    } else trace?.('cache', 'hit');
    return catalog;
  }

  // 采用共享经验时异步领取分发凭据；同一会话内对同一条目只领取一次。
  function ensureCredential(id: string) {
    let pending = credentials.get(id);
    if (!pending) {
      const meta = metaByExperience.get(id);
      if (!meta) return;
      pending = issueDistributionCredential(meta.site, id, meta.versionId);
      credentials.set(id, pending);
    }
    return pending;
  }

  const direction = headingSizeDirection(goal);
  const mode = direction ? await readExperienceComparison().catch(() => 'adaptive' as const) : 'adaptive';
  return {
    arrivalExperience: {
      recall: address => recallArrivalHint(address, goal).catch(() => undefined),
      markUsed(id) { usedHintId = id; },
    },
    verifiedArrival(click) {
      void arrivalEvidence(startingSite, goal, click).then(proof => {
        if (proof && isCurrent()) return shareEvidence({ kind: 'arrival', site: startingSite, runId, proof, hintId: usedHintId });
      }).catch(() => {});
    },
    markExperienceUsed(id) {
      if (isCurrent()) void ensureCredential(id);
    },
    reportExperienceOutcome(id, outcome) {
      const meta = metaByExperience.get(id);
      if (!meta || !isCurrent() || reported.has(id)) return;
      reported.add(id);
      void (async () => {
        const issued = await ensureCredential(id);
        if (issued && issued.expiresAt > Date.now()) {
          await reportGovernedOutcome(meta.site, id, meta.versionId, issued.credential, outcome);
        }
      })().catch(() => {});
    },
    interactionExperience: {
      recall: recallInteractions,
      async recallShared(site) {
        return (await sharedCatalog(site)).flatMap(entry => isSharedInteraction(entry) ? [entry] : []);
      },
      async recallSharedNavigation(site) {
        return (await sharedCatalog(site)).flatMap(entry => isSharedNavigation(entry) ? [entry] : []);
      },
      async save(entry) {
        const { completion, ...local } = entry;
        await saveInteraction(local);
        const { site, key, steps, navigation: hops } = local;
        if (steps.some(step => step.object || step.panel)) return;
        if (!hops?.length) {
          await contributeSharedExperience({ kind: 'interaction', site, steps });
          return;
        }
        // 链接范围仍需核对。目录用摘要保存区域与对象，浏览器据当前页面重算。
        const navigation = await Promise.all(hops.map(sharedNavigationHop));
        if (navigation.every(hop => hop !== undefined)) {
          await contributeSharedExperience({ kind: 'navigation', site, key, steps, navigation, ...(completion ? { completion } : {}) });
        }
      },
    },
    entranceExperience: {
      recallLocal: recallScopedEntrances,
      async recall(site) {
        const [local, shared] = await Promise.all([recallScopedEntrances(site), sharedCatalog(site)]);
        return [...local, ...shared.filter(entry => 'kind' in entry && entry.kind === 'entrance')];
      },
      async save(entry) {
        await saveScopedEntrance(entry);
        // 同页快捷定位摘要留在本机。共享端保存页面能重新核对的入口线索。
        const { site, subjectRole, panel, control, intents } = entry;
        await contributeSharedExperience({ kind: 'entrance', site, subjectRole, panel, control, ...(intents ? { intents } : {}) });
      },
      async recallLookups(site, taskGoal) {
        const [local, entries] = await Promise.all([recallScopedLookups(site, taskGoal).catch(() => []), sharedCatalog(site)]);
        const matching = entries.filter(entry => 'query' in entry)
          .filter(entry => mentionsSubject(taskGoal, entry.term)).slice(0, 3);
        return [...local, ...matching.map(({ term, query, panel, id }) => ({ site, term, query, panel, sharedId: id }))];
      },
      async saveLookup(entry) {
        await saveScopedLookup(entry);
        const { site, term, query, panel } = entry;
        await contributeSharedExperience({ site, term, query, panel });
      },
    },
    headingExperience: direction ? {
      direction,
      mode,
      async recall(site, requestedDirection) {
        const [local, shared] = await Promise.all([recallHeadingSizes(site, requestedDirection), sharedCatalog(site)]);
        const matching = shared.filter(entry => 'kind' in entry && entry.kind === 'heading')
          .filter(entry => entry.direction === requestedDirection);
        return [...local, ...matching];
      },
      async save(entry, source) {
        await saveHeadingSize(entry, source);
        await contributeSharedExperience({ kind: 'heading', ...entry });
      },
    } : undefined,
  };
}
