import { createApp } from './app.js';
import { readConfig, readGuideConfig } from './config.js';
import { loadExperienceCatalog } from './experience.js';
import type { ExperienceCatalog } from '@webguide/shared/experience-catalog';
import { createModelGuide } from '@webguide/model-client/guide';
import { openGovernanceService } from './governance/service.js';

/**
 * WebGuide AI API 服务启动入口。
 *
 * 运行模式完全由环境变量驱动：
 * 1. **本机直连代理模式**：配置 `WG_GUIDE_*` 时开启 `/api/v1/guide`。
 * 2. **Phase 2/3 生产模式**：配置 MySQL（`WG_GOVERNANCE_DB_URL`）及可选 Redis、GitHub OAuth、托管模型后，
 *    自动开启 v2 经验治理目录、MySQL 到达线索、目录缓存、限流、邀请制托管网关与 Web 控制台。
 */

let app: ReturnType<typeof createApp> | undefined;
let governance: Awaited<ReturnType<typeof openGovernanceService>>;
try {
  const address = readConfig(process.env);
  const guide = readGuideConfig(process.env);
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
  app = createApp(guide && { token: guide.token, origins: guide.origins, catalog, decide: createModelGuide(guide.model) },
    diagnostic => console.info('[guide]', JSON.stringify(diagnostic)),
    undefined, governance);
  const url = await app.listen(address);
  console.log('WebGuide AI 服务：' + url);
  // 捕获容器停止或中断信号，通过 Fastify onClose 钩子优雅排空请求并关闭 MySQL 与 Redis。
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app?.close(); });
} catch (error) {
  console.error(error);
  if (app) await app.close();
  else await governance?.close();
  process.exitCode = 1;
}
