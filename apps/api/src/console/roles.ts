/**
 * 控制台账号角色授权 CLI（供容器内管理员运维使用）。
 *
 * 按 GitHub 数字 ID 登记或变更 `user` / `maintainer` / `admin` 角色，并强制写入审计原因。
 */
import { consoleRoles } from '@webguide/shared/console';
import type { ConsoleRole } from '@webguide/shared/console';
import { openGovernanceDatabase } from '../governance/database.js';
import { changeConsoleRole } from './identity.js';

const [githubId, role, actor, ...reasonWords] = process.argv.slice(2);
const reason = reasonWords.join(' ').trim();
const address = process.env.WG_GOVERNANCE_DB_URL;
if (githubId === '--help') {
  console.log('roles.js <GitHub 数字 ID> <user|maintainer|admin> <操作者> <原因>');
} else if (!address || !/^[1-9]\d{0,15}$/.test(githubId ?? '') || !consoleRoles.includes(role as ConsoleRole)
  || !actor?.trim() || actor.length > 80 || !reason || reason.length > 200) {
  console.error('请配置 WG_GOVERNANCE_DB_URL，并提供账号 ID、角色、操作者与原因。');
  process.exitCode = 1;
} else {
  const database = openGovernanceDatabase(address, 1);
  try { await changeConsoleRole(database, githubId, role as ConsoleRole, actor.trim(), reason); }
  finally { await database.end(); }
}
