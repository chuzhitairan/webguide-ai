import { createApp } from './app.js';
import { readConfig, readGuideConfig } from './config.js';
import { loadExperienceCatalog } from './experience.js';
import type { ExperienceCatalog } from './experience.js';
import { createModelGuide } from '@webguide/model-client/guide';
import { openExperienceEvidenceStore } from './experience-evidence-store.js';
import { openSharedLookupStore } from './shared-lookup-store.js';

let app: ReturnType<typeof createApp> | undefined;
try {
  const address = readConfig(process.env);
  const guide = readGuideConfig(process.env);
  // 沿用部署里的数据库配置。网页核验结果和旧版记录仍使用同一个数据卷。
  const evidenceDatabase = process.env.WG_TRIAL_DATABASE?.trim();
  const experienceDatabase = process.env.WG_EXPERIENCE_DATABASE?.trim();
  let catalog: ExperienceCatalog | undefined;
  if (guide && process.env.WG_EXPERIENCE_ENABLED === '1') {
    try {
      catalog = loadExperienceCatalog();
      console.info('导航经验试验已开启：' + catalog.version);
    } catch {
      console.warn('经验目录无法读取，继续使用无经验引导。');
    }
  }
  app = createApp(guide && { token: guide.token, origins: guide.origins, catalog, decide: createModelGuide(guide.model) },
    diagnostic => console.info('[guide]', JSON.stringify(diagnostic)),
    evidenceDatabase ? openExperienceEvidenceStore(evidenceDatabase) : undefined,
    experienceDatabase ? openSharedLookupStore(experienceDatabase) : undefined);
  const url = await app.listen(address);
  console.log('WebGuide AI 服务：' + url);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app?.close(); });
} catch (error) {
  console.error(error);
  await app?.close();
  process.exitCode = 1;
}
