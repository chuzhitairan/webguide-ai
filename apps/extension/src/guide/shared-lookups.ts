import { browser } from 'wxt/browser';
import { isExperienceSite, parseSharedExperience, parseSharedExperienceCatalog, sharedLookupLimit, sharedLookupUrl,
  sharedLookupVersion } from '../../../api/src/shared-lookup.js';
import type { SharedExperience, SharedExperienceInput } from '../../../api/src/shared-lookup.js';

export const sharedLookupEnabledKey = 'guide-shared-lookups-enabled';
const cacheKey = 'guide-shared-experience-cache-v2';
const outboxKey = 'guide-shared-lookups-outbox';
const cacheLifetimeMs = 86_400_000;
const requestTimeMs = 2_000;
const firstReadWaitMs = 650;
type Cache = { checkedAt: number; entries: SharedExperience[] };
const refreshing = new Map<string, Promise<SharedExperience[] | undefined>>();
let cacheWrites = Promise.resolve();
let updates = Promise.resolve();
let sending = Promise.resolve();

async function enabled() {
  return (await browser.storage.local.get(sharedLookupEnabledKey))[sharedLookupEnabledKey] !== false;
}

async function readCache(): Promise<Record<string, Cache>> {
  return (await browser.storage.local.get(cacheKey))[cacheKey] as Record<string, Cache> | undefined ?? {};
}

function saveCache(site: string, entries: SharedExperience[]) {
  const write = cacheWrites.then(async () => {
    const sites = await readCache();
    sites[site] = { checkedAt: Date.now(), entries };
    const recent = Object.entries(sites).sort(([, a], [, b]) => b.checkedAt - a.checkedAt).slice(0, sharedLookupLimit);
    await browser.storage.local.set({ [cacheKey]: Object.fromEntries(recent) });
  });
  cacheWrites = write.catch(() => {});
  return write;
}

function refresh(site: string): Promise<SharedExperience[] | undefined> {
  const pending = refreshing.get(site);
  if (pending) return pending;
  const request = (async () => {
    const query = new URLSearchParams({ site, version: String(sharedLookupVersion) });
    const reply = await fetch(sharedLookupUrl + '?' + query, {
      credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(requestTimeMs),
    });
    if (!reply.ok) return;
    const entries = parseSharedExperienceCatalog(await reply.json(), site);
    if (entries) await saveCache(site, entries);
    return entries;
  })().catch(() => undefined).finally(() => { refreshing.delete(site); });
  refreshing.set(site, request);
  return request;
}

export function prepareSharedLookups(site: string) {
  return enabled().then(canShare => {
    if (!canShare || !isExperienceSite(site)) return;
    void flush();
    return refresh(site);
  }).catch(() => undefined);
}

export async function sharedExperienceFor(site: string, prefetched?: ReturnType<typeof prepareSharedLookups>) {
  if (!isExperienceSite(site) || !await enabled()) return [];
  const stored = (await readCache())[site];
  const valid = (entries: SharedExperience[]) => entries.filter(entry => entry.expiresAt > Date.now());
  const cached = stored && Date.now() - stored.checkedAt < cacheLifetimeMs ? valid(stored.entries) : [];
  if (cached.length) return cached;
  // 首次没有站点缓存时只短等一次，慢网由后台填充缓存。
  const fresh = await Promise.race([prefetched ?? refresh(site),
    new Promise<undefined>(resolve => setTimeout(resolve, firstReadWaitMs))]);
  return fresh ? valid(fresh) : [];
}

async function readOutbox(): Promise<SharedExperienceInput[]> {
  return (await browser.storage.local.get(outboxKey))[outboxKey] as SharedExperienceInput[] | undefined ?? [];
}

function updateOutbox(change: (entries: SharedExperienceInput[]) => SharedExperienceInput[]) {
  const write = updates.then(async () => browser.storage.local.set({ [outboxKey]: change(await readOutbox()) }));
  updates = write.catch(() => {});
  return write;
}

function flush() {
  // 发送失败时保留队列，下次引导自动重试。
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

export async function contributeSharedExperience(candidate: SharedExperienceInput) {
  const entry = parseSharedExperience(candidate);
  if (!entry || !await enabled()) return;
  const contents = JSON.stringify(entry);
  await updateOutbox(entries => [...entries.filter(item => JSON.stringify(item) !== contents), entry].slice(-sharedLookupLimit));
  await flush();
}
