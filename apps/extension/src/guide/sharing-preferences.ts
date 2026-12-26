/**
 * 共享导航经验隐私开关的本地读写与旧版配置兼容工具。
 *
 * 调用方：`shared-lookups.ts`、`arrival-experience.ts`、`experience-evidence-client.ts`（发送前准入校验）及设置界面。
 * 核心能力：提供 `sharedExperienceEnabled`、`saveSharingPreference` 与存储监听键 `sharingPreferenceKeys` 管理 `browser.storage.local`（扩展本地持久存储）中的开关；`sharingPreference` 优先读取 `guide-shared-lookups-enabled`，仅存旧键 `webguide-trial-consent` 时沿用默认开启语义。
 */
import { browser } from 'wxt/browser';

const sharingKey = 'guide-shared-lookups-enabled';
const oldConsentKey = 'webguide-trial-consent';
export const sharingPreferenceKeys = [sharingKey, oldConsentKey];

// 已保存的共享选择优先。旧版只填过试用确认时，沿用当时默认开启的共享设置。
export function sharingPreference(values: Record<string, unknown>): boolean | undefined {
  const saved = values[sharingKey];
  if (typeof saved === 'boolean') return saved;
  if (typeof values[oldConsentKey] === 'boolean') return true;
}

export async function sharedExperienceEnabled() {
  return sharingPreference(await browser.storage.local.get(sharingPreferenceKeys)) === true;
}

export function saveSharingPreference(enabled: boolean) {
  return browser.storage.local.set({ [sharingKey]: enabled });
}
