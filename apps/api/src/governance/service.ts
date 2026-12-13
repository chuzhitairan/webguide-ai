import { createGovernedCatalog } from './catalog.js';
import { openGovernanceDatabase } from './database.js';
import { createGovernanceOutcomes } from './outcomes.js';
import type { GovernanceService } from './routes.js';

export async function openGovernanceService(env: NodeJS.ProcessEnv): Promise<GovernanceService | undefined> {
  const address = env.WG_GOVERNANCE_DB_URL?.trim();
  if (!address) return;
  const token = env.WG_GOVERNANCE_ADMIN_TOKEN?.trim();
  const actor = env.WG_GOVERNANCE_ADMIN_ACTOR?.trim();
  if ((actor || token) && (!token || !/^[\w-]{32,128}$/.test(token) || !actor || actor.length > 80)) {
    throw new Error('配置维护接口时，请同时填写维护者名称及 32–128 字符的访问凭据。');
  }
  const database = openGovernanceDatabase(address);
  try {
    // 显式执行迁移后才能切换生产读写，配置错误时要在服务启动前发现。
    await database.query('SELECT generation FROM experience_sites LIMIT 0');
    return { catalog: createGovernedCatalog(database), outcomes: createGovernanceOutcomes(database),
      operator: actor && token ? { actor, token } : undefined, close: () => database.end() };
  } catch (error) {
    await database.end();
    throw error;
  }
}
