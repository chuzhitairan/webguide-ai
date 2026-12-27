/**
 * 容器内运维 CLI：通过本机回环地址与静态 Bearer 令牌调用经验治理管理接口。
 *
 * 支持查看候选与发布历史，以及执行审核（`review`）、发布、回滚、停用与恢复操作。
 */
import { readConfig } from '../config.js';

const [command, site, reference, value, ...tail] = process.argv.slice(2);
const token = process.env.WG_GOVERNANCE_ADMIN_TOKEN?.trim();
const help = `经验治理命令
  candidates <站点>
  releases <站点>
  review <站点> <候选编号> <approved|rejected> <原因>
  publish <站点> <候选编号> <当前世代> <原因>
  rollback <站点> <发布编号> <当前世代> <原因>
  pause <站点> <经验编号> <当前世代> <原因>
  restore <站点> <经验编号> <当前世代> <原因>`;

if (!command || command === '--help') console.log(help);
else if (!token || !site) {
  console.error('请在服务运行环境中配置维护凭据，并指定站点。\n' + help);
  process.exitCode = 1;
} else {
  const url = new URL('http://127.0.0.1:' + readConfig(process.env).port + '/api/v2/admin/experience/');
  let body: object | undefined;
  switch (command) {
    case 'candidates': case 'releases':
      url.pathname += command;
      url.searchParams.set('site', site);
      break;
    case 'review':
      url.pathname += 'review';
      body = { site, candidateId: reference, status: value, reason: tail.join(' ') };
      break;
    case 'publish': case 'rollback': case 'pause': case 'restore': {
      url.pathname += 'releases';
      const target = command === 'publish' ? 'candidateId' : command === 'rollback' ? 'releaseId' : 'experienceId';
      body = { site, action: command, [target]: reference, expectedGeneration: value === undefined ? null : Number(value),
        reason: tail.join(' ') };
      break;
    }
    default: throw new Error('未知的维护命令。\n' + help);
  }
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + token, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(10_000),
  });
  const result = await response.json();
  if (!response.ok) {
    console.error(result.error);
    process.exitCode = 1;
  } else console.log(JSON.stringify(result, null, 2));
}
