import type { SharedExperience } from '../../../api/src/shared-lookup.js';
import { mentionsSubject } from './experience-map.js';
import {
  headingSizeDirection, readExperienceComparison, recallHeadingSizes, recallScopedEntrances, recallScopedLookups,
  saveHeadingSize, saveScopedEntrance, saveScopedLookup,
} from './learned-experience.js';
import { contributeSharedExperience, prepareSharedLookups, sharedExperienceFor } from './shared-lookups.js';
import type { SessionOptions, SharedExperienceOutcome } from './session.js';

// 会话按站点共用一次目录读取。换页后仍按当前站点取经验，网页负责检查这条经验是否适用。
export async function loadSessionExperience(startingSite: string, goal: string,
  recordShared: (id: string, outcome: SharedExperienceOutcome) => void,
): Promise<Pick<SessionOptions, 'entranceExperience' | 'headingExperience'>> {
  const prefetched = prepareSharedLookups(startingSite);
  const catalogs = new Map<string, Promise<SharedExperience[]>>();
  function sharedCatalog(site: string) {
    let catalog = catalogs.get(site);
    if (!catalog) {
      catalog = sharedExperienceFor(site, site === startingSite ? prefetched : undefined).catch(() => []);
      catalogs.set(site, catalog);
    }
    return catalog;
  }

  const direction = headingSizeDirection(goal);
  const mode = direction ? await readExperienceComparison().catch(() => 'adaptive' as const) : 'adaptive';
  return {
    entranceExperience: {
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
        const shared = matching.map(({ term, query, panel, id }) => ({ site, term, query, panel, sharedId: id }));
        for (const entry of shared) recordShared(entry.sharedId, 'received');
        return [...local, ...shared];
      },
      async saveLookup(entry) {
        await saveScopedLookup(entry);
        const { site, term, query, panel } = entry;
        await contributeSharedExperience({ site, term, query, panel });
      },
      recordShared,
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
