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
