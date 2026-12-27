/**
 * 扩展后台对接 v2 共享经验治理服务的网络与本地缓存客户端，负责目录拉取、候选贡献及凭据化核验上报。
 *
 * 协作关系：`session-experience.ts` → 本模块 → `sharing-preferences.ts`、`browser.storage.local`、共享经验治理服务端接口
 * 核心职责：
 * 1. 安装标识与目录缓存（`getInstallId`/`readCache`/`saveCache`）：生成并持久化匿名 UUID（全局唯一标识），于 `browser.storage.local`（扩展本地持久存储）按站缓存目录 24 小时并限额淘汰。
 * 2. 目录拉取与限时首读（`refresh`/`prepareSharedLookups`/`sharedExperienceFor`）：合并同站并发请求，优先命中本地缓存，首次无缓存最多等待 650 毫秒以免阻塞引导。
 * 3. 离线发件箱贡献（`updateOutbox`/`flush`/`contributeSharedExperience`）：经结构校验去重入队并顺序 POST 提交候选池，仅 2xx 成功或 400 永久格式错出队，断网保留待续传。
 * 4. 凭据签发与结果核验（`issueDistributionCredential`/`reportGovernedOutcome`）：异步领取绑定 `installId` 与 `versionId` 的短期分发凭据，核验结束后携凭据上报 `matched` 或 `mismatch`。
 * 约束边界：所有请求前校验共享开关与站点准入，HTTP（超文本传输协议）通信禁用 Cookie（浏览器登录凭证）与重定向、限 2 秒超时并静默吞错；缓存写、发件箱更新与发送各自串行排队防并发覆盖。
 */
import { browser } from 'wxt/browser';
import { isExperienceKey } from '@webguide/shared/arrival-hint';
import {
  governedCandidatesUrl, governedCatalogUrl, governedDistributionsUrl, governedOutcomesUrl,
  isExperienceSite, parseGovernedExperienceCatalog, parseSharedExperience, sharedLookupLimit,
} from '@webguide/shared/shared-lookup';
import type { GovernedSharedExperience, SharedExperienceInput } from '@webguide/shared/shared-lookup';
import { sharedExperienceEnabled } from './sharing-preferences.js';

const cacheKey = 'guide-shared-experience-cache-v2';
const outboxKey = 'guide-shared-lookups-outbox';
const installIdKey = 'guide-install-id';
const cacheLifetimeMs = 86_400_000;
const requestTimeMs = 2_000;
const firstReadWaitMs = 650;
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type Cache = { checkedAt: number; entries: GovernedSharedExperience[] };
export type DistributionCredential = { credential: string; expiresAt: number };

const refreshing = new Map<string, Promise<GovernedSharedExperience[] | undefined>>();
let cacheWrites = Promise.resolve();
let updates = Promise.resolve();
let sending = Promise.resolve();
let installIdPromise: Promise<string> | undefined;

function getInstallId(): Promise<string> {
  if (installIdPromise) return installIdPromise;
  installIdPromise = (async () => {
    const stored = (await browser.storage.local.get(installIdKey))[installIdKey];
    if (typeof stored === 'string' && uuidV4.test(stored)) return stored;
    const created = crypto.randomUUID();
    await browser.storage.local.set({ [installIdKey]: created }).catch(() => {});
    return created;
  })().catch(() => crypto.randomUUID());
  return installIdPromise;
}

async function readCache(): Promise<Record<string, Cache>> {
  return (await browser.storage.local.get(cacheKey))[cacheKey] as Record<string, Cache> | undefined ?? {};
}

function saveCache(site: string, entries: GovernedSharedExperience[]) {
  const write = cacheWrites.then(async () => {
    const sites = await readCache();
    sites[site] = { checkedAt: Date.now(), entries };
    const recent = Object.entries(sites).sort(([, a], [, b]) => b.checkedAt - a.checkedAt).slice(0, sharedLookupLimit);
    await browser.storage.local.set({ [cacheKey]: Object.fromEntries(recent) });
  });
  cacheWrites = write.catch(() => {});
  return write;
}

function refresh(site: string): Promise<GovernedSharedExperience[] | undefined> {
  const pending = refreshing.get(site);
  if (pending) return pending;
  const request = (async () => {
    const query = new URLSearchParams({ site });
    const reply = await fetch(governedCatalogUrl + '?' + query, {
      credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(requestTimeMs),
    });
    if (!reply.ok) return;
    const entries = parseGovernedExperienceCatalog(await reply.json(), site);
    if (entries) await saveCache(site, entries);
    return entries;
  })().catch(() => undefined).finally(() => { refreshing.delete(site); });
  refreshing.set(site, request);
  return request;
}

export function prepareSharedLookups(site: string) {
  return sharedExperienceEnabled().then(canShare => {
    if (!canShare || !isExperienceSite(site)) return;
    void flush();
    return refresh(site);
  }).catch(() => undefined);
}

export async function sharedExperienceFor(site: string, prefetched?: ReturnType<typeof prepareSharedLookups>) {
  if (!isExperienceSite(site) || !await sharedExperienceEnabled()) return [];
  const stored = (await readCache())[site];
  const valid = (entries: GovernedSharedExperience[]) => entries.filter(entry => entry.expiresAt > Date.now());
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
  // 发送失败时保留队列，下次引导自动重试；仅 2xx（含 202 Accepted）或永久格式错误 400 出队。
  sending = sending.then(async () => {
    await updates;
    const installId = await getInstallId();
    for (const entry of await readOutbox()) {
      if (!await sharedExperienceEnabled()) return;
      const response = await fetch(governedCandidatesUrl, {
        method: 'POST', credentials: 'omit', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-WebGuide-Install-Id': installId },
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
  if (!entry || !await sharedExperienceEnabled()) return;
  const contents = JSON.stringify(entry);
  await updateOutbox(entries => [...entries.filter(item => JSON.stringify(item) !== contents), entry].slice(-sharedLookupLimit));
  await flush();
}

/** 异步向服务端领取短期分发凭据，绑定当前匿名安装 ID 与具体条目版本；不阻塞网页高亮。 */
export async function issueDistributionCredential(site: string, id: string, versionId: string): Promise<DistributionCredential | undefined> {
  try {
    if (!isExperienceSite(site) || !await sharedExperienceEnabled()) return;
    const installId = await getInstallId();
    const response = await fetch(governedDistributionsUrl, {
      method: 'POST', credentials: 'omit', redirect: 'error', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ site, id, versionId, installId }), signal: AbortSignal.timeout(requestTimeMs),
    });
    if (!response.ok) return;
    const body = await response.json() as { credential?: unknown; expiresAt?: unknown };
    if (isExperienceKey(body.credential) && typeof body.expiresAt === 'number' && Number.isSafeInteger(body.expiresAt)) {
      return { credential: body.credential, expiresAt: body.expiresAt };
    }
  } catch { /* 凭据签发失败不阻塞引导。 */ }
}

/** 携带先前领取的分发凭据上报版本化核验结果（matched / mismatch）。 */
export async function reportGovernedOutcome(site: string, id: string, versionId: string, credential: string,
  outcome: 'matched' | 'mismatch'): Promise<void> {
  try {
    if (!isExperienceSite(site) || !await sharedExperienceEnabled()) return;
    const installId = await getInstallId();
    await fetch(governedOutcomesUrl, {
      method: 'POST', credentials: 'omit', redirect: 'error', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ site, id, versionId, installId, credential, outcome }), signal: AbortSignal.timeout(requestTimeMs),
    });
  } catch { /* 核验上报失败不影响当前引导结果。 */ }
}
