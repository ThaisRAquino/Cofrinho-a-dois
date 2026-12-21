import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';
import { goalComments, goalMarks, goals } from '../db/schema';
import type { Db } from '../db/client';
import { requireUser, type SessionUser } from '../auth/sessions';
import { actorOf } from '../auth/apiKeys';
import { badRequest, conflict, forbidden, notFound } from '../errors';
import { reagir } from '../lib/moedas';
import { logActivity } from '../lib/activity';
import { assertOwner, assertVisible, onlyFor, patchOf } from '../lib/items';
import { squareValues } from '../lib/finance';
import { notifyPartner } from '../lib/push';
import { brl } from '../lib/money';
import { MONTH_RE } from '../lib/time';

type Goal = typeof goals.$inferSelect;

const goalInput = z.object({
  name: z.string().trim().min(1, 'Dê um nome para a meta.').max(60, 'Nome com até 60 letras.'),
  emoji: z.string().trim().min(1).max(8).default('🪙'),
  targetCents: z.number().int().min(100, 'A meta precisa ser de pelo menos R$ 1,00.').max(1_000_000_000, 'Valor alto demais.'),
  squares: z.number().int().min(2, 'Pelo menos 2 quadradinhos.').max(400, 'No máximo 400 quadradinhos.'),
  mode: z.enum(['igual', 'crescente']).default('igual'),
  deadline: z.string().regex(MONTH_RE, 'Mês inválido.').nullable().optional(),
  shared: z.boolean().default(true),
});

export function visibleGoals(db: Db, user: SessionUser) {
  return db
    .select()
    .from(goals)
    .where(and(eq(goals.coupleId, user.coupleId), or(eq(goals.ownerId, user.id), eq(goals.shared, true))));
}

/** Resumo de cada meta: quadradinhos, valor de cada um, quanto já foi guardado. */
export async function goalSummaries(db: Db, list: Goal[]) {
  const marks = list.length ? await db.select().from(goalMarks).where(inArray(goalMarks.goalId, list.map((g) => g.id))) : [];
  return list.map((g) => {
    const values = squareValues(g.targetCents, g.squares, g.mode);
    const mine = marks.filter((m) => m.goalId === g.id);
    const savedCents = mine.reduce((s, m) => s + (values[m.index] ?? 0), 0);
    return {
      id: g.id,
      name: g.name,
      emoji: g.emoji,
      ownerId: g.ownerId,
      shared: g.shared,
      targetCents: g.targetCents,
      squares: g.squares,
      mode: g.mode,
      deadline: g.deadline,
      archived: !!g.archivedAt,
      version: g.version,
      values,
      marks: mine.map((m) => ({ index: m.index, by: m.markedBy, at: m.markedAt })),
      savedCents,
      percent: Math.floor((savedCents / g.targetCents) * 100),
    };
  });
}

