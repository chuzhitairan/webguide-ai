import { createApp } from './app.js';
import { readConfig, readGuideConfig } from './config.js';
import { loadExperienceCatalog } from './experience.js';
import type { ExperienceCatalog } from './experience.js';
import { createModelGuide } from './guide.js';
import { openTrialStore } from './trial-store.js';
import { openSharedLookupStore } from './shared-lookup-store.js';

let app: ReturnType<typeof createApp> | undefined;
try {
  const address = readConfig(process.env);
  const guide = readGuideConfig(process.env);
  // 试用容器用这两个配置连接数据卷。本机开发也可以只启用模型接口。
  const trialDatabase = process.env.WG_TRIAL_DATABASE?.trim();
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
    trialDatabase ? openTrialStore(trialDatabase) : undefined,
    experienceDatabase ? openSharedLookupStore(experienceDatabase) : undefined);
  const url = await app.listen(address);
  console.log('WebGuide AI 服务：' + url);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app?.close(); });
} catch (error) {
  console.error(error);
  await app?.close();
  process.exitCode = 1;
}
