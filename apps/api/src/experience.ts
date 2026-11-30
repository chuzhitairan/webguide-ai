import { readFileSync } from 'node:fs';
import type { ExperienceCatalog, ExperienceEntry } from './experience-catalog.js';

export { experienceForSite } from './experience-catalog.js';
export type { ExperienceCatalog, ExperienceEntry } from './experience-catalog.js';

function isEntry(value: unknown): value is ExperienceEntry {
  if (!value || typeof value !== 'object') return false;
  const { id, revision, hostname, additionalHostnames, status, goal, when, advice, check, source, destination } = value as Partial<ExperienceEntry>;
  return [id, hostname, goal, when, advice, check, source].every(text => typeof text === 'string' && text.trim().length > 0)
    && (additionalHostnames === undefined || (Array.isArray(additionalHostnames)
      && additionalHostnames.every(host => typeof host === 'string' && URL.parse('https://' + host)?.hostname === host)))
    && typeof revision === 'number' && Number.isInteger(revision) && revision > 0
    && (status === 'candidate' || status === 'available' || status === 'disabled')
    && (destination === undefined || (!!destination && typeof destination.title === 'string'
      && !!destination.title.trim() && typeof destination.url === 'string'
      && (destination.confirmation === undefined || (typeof destination.confirmation === 'string' && !!destination.confirmation.trim()))));
}

export function loadExperienceCatalog(file = new URL('../experience-catalog.json', import.meta.url)): ExperienceCatalog {
  const data = JSON.parse(readFileSync(file, 'utf8')) as (Partial<ExperienceCatalog> & { formatVersion?: number }) | null;
  if (data?.formatVersion !== 1 || typeof data.version !== 'string' || !data.version.trim()
    || !Array.isArray(data.entries) || !data.entries.every(isEntry)) {
    throw new Error('经验目录格式不正确。');
  }
  return { version: data.version, entries: data.entries };
}
