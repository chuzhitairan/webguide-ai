import { createApp } from './app.js';
import { readConfig, readGuideConfig } from './config.js';
import { loadExperienceCatalog } from './experience.js';
import type { ExperienceCatalog } from '@webguide/shared/experience-catalog';
import { createModelGuide } from '@webguide/model-client/guide';
import { openExperienceEvidenceStore } from './legacy/experience-evidence-store.js';
import { openSharedLookupStore } from './legacy/shared-lookup-store.js';
import { openGovernanceService } from './governance/service.js';

/**
 * WebGuide AI API 服务启动入口。
 *
 * 运行模式完全由环境变量驱动：
 * 1. **轻量旧版模式**：未配置 `WG_GOVERNANCE_DB_URL` 时，仅通过本地 SQLite 承载共享目录与线索。
 * 2. **Phase 2/3 生产模式**：配置了 MySQL（及可选 Redis、GitHub OAuth、托管模型）后，
 *    自动开启治理目录、目录缓存、限流、邀请制托管网关与 Web 控制台；此时不再打开旧版目录 SQLite，
 *    由治理目录接管 `/api/v1/experience/shared-lookups` 的读写兼容。
 * 3. **为什么保留 `evidenceDatabase`**：v1 到达线索（`/api/v1/experience/arrival-hint`）与旧扩展
 *    试用记录仍共用既有 SQLite 数据卷，因此在启用 MySQL 治理后该库依然保持挂载。
 */

let app: ReturnType<typeof createApp> | undefined;
let governance: Awaited<ReturnType<typeof openGovernanceService>>;
try {
  const address = readConfig(process.env);
  const guide = readGuideConfig(process.env);
  // 沿用部署里的数据库配置。网页核验结果、到达线索和旧版记录仍使用同一个 SQLite 数据卷。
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
  governance = await openGovernanceService(process.env);
  // 启用 MySQL 治理后关闭旧目录 SQLite，避免新旧目录双写分叉。
  app = createApp(guide && { token: guide.token, origins: guide.origins, catalog, decide: createModelGuide(guide.model) },
    diagnostic => console.info('[guide]', JSON.stringify(diagnostic)),
    evidenceDatabase ? openExperienceEvidenceStore(evidenceDatabase) : undefined,
    experienceDatabase && !governance ? openSharedLookupStore(experienceDatabase) : undefined, governance);
  const url = await app.listen(address);
  console.log('WebGuide AI 服务：' + url);
  // 捕获容器停止或中断信号，通过 Fastify onClose 钩子优雅排空请求并关闭 MySQL、Redis 与 SQLite。
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app?.close(); });
} catch (error) {
  console.error(error);
  if (app) await app.close();
  else await governance?.close();
  process.exitCode = 1;
}
