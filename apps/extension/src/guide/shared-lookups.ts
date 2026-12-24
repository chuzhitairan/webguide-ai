/**
 * 【它是干什么的】
 * 扩展端对接「v2 共享经验治理服务」的网络与本地缓存客户端。它负责拉取云端已审核的站点导航经验、把本机新学到
 * 的经验排队贡献给审核池，并在真正采用共享经验时走「领凭据 → 报核验」闭环，保证共享目录持续迭代且不被刷脏。
 *
 * 【上下游关系】
 * - 上游：`session-experience.ts` 在会话预拉、召回、保存和收尾上报阶段统一调用本模块导出的 5 个函数。
 * - 下游：用 `sharing-preferences.ts` 检查用户是否开启共享；用 `browser.storage.local`（扩展长期本地存储）持久化缓存与发件箱；
 *   经 HTTP（网络通信协议）对接后端 `/api/v2/experience/{catalog,candidates,distributions,outcomes}` 四个治理接口。
 *
 * 【文件内部主要干哪几件事】
 * 1. 匿名安装号与目录缓存（`getInstallId` / `readCache` / `saveCache`）：生成并保存本机随机 UUID（全局唯一编号），
 *    按站点缓存云端经验 24 小时并按最近检查时间保留上限条数。
 * 2. 目录拉取与限时首读（`refresh` / `prepareSharedLookups` / `sharedExperienceFor`）：同站并发拉取自动合并为一次请求；
 *    优先命中未过期缓存，首次无缓存时最多等待 650 毫秒，超时先返回空数组让后台慢慢落盘，不拖慢当前引导。
 * 3. 离线发件箱与候选提交（`updateOutbox` / `flush` / `contributeSharedExperience`）：经格式校验的新经验先去重入队，
 *    再顺序 POST 提交到候选池；仅收到 2xx 成功或 400 永久格式错才出队，断网时保留到下次引导自动补发。
 * 4. 分发凭据与结果核验（`issueDistributionCredential` / `reportGovernedOutcome`）：采用共享经验时异步领取绑定
 *    `installId` 与版本编号 `versionId` 的短期凭据，结束后携凭据上报 `matched` 或 `mismatch`。
 *
 * 【关键防坑与边界】
 * - 隐私开关与无阻断网络：所有操作均先检查 `sharedExperienceEnabled()` 和站点白名单；请求一律不带 Cookie（浏览器登录凭证）、
 *   禁自动跳转、限 2 秒超时并静默吞错，绝不影响主流程。
 * - 防并发覆盖与防刷统计：缓存写（`cacheWrites`）、发件箱写（`updates`）与发送（`sending`）各自走串行队列防止多窗口互相覆盖；
 *   结果上报必须出示服务端先前签发的有时效分发凭据，避免匿名伪造核验数据。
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
    for (const entry of await readOutbox()) {
      if (!await sharedExperienceEnabled()) return;
      const response = await fetch(governedCandidatesUrl, {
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
