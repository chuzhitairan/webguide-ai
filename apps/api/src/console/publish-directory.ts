/**
 * 控制台公开目录快照（`demo/directory.json`）导出 CLI。
 *
 * 从 MySQL 读取指定站点的脱敏聚合指标（世代、活跃数与 30 天命中/失配），经共享契约校验后防覆盖写出。
 */
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isPublicDirectory } from '@webguide/shared/console';
import { isExperienceSite } from '@webguide/shared/shared-lookup';
import { openGovernanceDatabase } from '../governance/database.js';
import { createConsoleReads } from './read-model.js';

const [output, ...sites] = process.argv.slice(2);
const address = process.env.WG_GOVERNANCE_DB_URL;
if (output === '--help') {
  console.log('publish-directory.js <输出 JSON> <公开站点> [其他公开站点]');
} else if (!address || !output?.endsWith('.json') || sites.length === 0 || sites.length > 50
  || !sites.every(isExperienceSite) || new Set(sites).size !== sites.length) {
  console.error('请配置数据库，指定 JSON 文件与要公开的站点。');
  process.exitCode = 1;
} else {
  const database = openGovernanceDatabase(address, 1);
  try {
    const snapshot = await createConsoleReads(database).publishSnapshot(sites, new Date().toISOString().slice(0, 10));
    if (!isPublicDirectory(snapshot)) throw new Error('公开字段校验未通过。');
    await writeFile(resolve(output), JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx' });
  } finally { await database.end(); }
}
