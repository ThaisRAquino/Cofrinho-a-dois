import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { incomes, users } from '../db/schema';
import type { Db } from '../db/client';
import { requireUser, type SessionUser } from '../auth/sessions';
import { actorOf } from '../auth/apiKeys';
import { badRequest, conflict, notFound } from '../errors';
import { resolveOwner } from '../lib/assistantInput';
import { reagir } from '../lib/moedas';
import { logActivity } from '../lib/activity';
import { assertOwner, assertVisible, onlyFor } from '../lib/items';
import { addMonths, DATE_RE, dueDateIn, MONTH_RE, monthDiff, spMonth, spToday } from '../lib/time';

type Income = typeof incomes.$inferSelect;

const cents = z.number().int('Valor inválido.').min(1, 'Informe o valor.').max(100_000_000, 'Valor alto demais.');

/**
 * Entradas que se repetem (ex.: salário) aparecem sozinhas nos meses seguintes, copiando a do mês anterior.
 * Uma por série por mês (nunca duplica). Se a pessoa excluir num mês, a repetição para ali.
 */
export async function ensureIncomeMonth(db: Db, coupleId: string, month: string) {
  if (monthDiff(spMonth(), month) > 1) return; // não cria meses muito à frente
  for (let k = 3; k >= 0; k--) {
    const m = addMonths(month, -k);
    const prev = await db
      .select()
      .from(incomes)
      .where(and(eq(incomes.coupleId, coupleId), eq(incomes.month, addMonths(m, -1)), eq(incomes.recurring, true), isNull(incomes.deletedAt)));
    if (!prev.length) continue;
    await db
      .insert(incomes)
      .values(
        prev.map((p) => ({
          coupleId: p.coupleId,
          ownerId: p.ownerId,
          seriesId: p.seriesId,
          description: p.description,
          amountCents: p.amountCents,
          date: dueDateIn(m, Number(p.date.slice(8, 10))),
          month: m,
          recurring: true,
          shared: p.shared,
        })),
      )
      .onConflictDoNothing();
  }
}

export async function visibleIncomes(db: Db, user: SessionUser, month: string) {
  await ensureIncomeMonth(db, user.coupleId, month);
  return db
    .select()
    .from(incomes)
    .where(and(eq(incomes.coupleId, user.coupleId), eq(incomes.month, month), isNull(incomes.deletedAt), or(eq(incomes.ownerId, user.id), eq(incomes.shared, true))));
}

/**
 * Totais de entradas do casal no mês, por pessoa: conta também as "só eu" do outro,
 * mas só o valor somado (a lista de cada entrada continua escondida).
 */
export async function coupleIncomeTotals(db: Db, user: SessionUser, month: string) {
  await ensureIncomeMonth(db, user.coupleId, month);
  const rows = await db
    .select()
    .from(incomes)
    .where(and(eq(incomes.coupleId, user.coupleId), eq(incomes.month, month), isNull(incomes.deletedAt)));
  const byPerson: Record<string, number> = {};
  let hiddenCents = 0;
  for (const i of rows) {
    byPerson[i.ownerId] = (byPerson[i.ownerId] ?? 0) + i.amountCents;
    if (!i.shared && i.ownerId !== user.id) hiddenCents += i.amountCents;
  }
  return { totalCents: rows.reduce((s, i) => s + i.amountCents, 0), byPerson, hiddenCents };
}

const incomeInput = z.object({
  description: z.string().trim().min(1, 'Descreva a entrada (ex.: salário).').max(60, 'Até 60 letras.'),
  amountCents: cents,
  date: z.string().regex(DATE_RE, 'Data inválida.').optional(),
  recurring: z.boolean().default(false),
  shared: z.boolean().default(false),
  /** De quem é a entrada: id de alguém do casal (app) ou "eu"/"parceiro"/"casal" (assistente). */
  ownerId: z.uuid().optional(),
  owner: z.enum(['eu', 'parceiro', 'casal']).optional(),
});

