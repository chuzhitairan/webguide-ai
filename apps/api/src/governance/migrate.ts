/**
 * MySQL 8 表结构初始化与幂等迁移 CLI。
 *
 * 读取 `WG_GOVERNANCE_DB_URL` 后依次执行所有子系统的 `CREATE TABLE IF NOT EXISTS` DDL，
 * 供容器部署流水线与本地测试环境安全重复调用。
 */
import { migrateGovernanceDatabase, openGovernanceDatabase } from './database.js';

const [command, ...rest] = process.argv.slice(2);
const address = process.env.WG_GOVERNANCE_DB_URL?.trim();
if (!address || rest.length || command !== 'schema') {
  console.error('配置 WG_GOVERNANCE_DB_URL，然后执行 schema。');
  process.exitCode = 1;
} else {
  const database = openGovernanceDatabase(address);
  try {
    await migrateGovernanceDatabase(database);
    console.log('经验治理表已准备。');
  } finally {
    await database.end();
  }
}
