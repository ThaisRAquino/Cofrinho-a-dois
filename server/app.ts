import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { z, ZodError } from 'zod';

// Mensagens de validação em português.
z.config(z.locales.pt());
import { and, eq } from 'drizzle-orm';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './db/client';
import type { Env } from './env';
import type { Storage } from './lib/storage';
import type { Mailer } from './lib/email';
import { RealtimeHub } from './realtime';
import { AppError } from './errors';
import { SESSION_COOKIE, findSession, isLocked, setSessionCookie, touchActive, touchSession } from './auth/sessions';
import { idempotencyKeys } from './db/schema';
import { KEY_PREFIX, assistantAllowed, findApiKeyUser, keyPrefixOf } from './auth/apiKeys';
import { authRoutes } from './routes/auth';
import { profileRoutes } from './routes/profile';
import { coupleRoutes } from './routes/couple';
import { backupRoutes } from './routes/backups';
import { pushRoutes } from './routes/push';
import { lockRoutes } from './routes/lock';
import { billRoutes, billMonthVisible } from './routes/bills';
import { attachmentRoutes, registerAttachmentKind } from './routes/attachments';
import { reminderRoutes } from './routes/reminders';
import { choreRoutes } from './routes/chores';
import { agendaRoutes } from './routes/agenda';
import { shoppingRoutes } from './routes/shopping';
import { goalRoutes } from './routes/goals';
import { cardRoutes } from './routes/cards';
import { expenseRoutes, expenseVisible } from './routes/expenses';
import { incomeRoutes } from './routes/incomes';
import { subscriptionRoutes } from './routes/subscriptions';
import { dashboardRoutes } from './routes/dashboard';
import { chibiRoutes } from './routes/chibi';
import { checkRoutes } from './routes/check';
import { assistantRoutes } from './routes/assistant';
import { notifySettingsRoutes } from './notify/settings';
import { memoryPusher, type Pusher } from './lib/push';

export interface AppDeps {
  env: Env;
  db: Db;
  storage: Storage;
  mailer: Mailer;
  hub?: RealtimeHub;
  /** Bucket de backup (null = backup desligado). */
  backups?: Storage | null;
  backupMode?: string | null;
  /** Entrega de notificações no celular. */
  pusher?: Pusher;
  /** Chave pública das notificações (vai para o navegador). */
  vapidPublicKey?: string | null;
  /** Pasta com o app web já compilado (produção). */
  webDist?: string;
  logger?: boolean;
}