/** Dono escolhido precisa ser do casal. Entrada lançada no nome do outro fica visível para os dois. */
async function ownerFor(db: Db, user: SessionUser, ownerId: string | undefined, owner: string | undefined, shared: boolean) {
  if (owner) return resolveOwner(db, user, owner, shared);
  if (!ownerId || ownerId === user.id) return { ownerId: user.id, shared };
  const [u] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, ownerId), eq(users.coupleId, user.coupleId)));
  if (!u) throw badRequest('ownerId: essa pessoa não é do casal.');
  return { ownerId: u.id, shared: true };
}

export async function incomeRoutes(app: FastifyInstance) {
  const { db, hub } = app.deps;
  const changed = (user: SessionUser) => hub.publish(user.coupleId, { type: 'incomes.changed', by: user.id });

  async function load(user: SessionUser, id: string) {
    if (!z.uuid().safeParse(id).success) throw notFound('Entrada não encontrada.');
    const [i] = await db.select().from(incomes).where(eq(incomes.id, id));
    if (!i || i.deletedAt) throw notFound('Entrada não encontrada.');
    return assertVisible(i, user, 'Entrada') as Income;
  }

  app.get('/api/incomes', async (req) => {
    const user = requireUser(req);
    const q = z.object({ month: z.string().regex(MONTH_RE).optional() }).parse(req.query);
    const m = q.month ?? spMonth();
    const rows = await visibleIncomes(db, user, m);
    const items = rows
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((i) => ({ id: i.id, description: i.description, amountCents: i.amountCents, date: i.date, recurring: i.recurring, shared: i.shared, ownerId: i.ownerId, version: i.version }));
    const t = await coupleIncomeTotals(db, user, m);
    return { month: m, items, totals: { totalCents: t.totalCents, byPerson: t.byPerson, hiddenCents: t.hiddenCents, visibleCents: items.reduce((s, i) => s + i.amountCents, 0) } };
  });

  app.post('/api/incomes', async (req, reply) => {
    const user = requireUser(req);
    const b = incomeInput.parse(req.body);
    const date = b.date ?? spToday();
    const who = await ownerFor(db, user, b.ownerId, b.owner, b.shared);
    const [i] = await db
      .insert(incomes)
      .values({ coupleId: user.coupleId, ownerId: who.ownerId, seriesId: randomUUID(), description: b.description, amountCents: b.amountCents, date, month: date.slice(0, 7), recurring: b.recurring, shared: who.shared })
      .returning();
    await logActivity(db, user.coupleId, actorOf(req), 'income.created', 'income', i.id, { name: i.description, amountCents: i.amountCents }, onlyFor(i));
    changed(user);
    if (i.shared) reagir(hub, user, 'anotar');
    return reply.code(201).send({ id: i.id });
  });

  /** Muda só esta entrada. Se "repete" for desligado, os meses seguintes deixam de ser criados. */
  app.patch<{ Params: { id: string } }>('/api/incomes/:id', async (req) => {
    const user = requireUser(req);
    const i = await load(user, req.params.id);
    const b = z
      .object({
        description: z.string().trim().min(1).max(60).optional(),
        amountCents: cents.optional(),
        date: z.string().regex(DATE_RE).optional(),
        recurring: z.boolean().optional(),
        shared: z.boolean().optional(),
        ownerId: z.uuid().optional(),
        owner: z.enum(['eu', 'parceiro', 'casal']).optional(),
        version: z.number().int(),
      })
      .parse(req.body);
    if (b.owner && b.ownerId === undefined) b.ownerId = (await resolveOwner(db, user, b.owner, i.shared)).ownerId;
    if (b.shared !== undefined && b.shared !== i.shared) assertOwner(i, user);
    let newOwner: { ownerId: string; shared: boolean } | null = null;
    if (b.ownerId !== undefined && b.ownerId !== i.ownerId) {
      // Trocar de quem é: só a pessoa dona da entrada pode passar para o outro.
      assertOwner(i, user);
      newOwner = await ownerFor(db, user, b.ownerId, undefined, b.shared ?? i.shared);
    }
    const [u] = await db
      .update(incomes)
      .set({
        ...(b.description !== undefined && { description: b.description }),
        ...(b.amountCents !== undefined && { amountCents: b.amountCents }),
        ...(b.date !== undefined && { date: `${i.month}-${b.date.slice(8, 10)}` }),
        ...(b.recurring !== undefined && { recurring: b.recurring }),
        ...(b.shared !== undefined && { shared: b.shared }),
        ...(newOwner && { ownerId: newOwner.ownerId, shared: newOwner.shared }),
        version: b.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(incomes.id, i.id), eq(incomes.version, b.version)))
      .returning();
    if (!u) throw conflict('stale', 'Essa entrada foi alterada em outro aparelho. Atualizamos a tela.');
    // Trocou de quem é: os próximos meses da mesma série já criados acompanham.
    if (newOwner) {
      const later = (await db.select().from(incomes).where(and(eq(incomes.seriesId, i.seriesId), isNull(incomes.deletedAt)))).filter((f) => monthDiff(i.month, f.month) > 0);
      if (later.length) await db.update(incomes).set({ ownerId: newOwner.ownerId, shared: newOwner.shared, updatedAt: new Date() }).where(inArray(incomes.id, later.map((f) => f.id)));
    }
    // Desligou a repetição: remove cópias futuras já criadas automaticamente (ainda não mexidas).
    if (b.recurring === false) {
      const future = await db.select().from(incomes).where(and(eq(incomes.seriesId, i.seriesId), isNull(incomes.deletedAt)));
      const ids = future.filter((f) => monthDiff(i.month, f.month) > 0 && f.version === 1).map((f) => f.id);
      if (ids.length) await db.update(incomes).set({ deletedAt: new Date() }).where(inArray(incomes.id, ids));
    }
    await logActivity(db, user.coupleId, actorOf(req), 'income.updated', 'income', i.id, { name: u.description }, onlyFor(u));
    changed(user);
    return { ok: true, version: u.version };
  });

  /** Passa várias entradas de uma vez para outra pessoa do casal (e os próximos meses da mesma série). */
  app.post('/api/incomes/owner', async (req) => {
    const user = requireUser(req);
    const b = z
      .object({ ids: z.array(z.uuid()).min(1, 'Escolha pelo menos uma entrada.').max(300), ownerId: z.uuid().optional(), owner: z.enum(['eu', 'parceiro', 'casal']).optional() })
      .parse(req.body);
    const target = await ownerFor(db, user, b.ownerId, b.owner, true);
    const rows = await db.select().from(incomes).where(and(inArray(incomes.id, b.ids), isNull(incomes.deletedAt)));
    if (rows.length !== b.ids.length) throw notFound('Alguma entrada não foi encontrada.');
    for (const i of rows) assertOwner(assertVisible(i, user, 'Entrada') as Income, user);
    let changedCount = 0;
    for (const i of rows) {
      if (i.ownerId === target.ownerId) continue;
      const series = (await db.select().from(incomes).where(and(eq(incomes.seriesId, i.seriesId), isNull(incomes.deletedAt)))).filter((f) => monthDiff(i.month, f.month) >= 0);
      await db
        .update(incomes)
        .set({ ownerId: target.ownerId, shared: target.ownerId === user.id ? i.shared : true, updatedAt: new Date() })
        .where(inArray(incomes.id, series.map((f) => f.id)));
      changedCount++;
    }
    await logActivity(db, user.coupleId, actorOf(req), 'income.owner', 'income', null, { count: changedCount });
    changed(user);
    return { ok: true, changed: changedCount };
  });

  app.delete<{ Params: { id: string } }>('/api/incomes/:id', async (req) => {
    const user = requireUser(req);
    const i = await load(user, req.params.id);
    await db.update(incomes).set({ deletedAt: new Date() }).where(eq(incomes.id, i.id));
    await logActivity(db, user.coupleId, actorOf(req), 'income.deleted', 'income', i.id, { name: i.description }, onlyFor(i));
    changed(user);
    return { ok: true };
  });
}
