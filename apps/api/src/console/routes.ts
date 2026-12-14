import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { consoleApi, consolePath } from '@webguide/shared/console';
import type { ConsoleRole } from '@webguide/shared/console';
import { hostedOrigin, isHostedRequestId } from '@webguide/shared/hosted';
import { cookieFlags, sameSecret } from '../hosted/github-oauth.js';
import { webOAuthCookie, webSessionCookie } from './identity.js';
import type { ConsoleService } from './service.js';

export async function consoleAccess(request: FastifyRequest, reply: FastifyReply, service: ConsoleService,
  roles: readonly ConsoleRole[] = ['user', 'maintainer', 'admin']) {
  reply.header('cache-control', 'no-store');
  const session = await service.identity.authenticate(request.headers.cookie);
  if (!session) { void reply.code(401).send({ error: '请先用 GitHub 登录。' }); return; }
  const csrf = request.headers['x-webguide-csrf'];
  if (!roles.includes(session.role) || request.method !== 'GET' && request.method !== 'HEAD'
    && (request.headers.origin !== hostedOrigin || typeof csrf !== 'string' || !sameSecret(session.csrf, csrf))) {
    void reply.code(403).send({ error: '此账号或请求无操作权限。' });
    return;
  }
  return session;
}

export function registerConsoleRoutes(app: FastifyInstance, service: ConsoleService) {
  void app.register(async console => {
    console.addHook('onRequest', async (_request, reply) => { reply.header('cache-control', 'no-store'); });
    console.setErrorHandler((error, _request, reply) => {
      const status = (error as { statusCode?: number }).statusCode ?? 503;
      void reply.code(status < 500 ? status : 503).send({ error: status === 429 ? '登录过于频繁，请稍后重试。' : '控制台服务暂时不可用。' });
    });
    console.post('/login', { bodyLimit: 512 }, async (request, reply) => {
      if (request.headers.origin !== hostedOrigin) return reply.code(403).send({ error: '登录来源无效。' });
      await service.admitLogin(request.ip);
      const login = await service.identity.begin();
      return reply.header('set-cookie', `${webOAuthCookie}=${login.state}; Max-Age=300${cookieFlags}`)
        .header('referrer-policy', 'no-referrer').send({ authorize: login.redirect });
    });
    console.get('/session', async (request, reply) => {
      const current = await consoleAccess(request, reply, service);
      if (current) return { role: current.role, csrf: current.csrf };
    });
    console.get('/usage', async (request, reply) => {
      const current = await consoleAccess(request, reply, service);
      if (current) return { ...await service.reads.usage(current.githubId), dailyTokens: service.dailyTokens ?? null };
    });
    console.get('/traces', async (request, reply) => {
      const current = await consoleAccess(request, reply, service);
      if (!current) return;
      const page = (request.query as { page?: unknown }).page ?? '1';
      if (typeof page !== 'string' || !/^[1-9]\d{0,3}$/.test(page)) return reply.code(400).send({ error: '页码格式不正确。' });
      return service.trace.store.list(current.githubId, (Number(page) - 1) * 25);
    });
    console.get('/trace', async (request, reply) => {
      const current = await consoleAccess(request, reply, service);
      if (!current) return;
      const { id } = request.query as { id?: unknown };
      if (!isHostedRequestId(id)) return reply.code(400).send({ error: '任务编号格式不正确。' });
      const result = await service.trace.store.detail(current.githubId, id);
      return result ?? reply.code(404).send({ error: '没有找到这条诊断记录。' });
    });
    console.get('/evaluations', async (request, reply) => {
      if (await consoleAccess(request, reply, service, ['maintainer', 'admin'])) return service.evaluations.list();
    });
    console.get('/evaluation', async (request, reply) => {
      if (!await consoleAccess(request, reply, service, ['maintainer', 'admin'])) return;
      const { id } = request.query as { id?: unknown };
      if (typeof id !== 'string' || !/^[\da-f]{64}$/.test(id)) return reply.code(400).send({ error: '报告编号格式不正确。' });
      const report = await service.evaluations.detail(id);
      return report ?? reply.code(404).send({ error: '没有找到这份评测报告。' });
    });
    console.post('/logout', { bodyLimit: 512 }, async (request, reply) => {
      const current = await consoleAccess(request, reply, service);
      if (!current) return;
      await service.identity.revoke(current.id);
      return reply.header('set-cookie', webSessionCookie + '=; Max-Age=0' + cookieFlags).code(204).send();
    });
  }, { prefix: consoleApi });
}

export function consoleLoginResult(reply: FastifyReply, session: string | undefined, maxAge: number) {
  const cookies = [webOAuthCookie + '=; Max-Age=0' + cookieFlags];
  if (session) cookies.push(`${webSessionCookie}=${session}; Max-Age=${maxAge}${cookieFlags}`);
  return reply.header('set-cookie', cookies).header('referrer-policy', 'no-referrer')
    .redirect(session ? consolePath : consolePath + '?login=denied');
}
