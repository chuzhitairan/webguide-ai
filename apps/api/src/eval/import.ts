/**
 * Harness Eval 评测报告入库 CLI（限制 ≤ 512 KiB）。
 *
 * 校验本地 JSON 报告符合共享协议契约后，幂等导入 MySQL 评测档案库并输出报告摘要 ID。
 */
import { readFile, stat } from 'node:fs/promises';
import { isEvalReport } from '@webguide/shared/harness-eval';
import { openGovernanceDatabase } from '../governance/database.js';
import { createEvalStore } from './store.js';

const [path] = process.argv.slice(2);
const address = process.env.WG_GOVERNANCE_DB_URL;
if (!path || !address || process.argv.length !== 3) {
  throw new Error('请设置 WG_GOVERNANCE_DB_URL，并执行 node apps/api/dist/eval/import.js <报告.json>。');
}
if ((await stat(path)).size > 512 * 1024) throw new Error('Eval 报告不得超过 512 KiB。');
const report: unknown = JSON.parse(await readFile(path, 'utf8'));
if (!isEvalReport(report)) throw new Error('Eval 报告格式无效。');
const database = openGovernanceDatabase(address);
try {
  console.log(await createEvalStore(database).import(report));
} finally {
  await database.end();
}
