import { createHash } from 'node:crypto';
import { isSharedNavigation } from '@webguide/shared/shared-lookup';
import type { SharedExperienceInput } from '@webguide/shared/shared-lookup';

export function experienceHash(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

export function sharedExperienceId(entry: SharedExperienceInput) {
  // 追加收尾能力会产生一个新版本，原路线仍使用同一编号。
  const identity = isSharedNavigation(entry) ? { ...entry, completion: undefined } : entry;
  return experienceHash(JSON.stringify(identity));
}
