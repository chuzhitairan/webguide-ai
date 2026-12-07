import { browser } from 'wxt/browser';
import { parseSharedLookup, parseSharedLookupCatalog, sharedLookupLimit, sharedLookupSite,
  sharedLookupUrl, sharedLookupVersion } from '../../../api/src/shared-lookup.js';
import type { SharedLookup, SharedLookupInput } from '../../../api/src/shared-lookup.js';
import { mentionsSubject } from './experience-map.js';
import type { ScopedLookup } from './experience-map.js';

export const sharedLookupEnabledKey = 'guide-shared-lookups-enabled';
const cacheKey = 'guide-shared-lookups-cache';
const outboxKey = 'guide-shared-lookups-outbox';
const cacheLifetimeMs = 86_400_000;
const requestTimeMs = 2_000;
const firstReadWaitMs = 650;
type Cache = { checkedAt: number; entries: SharedLookup[] };
let refreshing: Promise<SharedLookup[] | undefined> | undefined;
let updates = Promise.resolve();
let sending = Promise.resolve();

async function enabled() {
  return (await browser.storage.local.get(sharedLookupEnabledKey))[sharedLookupEnabledKey] === true;
}

function refresh(): Promise<SharedLookup[] | undefined> {
  refreshing ??= (async () => {
    const site = sharedLookupSite;
    const query = new URLSearchParams({ site, version: String(sharedLookupVersion) });
    const reply = await fetch(sharedLookupUrl + '?' + query, {
      credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(requestTimeMs),
    });
    if (!reply.ok) return;
    const entries = parseSharedLookupCatalog(await reply.json());
    if (entries) await browser.storage.local.set({ [cacheKey]: { checkedAt: Date.now(), entries } satisfies Cache });
    return entries;
  })().catch(() => undefined).finally(() => { refreshing = undefined; });
  return refreshing;
}

export function prepareSharedLookups(site: string) {
  return enabled().then(optedIn => {
    if (!optedIn) return;
    void flush();
    return site === sharedLookupSite ? refresh() : undefined;
  }).catch(() => undefined);
}

export async function sharedLookupsFor(site: string, goal: string, waitForDirectory = true,
  prefetched?: ReturnType<typeof prepareSharedLookups>): Promise<ScopedLookup[]> {
  if (site !== sharedLookupSite || !await enabled()) return [];
  const stored = (await browser.storage.local.get(cacheKey))[cacheKey] as Cache | undefined;
  const pending = prefetched ?? refresh();
  const now = Date.now();
  const cached = stored && now - stored.checkedAt < cacheLifetimeMs ? stored.entries : [];
  const relevant = (entries: SharedLookup[]) => entries.filter(entry =>
    entry.expiresAt > Date.now() && mentionsSubject(goal, entry.term)).slice(0, 3)
    .map(({ id, site, term, query, panel }) => ({ site, term, query, panel, sharedId: id }));
  const recalled = relevant(cached);
  if (recalled.length || !waitForDirectory) return recalled;
  // 冷启动稍等目录，慢网仍照常发起引导，成功的后台响应留给下一轮。
  const fresh = await Promise.race([pending, new Promise<undefined>(resolve => setTimeout(resolve, firstReadWaitMs))]);
  return fresh ? relevant(fresh) : [];
}

async function readOutbox(): Promise<SharedLookupInput[]> {
  return (await browser.storage.local.get(outboxKey))[outboxKey] as SharedLookupInput[] | undefined ?? [];
}

function updateOutbox(change: (entries: SharedLookupInput[]) => SharedLookupInput[]) {
  const write = updates.then(async () => browser.storage.local.set({ [outboxKey]: change(await readOutbox()) }));
  updates = write.catch(() => {});
  return write;
}

function flush() {
  // 一次发送失败就保留当前队列。下次开启同类任务时自动重试。
  sending = sending.then(async () => {
    for (;;) {
      await updates;
      const [entry] = await readOutbox();
      if (!entry || !await enabled()) return;
      const response = await fetch(sharedLookupUrl, {
        method: 'POST', credentials: 'omit', redirect: 'error', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry), signal: AbortSignal.timeout(requestTimeMs),
      });
      if (!response.ok && response.status !== 400) return;
      const sent = JSON.stringify(entry);
      await updateOutbox(entries => entries.filter(item => JSON.stringify(item) !== sent));
    }
  }).catch(() => {});
  return sending;
}

export async function contributeSharedLookup(lookup: ScopedLookup) {
  const entry = parseSharedLookup(lookup);
  if (!entry || !await enabled()) return;
  const contents = JSON.stringify(entry);
  await updateOutbox(entries => [...entries.filter(item => JSON.stringify(item) !== contents), entry].slice(-sharedLookupLimit));
  await flush();
}
