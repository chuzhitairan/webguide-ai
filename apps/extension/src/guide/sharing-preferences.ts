/**
 * 【它是干什么的】
 * 「共享导航经验」用户隐私开关的本地读写工具，统一判断当前用户是否同意拉取与贡献共享经验。
 * 【谁会用到它】
 * `shared-lookups.ts`、`arrival-experience.ts`、`experience-evidence-client.ts` 用它做发送前检查；设置界面调用它读取、保存并监听开关变化。
 * 【核心做的事】
 * - 统一存取开关：通过 `sharedExperienceEnabled` 和 `saveSharingPreference` 读写 `browser.storage.local`（扩展本地持久存储）里的开关状态。
 * - 向下兼容旧版（`sharingPreference`）：新键（`guide-shared-lookups-enabled`）优先；若只有旧版试用同意键（`webguide-trial-consent`），沿用当时默认开启的语义。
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