declare module 'fastify' {
  interface FastifyInstance {
    deps: Required<Omit<AppDeps, 'webDist' | 'logger' | 'backups' | 'backupMode' | 'vapidPublicKey'>> & {
      backups: Storage | null;
      backupMode: string | null;
      vapidPublicKey: string | null;
    };
  }
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { env } = deps;
  const isProd = env.NODE_ENV === 'production';
  const app = Fastify({
    logger: deps.logger ?? false,
    trustProxy: true,
    bodyLimit: 1024 * 1024,
  });
  app.decorate('deps', {
    env,
    db: deps.db,
    storage: deps.storage,
    mailer: deps.mailer,
    hub: deps.hub ?? new RealtimeHub(),
    backups: deps.backups ?? null,
    backupMode: deps.backupMode ?? null,
    pusher: deps.pusher ?? memoryPusher(),
    vapidPublicKey: deps.vapidPublicKey ?? null,
  });

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: ["'self'", 'wss:', 'ws:', 'https:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        workerSrc: ["'self'", 'blob:'],
        manifestSrc: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  });
  await app.register(rateLimit, {
    global: true,
    // Assistente: 60 pedidos por minuto por chave. App: por IP, 600/min com sessão (os dois celulares
    // na mesma internet de casa dividem o IP) e 300/min sem sessão. Login tem limite próprio, bem menor.
    max: (req, key) => (key.startsWith('chave:') ? 60 : new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=`).test(req.headers.cookie ?? '') ? 600 : 300),
    keyGenerator: (req) => {
      const p = keyPrefixOf(req.headers.authorization);
      return p ? `chave:${p}` : req.ip;
    },
    timeWindow: '1 minute',
    errorResponseBuilder: () => ({
      statusCode: 429,
      error: { code: 'too_many_requests', message: 'Muitas tentativas seguidas. Espere um pouquinho e tente de novo.' },
    }),
  });
  await app.register(websocket);

  app.decorateRequest('user', null);
  app.decorateRequest('sessionId', null);
  app.decorateRequest('locked', false);
  app.decorateRequest('idempotencyKey', null);
  app.decorateRequest('apiKeyId', null);

  // Sessão: lê o cookie, carrega a pessoa e renova a validade (sessão de 30 dias que não cai).
  app.addHook('onRequest', async (req, reply) => {
    // Assistente (chave de API): sem cookie, só as ações liberadas.
    const auth = req.headers.authorization;
    if (auth && req.url.startsWith('/api/')) {
      if (!auth.startsWith(`Bearer ${KEY_PREFIX}`)) throw new AppError(401, 'unauthorized', 'Chave inválida.');
      const found = await findApiKeyUser(deps.db, auth);
      if (!found) throw new AppError(401, 'unauthorized', 'Chave inválida ou revogada.');
      if (!assistantAllowed(req.method, req.url)) throw new AppError(403, 'not_allowed', 'O assistente não tem permissão para isso.');
      if (MUTATING.has(req.method) && !req.headers['idempotency-key']) {
        throw new AppError(400, 'idempotency_required', 'Envie o cabeçalho Idempotency-Key (um identificador único por pedido).');
      }
      req.user = found.user;
      req.apiKeyId = found.key.id;
      return;
    }
    const token = req.cookies[SESSION_COOKIE];
    if (!token) return;
    const found = await findSession(deps.db, token);
    if (!found) return;
    req.user = found.user;
    req.sessionId = found.session.id;
    req.locked = isLocked(found.session.activeAt);
    // Uso do app (fora as rotas de desbloqueio) mantém desbloqueado.
    if (!req.locked && !req.url.startsWith('/api/auth/lock')) await touchActive(deps.db, found.session.id, found.session.activeAt);
    if (await touchSession(deps.db, found.session.id, found.session.lastSeenAt)) {
      setSessionCookie(reply, token, isProd);
    }
  });

  // Proteção contra pedidos vindos de outros sites (CSRF): pedidos que alteram dados precisam vir do próprio app.
  app.addHook('onRequest', async (req) => {
    if (!MUTATING.has(req.method) || !req.url.startsWith('/api/')) return;
    const origin = req.headers.origin;
    if (origin && origin !== new URL(env.APP_URL).origin) {
      throw new AppError(403, 'bad_origin', 'Pedido bloqueado por segurança.');
    }
  });

  // Idempotência: o mesmo pedido (mesma Idempotency-Key) é executado uma vez só.
  app.addHook('preHandler', async (req, reply) => {
    const key = req.headers['idempotency-key'];
    if (!req.user || !MUTATING.has(req.method) || typeof key !== 'string' || !key) return;
    if (key.length > 100) throw new AppError(400, 'bad_idempotency_key', 'Identificador de pedido inválido.');
    const route = `${req.method} ${req.routeOptions.url ?? req.url}`;
    const inserted = await deps.db
      .insert(idempotencyKeys)
      .values({ userId: req.user.id, key, route })
      .onConflictDoNothing()
      .returning();
    if (inserted.length > 0) {
      req.idempotencyKey = key;
      return;
    }
    const [prev] = await deps.db
      .select()
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.userId, req.user.id), eq(idempotencyKeys.key, key)));
    if (prev?.statusCode) {
      reply.header('idempotent-replay', 'true');
      return reply.code(prev.statusCode).send(prev.response);
    }
    throw new AppError(409, 'in_progress', 'Esse pedido ainda está sendo processado.');
  });

  app.addHook('onSend', async (req, reply, payload) => {
    const key = req.idempotencyKey;
    if (!key || !req.user) return payload;
    if (reply.statusCode >= 500) {
      // deixa tentar de novo
      await deps.db.delete(idempotencyKeys).where(and(eq(idempotencyKeys.userId, req.user.id), eq(idempotencyKeys.key, key)));
    } else {
      let body: unknown = null;
      try {
        body = typeof payload === 'string' && payload ? JSON.parse(payload) : null;
      } catch {
        body = null;
      }
      await deps.db
        .update(idempotencyKeys)
        .set({ statusCode: reply.statusCode, response: body })
        .where(and(eq(idempotencyKeys.userId, req.user.id), eq(idempotencyKeys.key, key)));
    }
    return payload;
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err instanceof ZodError) {
      const first = err.issues[0];
      const field = first?.path.join('.');
      return reply.code(400).send({
        error: {
          code: 'invalid',
          // Para o assistente, diz qual campo está errado; no app a tela já mostra o campo.
          message: req.apiKeyId && field ? err.issues.map((i) => `${i.path.join('.') || '(corpo)'}: ${i.message}`).join('; ') : (first?.message ?? 'Confira os campos.'),
          details: err.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
        },
      });
    }
    if (err.statusCode === 429) return reply.code(429).send(err);
    if (err.statusCode === 423) {
      return reply.code(423).send({ error: { code: 'locked', message: err.message } });
    }
    if (err.statusCode === 401) {
      return reply.code(401).send({ error: { code: 'unauthorized', message: err.message } });
    }
    if (err.statusCode === 413 || err.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return reply.code(413).send({ error: { code: 'too_large', message: 'Arquivo grande demais.' } });
    }
    if (err.validation || (err.statusCode && err.statusCode < 500)) {
      return reply.code(err.statusCode ?? 400).send({ error: { code: 'bad_request', message: 'Pedido inválido.' } });
    }
    req.log.error(err);
    return reply.code(500).send({ error: { code: 'server_error', message: 'Algo deu errado do nosso lado. Tente de novo em instantes.' } });
  });

  app.get('/api/health', async () => ({ ok: true }));

  await app.register(authRoutes);
  await app.register(profileRoutes);
  await app.register(coupleRoutes);
  await app.register(backupRoutes);
  await app.register(pushRoutes);
  await app.register(lockRoutes);
  registerAttachmentKind('bill_month', (db, user, id) => billMonthVisible(db, user, id));
  await app.register(billRoutes);
  await app.register(attachmentRoutes);
  await app.register(reminderRoutes);
  await app.register(choreRoutes);
  await app.register(agendaRoutes);
  await app.register(shoppingRoutes);
  await app.register(notifySettingsRoutes);
  registerAttachmentKind('expense', (db, user, id) => expenseVisible(db, user, id));
  await app.register(goalRoutes);
  await app.register(cardRoutes);
  await app.register(expenseRoutes);
  await app.register(incomeRoutes);
  await app.register(subscriptionRoutes);
  await app.register(dashboardRoutes);
  await app.register(chibiRoutes);
  await app.register(checkRoutes);
  await app.register(assistantRoutes);

  // Tempo real: uma conexão por aparelho, agrupada por casal.
  app.get('/ws', { websocket: true }, (socket, req) => {
    if (!req.user || req.locked) {
      socket.close(4401, 'unauthorized');
      return;
    }
    app.deps.hub.add(req.user.coupleId, req.user.id, socket);
    socket.send(JSON.stringify({ type: 'hello' }));
    const ping = setInterval(() => socket.readyState === 1 && socket.ping(), 25_000);
    socket.on('close', () => clearInterval(ping));
  });

  // Produção: entrega o app web compilado.
  if (deps.webDist && existsSync(deps.webDist)) {
    await app.register(fastifyStatic, {
      root: deps.webDist,
      wildcard: false,
      setHeaders(res, path) {
        if (path.endsWith('sw.js') || path.endsWith('index.html') || path.endsWith('.webmanifest')) {
          res.header('Cache-Control', 'no-cache');
        } else if (path.includes(`${join('assets', '')}`)) {
          res.header('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.method !== 'GET' || /\.[a-z0-9]+(\?.*)?$/i.test(req.url)) {
        return reply.code(404).send({ error: { code: 'not_found', message: 'Não encontrado.' } });
      }
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
    });
  }

  return app;
}
