import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { apiKeys } from '../db/schema';
import { requireUser } from '../auth/sessions';
import { createApiKey } from '../auth/apiKeys';
import { verifyPassword } from '../auth/password';
import { AppError, forbidden, notFound } from '../errors';
import { logActivity } from '../lib/activity';
import { securityAlert } from '../lib/push';

const MAX_KEYS = 3;

/**
 * Chaves do assistente (ex.: Alan). Criar pede a senha, avisa por notificação e e-mail,
 * e a chave aparece uma única vez. Só pelo app (uma chave não cria nem vê outras chaves).
 */
export async function assistantRoutes(app: FastifyInstance) {
  const { db, pusher, mailer, env } = app.deps;
  const noAssistant = (req: { apiKeyId?: string | null }) => {
    if (req.apiKeyId) throw forbidden('O assistente não pode gerenciar chaves.');
  };

  /** Para o assistente conferir a conexão e o que ele pode fazer. */
  app.get('/api/assistant/me', async (req) => {
    const user = requireUser(req);
    return {
      ok: true,
      user: { id: user.id, displayName: user.displayName },
      canDo: [
        'Ver o resumo do mês (GET /api/dashboard)',
        'Ver contas do mês e marcar como paga (GET /api/bills, POST /api/bills/:id/months/:mes/pay)',
        'Ver metas, marcar quadradinho e comentar (GET /api/goals, POST /api/goals/:id/marks, POST /api/goals/:id/comments)',
        'Ver cartões, faturas e parcelas (GET /api/cards, GET /api/purchases)',
        'Ver e lançar gastos (GET/POST /api/expenses)',
        'Ver e lançar entradas (GET/POST /api/incomes)',
        'Ver lembretes (GET /api/reminders)',
      ],
      cannotDo: ['Apagar qualquer coisa', 'Mudar senha, login, perfil, chaves ou backup'],
    };
  });

  app.get('/api/assistant/keys', async (req) => {
    noAssistant(req);
    const user = requireUser(req);
    const rows = await db.select().from(apiKeys).where(eq(apiKeys.userId, user.id)).orderBy(desc(apiKeys.createdAt));
    return {
      items: rows.map((k) => ({ id: k.id, name: k.name, hint: `cof_${k.prefix}_…`, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt, revokedAt: k.revokedAt })),
    };
  });

  app.post('/api/assistant/keys', { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } }, async (req, reply) => {
    noAssistant(req);
    const user = requireUser(req);
    const b = z
      .object({
        name: z.string().trim().min(1, 'Dê um nome (ex.: Alan).').max(40, 'Até 40 letras.'),
        password: z.string().min(1, 'Digite sua senha para confirmar.').max(200),
      })
      .parse(req.body);
    if (!(await verifyPassword(user.passwordHash, b.password))) throw new AppError(400, 'wrong_password', 'Senha incorreta.');
    const active = await db.select().from(apiKeys).where(and(eq(apiKeys.userId, user.id), isNull(apiKeys.revokedAt)));
    if (active.length >= MAX_KEYS) throw new AppError(400, 'too_many_keys', `No máximo ${MAX_KEYS} chaves ativas. Revogue uma antes.`);
    const { id, key } = await createApiKey(db, user.id, b.name);
    await logActivity(db, user.coupleId, { userId: user.id, kind: 'user' }, 'assistant.key_created', 'api_key', id, { name: b.name }, user.id);
    void securityAlert(
      { db, pusher, mailer, appUrl: env.APP_URL, log: (e) => app.log.error(e, 'falha no aviso de segurança') },
      user.id,
      'security.api_key',
      id,
      'Nova chave do assistente criada',
      `Uma chave de acesso para "${b.name}" foi criada na sua conta. Se não foi você, revogue em Perfil > Assistente e troque sua senha.`,
    );
    return reply.code(201).send({ id, key });
  });

  app.delete<{ Params: { id: string } }>('/api/assistant/keys/:id', async (req) => {
    noAssistant(req);
    const user = requireUser(req);
    if (!z.uuid().safeParse(req.params.id).success) throw notFound('Chave não encontrada.');
    const [k] = await db.select().from(apiKeys).where(and(eq(apiKeys.id, req.params.id), eq(apiKeys.userId, user.id)));
    if (!k) throw notFound('Chave não encontrada.');
    if (!k.revokedAt) {
      await db.update(apiKeys).set({ revokedAt: new Date() }).where(eq(apiKeys.id, k.id));
      await logActivity(db, user.coupleId, { userId: user.id, kind: 'user' }, 'assistant.key_revoked', 'api_key', k.id, { name: k.name }, user.id);
    }
    return { ok: true };
  });
}