export async function goalRoutes(app: FastifyInstance) {
  const { db, hub } = app.deps;
  const changed = (user: SessionUser, goalId?: string) => hub.publish(user.coupleId, { type: 'goals.changed', by: user.id, id: goalId });

  async function load(user: SessionUser, id: string) {
    if (!z.uuid().safeParse(id).success) throw notFound('Meta não encontrada.');
    const [g] = await db.select().from(goals).where(eq(goals.id, id));
    return assertVisible(g, user, 'Meta') as Goal;
  }

  app.get('/api/goals', async (req) => {
    const user = requireUser(req);
    const list = (await visibleGoals(db, user)).sort((a, b) => +a.createdAt - +b.createdAt);
    return { items: await goalSummaries(db, list) };
  });

  app.get<{ Params: { id: string } }>('/api/goals/:id', async (req) => {
    const user = requireUser(req);
    const g = await load(user, req.params.id);
    const [summary] = await goalSummaries(db, [g]);
    const comments = await db
      .select()
      .from(goalComments)
      .where(and(eq(goalComments.goalId, g.id), isNull(goalComments.deletedAt)))
      .orderBy(asc(goalComments.createdAt));
    return {
      ...summary,
      comments: comments.map((c) => ({ id: c.id, userId: c.userId, actorKind: c.actorKind, text: c.text, createdAt: c.createdAt })),
    };
  });

  app.post('/api/goals', async (req, reply) => {
    const user = requireUser(req);
    const b = goalInput.parse(req.body);
    const [g] = await db
      .insert(goals)
      .values({ coupleId: user.coupleId, ownerId: user.id, ...b, deadline: b.deadline ?? null })
      .returning();
    await logActivity(db, user.coupleId, actorOf(req), 'goal.created', 'goal', g.id, { name: g.name }, onlyFor(g));
    changed(user);
    return reply.code(201).send({ id: g.id });
  });

  app.patch<{ Params: { id: string } }>('/api/goals/:id', async (req) => {
    const user = requireUser(req);
    const g = await load(user, req.params.id);
    const b = patchOf(goalInput).extend({ version: z.number().int() }).parse(req.body);
    if (b.shared !== undefined && b.shared !== g.shared) assertOwner(g, user);
    // Mudar o número de quadradinhos não pode "sumir" com quadradinhos já marcados.
    if (b.squares !== undefined && b.squares < g.squares) {
      const marks = await db.select().from(goalMarks).where(eq(goalMarks.goalId, g.id));
      if (marks.some((m) => m.index >= b.squares!)) throw badRequest('Há quadradinhos marcados além desse número. Desmarque antes de diminuir.');
    }
    const [u] = await db
      .update(goals)
      .set({
        ...(b.name !== undefined && { name: b.name }),
        ...(b.emoji !== undefined && { emoji: b.emoji }),
        ...(b.targetCents !== undefined && { targetCents: b.targetCents }),
        ...(b.squares !== undefined && { squares: b.squares }),
        ...(b.mode !== undefined && { mode: b.mode }),
        ...(b.deadline !== undefined && { deadline: b.deadline }),
        ...(b.shared !== undefined && { shared: b.shared }),
        version: b.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(goals.id, g.id), eq(goals.version, b.version)))
      .returning();
    if (!u) throw conflict('stale', 'Essa meta foi alterada em outro aparelho. Atualizamos a tela.');
    await logActivity(db, user.coupleId, actorOf(req), 'goal.updated', 'goal', g.id, { name: u.name }, onlyFor(u));
    changed(user, g.id);
    return { ok: true, version: u.version };
  });

  /** Arquiva (some da lista, mas o histórico fica). */
  app.delete<{ Params: { id: string } }>('/api/goals/:id', async (req) => {
    const user = requireUser(req);
    const g = await load(user, req.params.id);
    if (!g.archivedAt) {
      await db.update(goals).set({ archivedAt: new Date(), version: g.version + 1 }).where(eq(goals.id, g.id));
      await logActivity(db, user.coupleId, actorOf(req), 'goal.archived', 'goal', g.id, { name: g.name }, onlyFor(g));
      changed(user, g.id);
    }
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/goals/:id/restore', async (req) => {
    const user = requireUser(req);
    const g = await load(user, req.params.id);
    await db.update(goals).set({ archivedAt: null, version: g.version + 1 }).where(eq(goals.id, g.id));
    changed(user, g.id);
    return { ok: true };
  });

  /** Marca um quadradinho (marcar de novo não duplica). */
  app.post<{ Params: { id: string } }>('/api/goals/:id/marks', async (req) => {
    const user = requireUser(req);
    const g = await load(user, req.params.id);
    if (g.archivedAt) throw badRequest('Essa meta está arquivada.');
    const { index } = z.object({ index: z.number().int().min(0).max(g.squares - 1, 'Quadradinho inválido.') }).parse(req.body);
    const ins = await db.insert(goalMarks).values({ goalId: g.id, index, markedBy: user.id }).onConflictDoNothing().returning();
    if (ins.length) {
      const value = squareValues(g.targetCents, g.squares, g.mode)[index];
      await logActivity(db, user.coupleId, actorOf(req), 'goal.marked', 'goal', g.id, { name: g.name, amountCents: value }, onlyFor(g));
      changed(user, g.id);
      // Meta do casal: a outra pessoa recebe aviso no celular.
      if (g.shared) {
        reagir(hub, user, 'meta');
        const [sum] = await goalSummaries(db, [g]);
        notifyPartner(db, app.deps.pusher, user, 'goal.marked', `${g.id}:${index}:${Date.now()}`, {
          title: `${g.emoji} ${g.name}: +${brl(value)}`,
          body: `${req.apiKeyId ? 'Assistente' : user.displayName} guardou ${brl(value)}. Total: ${brl(sum.savedCents)} de ${brl(g.targetCents)} (${sum.percent}%).`,
          url: `/metas/${g.id}`,
          tag: `meta-${g.id}`,
        }, (e) => app.log.error(e, 'falha no aviso da meta'));
      }
    }
    return { ok: true };
  });

  app.delete<{ Params: { id: string; index: string } }>('/api/goals/:id/marks/:index', async (req) => {
    const user = requireUser(req);
    const g = await load(user, req.params.id);
    const index = Number(req.params.index);
    if (!Number.isInteger(index)) throw badRequest('Quadradinho inválido.');
    const del = await db.delete(goalMarks).where(and(eq(goalMarks.goalId, g.id), eq(goalMarks.index, index))).returning();
    if (del.length) {
      await logActivity(db, user.coupleId, actorOf(req), 'goal.unmarked', 'goal', g.id, { name: g.name }, onlyFor(g));
      changed(user, g.id);
    }
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/goals/:id/comments', async (req, reply) => {
    const user = requireUser(req);
    const g = await load(user, req.params.id);
    const { text } = z.object({ text: z.string().trim().min(1, 'Escreva o comentário.').max(500, 'Até 500 letras.') }).parse(req.body);
    const [c] = await db
      .insert(goalComments)
      .values({ goalId: g.id, userId: user.id, actorKind: req.apiKeyId ? 'assistant' : 'user', text })
      .returning();
    await logActivity(db, user.coupleId, actorOf(req), 'goal.commented', 'goal', g.id, { name: g.name }, onlyFor(g));
    changed(user, g.id);
    return reply.code(201).send({ id: c.id });
  });

  app.delete<{ Params: { id: string; commentId: string } }>('/api/goals/:id/comments/:commentId', async (req) => {
    const user = requireUser(req);
    const g = await load(user, req.params.id);
    if (!z.uuid().safeParse(req.params.commentId).success) throw notFound('Comentário não encontrado.');
    const [c] = await db.select().from(goalComments).where(and(eq(goalComments.id, req.params.commentId), eq(goalComments.goalId, g.id)));
    if (!c) throw notFound('Comentário não encontrado.');
    if (c.userId !== user.id) throw forbidden('Só quem escreveu pode apagar.');
    await db.update(goalComments).set({ deletedAt: new Date() }).where(eq(goalComments.id, c.id));
    changed(user, g.id);
    return { ok: true };
  });
}
