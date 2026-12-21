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
        'Resumo de qualquer mês: GET /api/dashboard?month=AAAA-MM',
        'Contas do mês: GET /api/bills?month=AAAA-MM',
        'Cadastrar conta fixa: POST /api/bills (não duplica: devolve jaExistia)',
        'Importar contas em lote: POST /api/bills/import',
        'Corrigir conta: PATCH /api/bills/:id; valor só de um mês: PATCH /api/bills/:id/months/AAAA-MM',
        'Marcar conta paga: POST /api/bills/:id/months/AAAA-MM/pay',
        'Cartões, carnês e faturas: GET /api/cards?month=AAAA-MM; cadastrar: POST /api/cards; corrigir: PATCH /api/cards/:id',
        'Parcelamentos: GET /api/purchases?month=AAAA-MM; cadastrar: POST /api/purchases; importar: POST /api/purchases/import; corrigir: PATCH /api/purchases/:id; parcelado simples (cartão sem vencimento, ou carnê/boleto que já cria a conta fixa): POST /api/parcelados',
        'Gastos: GET/POST /api/expenses; corrigir: PATCH /api/expenses/:id',
        'Entradas: GET/POST /api/incomes; corrigir: PATCH /api/incomes/:id',
        'Metas: GET /api/goals, POST /api/goals, PATCH /api/goals/:id, marcar quadradinho POST /api/goals/:id/marks, comentar POST /api/goals/:id/comments',
        'Lembretes: GET/POST /api/reminders',
        'Agenda: GET /api/agenda?from=AAAA-MM-DD&to=AAAA-MM-DD (até 62 dias); criar: POST /api/agenda; corrigir: PATCH /api/agenda/:id; concluir: POST /api/agenda/:id/done',
        'Contas e assinaturas no dia do vencimento: GET /api/agenda/finance?from=AAAA-MM-DD&to=AAAA-MM-DD',
        'Tarefas da casa: GET /api/chores e GET /api/chores/days?from=AAAA-MM-DD&to=AAAA-MM-DD; criar: POST /api/chores; corrigir ou pausar: PATCH /api/chores/:id; marcar feita: POST /api/chores/:id/done/AAAA-MM-DD',
        'Lista de compras: GET/POST /api/shopping; mudar ou riscar item: PATCH /api/shopping/:id',
      ],
      owner: 'Em contas, cartões, entradas e gastos: "eu" (só você), "casal" (os dois) ou "parceiro" (da outra pessoa, sempre visível aos dois). Na agenda e nas tarefas, diz de quem é; os dois veem, a não ser compromisso seu com "private": true.',
      repeating: 'Compromisso que se repete: mande "day" e, para corrigir, também "scope": "dia" (só aquele) ou "proximos" (aquele e os seguintes). Se a pessoa não disse, pergunte.',
      cannotDo: [
        'Apagar qualquer coisa',
        'Mudar senha, login, perfil, chaves, backup ou configurações',
        'Ver ou mexer em itens individuais da outra pessoa',
        'Criar item escondido da outra pessoa em nome dela',
      ],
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
