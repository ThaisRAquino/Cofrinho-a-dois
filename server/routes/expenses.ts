import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, eq, gte, inArray, isNull, lte, or } from 'drizzle-orm';
import { attachments, cards, expenses, purchases } from '../db/schema';
import type { Db } from '../db/client';
import { claimTrip } from './shopping';
import { chargesBetween, visibleSubscriptions } from './subscriptions';
import { requireUser, type SessionUser } from '../auth/sessions';
import { actorOf } from '../auth/apiKeys';
import { badRequest, conflict, notFound } from '../errors';
import { reagir } from '../lib/moedas';
import { logActivity } from '../lib/activity';
import { assertOwner, assertVisible, canSee, CATEGORIAS, FORMAS_PAGAMENTO, onlyFor } from '../lib/items';
import { purchaseMonthFor } from '../lib/finance';
import { resolveOwner } from '../lib/assistantInput';
import { DATE_RE, lastDayOfMonth, MONTH_RE, spMonth, spToday } from '../lib/time';

type Expense = typeof expenses.$inferSelect;

const cents = z.number().int('Valor inválido.').min(1, 'Informe o valor.').max(100_000_000, 'Valor alto demais.');

const expenseInput = z.object({
  description: z.string().trim().min(1, 'Descreva o gasto.').max(80, 'Até 80 letras.'),
  amountCents: cents,
  date: z.string().regex(DATE_RE, 'Data inválida.').optional(),
  category: z.enum(CATEGORIAS).default('outros'),
  paymentMethod: z.enum(FORMAS_PAGAMENTO, { error: 'Escolha a forma de pagamento.' }),
  cardId: z.uuid().optional(),
  installments: z.number().int().min(1).max(72, 'No máximo 72 parcelas.').default(1),
  shared: z.boolean().default(false),
  notes: z.string().trim().max(300).nullable().optional(),
  /** Assistente: de quem é o gasto ("eu", "parceiro" ou "casal"). No crédito, segue o cartão. */
  owner: z.enum(['eu', 'parceiro', 'casal']).optional(),
  /** Compra concluída na lista de compras: cada uma vira um gasto só. */
  tripId: z.uuid().optional(),
});

/** Gastos que a pessoa vê, num intervalo de datas. */
export function visibleExpenses(db: Db, user: SessionUser, from: string, to: string) {
  return db
    .select()
    .from(expenses)
    .where(and(eq(expenses.coupleId, user.coupleId), or(eq(expenses.ownerId, user.id), eq(expenses.shared, true)), isNull(expenses.deletedAt), gte(expenses.date, from), lte(expenses.date, to)));
}

export const monthRange = (m: string) => [`${m}-01`, `${m}-${String(lastDayOfMonth(m)).padStart(2, '0')}`] as const;

export async function expenseRoutes(app: FastifyInstance) {
  const { db, hub } = app.deps;
  const changed = (user: SessionUser) => {
    hub.publish(user.coupleId, { type: 'expenses.changed', by: user.id });
    hub.publish(user.coupleId, { type: 'cards.changed', by: user.id });
  };

  async function load(user: SessionUser, id: string) {
    if (!z.uuid().safeParse(id).success) throw notFound('Gasto não encontrado.');
    const [e] = await db.select().from(expenses).where(eq(expenses.id, id));
    if (!e || e.deletedAt) throw notFound('Gasto não encontrado.');
    return assertVisible(e, user, 'Gasto') as Expense;
  }

  app.get('/api/expenses', async (req) => {
    const user = requireUser(req);
    const q = z.object({ month: z.string().regex(MONTH_RE).optional(), from: z.string().regex(DATE_RE).optional(), to: z.string().regex(DATE_RE).optional() }).parse(req.query);
    const m = q.month ?? spMonth();
    // Período livre (de/até) ou o mês inteiro.
    const [from, to] = q.from && q.to ? (q.from <= q.to ? [q.from, q.to] : [q.to, q.from]) : monthRange(m);
    const rows = await visibleExpenses(db, user, from, to);
    const pIds = rows.map((r) => r.purchaseId).filter(Boolean) as string[];
    const ps = pIds.length ? await db.select({ p: purchases, cardName: cards.name }).from(purchases).innerJoin(cards, eq(cards.id, purchases.cardId)).where(inArray(purchases.id, pIds)) : [];
    const files = rows.length
      ? await db
          .select()
          .from(attachments)
          .where(
            and(
              eq(attachments.kind, 'expense'),
              inArray(
                attachments.refId,
                rows.map((r) => r.id),
              ),
              isNull(attachments.deletedAt),
            ),
          )
      : [];
    const items = rows
      .sort((a, b) => (a.date === b.date ? +b.createdAt - +a.createdAt : a.date < b.date ? 1 : -1))
      .map((e) => {
        const p = ps.find((x) => x.p.id === e.purchaseId);
        return {
          id: e.id,
          description: e.description,
          amountCents: e.amountCents,
          date: e.date,
          category: e.category,
          paymentMethod: e.paymentMethod,
          ownerId: e.ownerId,
          shared: e.shared,
          notes: e.notes,
          byAssistant: e.actorKind === 'assistant',
          version: e.version,
          card: p ? { id: p.p.cardId, name: p.cardName, installments: p.p.installments, firstMonth: p.p.firstMonth, purchaseId: p.p.id } : null,
          attachments: files.filter((f) => f.refId === e.id).map((f) => ({ id: f.id, name: f.name, contentType: f.contentType, size: f.size })),
        };
      });
    const byCategory: Record<string, number> = {};
    for (const i of items) byCategory[i.category] = (byCategory[i.category] ?? 0) + i.amountCents;
    // Assinaturas cobradas no período: entram no balanço dos gastos (no crédito, pela fatura).
    const { subs, overrides } = await visibleSubscriptions(db, user);
    const cardNames = new Map((await db.select({ id: cards.id, name: cards.name }).from(cards).where(eq(cards.coupleId, user.coupleId))).map((c) => [c.id, c.name]));
    const subCharges = chargesBetween(subs, overrides, from, to).map((c) => ({
      subscriptionId: c.sub.id,
      name: c.sub.name,
      date: c.date,
      amountCents: c.amountCents,
      paymentMethod: c.sub.paymentMethod,
      cardName: c.sub.cardId ? (cardNames.get(c.sub.cardId) ?? null) : null,
      ownerId: c.sub.ownerId,
      shared: c.sub.shared,
      category: c.sub.category,
    }));
    for (const c of subCharges) byCategory[c.category] = (byCategory[c.category] ?? 0) + c.amountCents;
    const all = [...items.map((i) => ({ m: i.paymentMethod, v: i.amountCents, o: i.ownerId })), ...subCharges.map((c) => ({ m: c.paymentMethod, v: c.amountCents, o: c.ownerId }))];
    const sum = (f: (x: (typeof all)[number]) => boolean) => all.filter(f).reduce((s, x) => s + x.v, 0);
    const byPerson: Record<string, number> = {};
    for (const x of all) byPerson[x.o] = (byPerson[x.o] ?? 0) + x.v;
    return {
      month: m,
      from,
      to,
      items,
      subscriptions: subCharges,
      totals: {
        totalCents: sum(() => true),
        outsideCardCents: sum((x) => x.m !== 'credito'),
        creditCents: sum((x) => x.m === 'credito'),
        pixDebitoCents: sum((x) => x.m === 'pix' || x.m === 'debito' || x.m === 'debito_automatico'),
        outrosCents: sum((x) => x.m === 'dinheiro' || x.m === 'boleto' || x.m === 'transferencia'),
        subscriptionsCents: subCharges.reduce((s, c) => s + c.amountCents, 0),
        expensesCents: items.reduce((s, i) => s + i.amountCents, 0),
        byPerson,
        byCategory,
      },
    };
  });

  app.post('/api/expenses', async (req, reply) => {
    const user = requireUser(req);
    const b = expenseInput.parse(req.body);
    const date = b.date ?? spToday();
    let purchase: typeof purchases.$inferInsert | null = null;
    let shared = b.shared;
    if (b.paymentMethod === 'credito') {
      if (!b.cardId) throw badRequest('Escolha o cartão de crédito.');
      const [c] = await db.select().from(cards).where(eq(cards.id, b.cardId));
      const card = assertVisible(c, user, 'Cartão') as typeof cards.$inferSelect;
      if (card.archivedAt) throw badRequest('Esse cartão está arquivado.');
      purchase = {
        coupleId: user.coupleId,
        cardId: card.id,
        ownerId: user.id,
        description: b.description,
        totalCents: b.amountCents,
        installments: b.installments,
        firstMonth: purchaseMonthFor(date, card),
        category: b.category,
        purchaseDate: date,
      };
      shared = card.shared; // no crédito, quem vê o cartão vê o gasto
    } else if (b.installments > 1) {
      throw badRequest('Parcelas só no cartão de crédito.');
    }
    let ownerId = user.id;
    if (b.owner && b.paymentMethod !== 'credito') ({ ownerId, shared } = await resolveOwner(db, user, b.owner, shared));
    // Tudo junto: se a compra já tiver sido lançada pelo outro celular, nada fica gravado.
    const { e, purchaseId } = await db.transaction(async (tx) => {
      const purchaseId = purchase ? (await tx.insert(purchases).values(purchase).returning())[0].id : null;
      const [e] = await tx
        .insert(expenses)
        .values({
          coupleId: user.coupleId,
          ownerId,
          actorKind: req.apiKeyId ? 'assistant' : 'user',
          description: b.description,
          amountCents: b.amountCents,
          date,
          category: b.category,
          paymentMethod: b.paymentMethod,
          purchaseId,
          shared,
          notes: b.notes ?? null,
        })
        .returning();
      if (b.tripId) await claimTrip(tx, user, b.tripId, e.id);
      return { e, purchaseId };
    });
    await logActivity(db, user.coupleId, actorOf(req), 'expense.created', 'expense', e.id, { name: e.description, amountCents: e.amountCents }, onlyFor(e));
    changed(user);
    if (e.shared) reagir(hub, user, 'anotar');
    if (b.tripId) hub.publish(user.coupleId, { type: 'shopping.changed', by: user.id });
    return reply.code(201).send({ id: e.id, purchaseId });
  });

  app.patch<{ Params: { id: string } }>('/api/expenses/:id', async (req) => {
    const user = requireUser(req);
    const e = await load(user, req.params.id);
    const b = z
      .object({
        description: z.string().trim().min(1).max(80).optional(),
        amountCents: cents.optional(),
        date: z.string().regex(DATE_RE).optional(),
        category: z.enum(CATEGORIAS).optional(),
        paymentMethod: z.enum(FORMAS_PAGAMENTO).optional(),
        shared: z.boolean().optional(),
        notes: z.string().trim().max(300).nullable().optional(),
        version: z.number().int(),
      })
      .parse(req.body);
    if (b.paymentMethod && (b.paymentMethod === 'credito') !== (e.paymentMethod === 'credito')) {
      throw badRequest('Para trocar entre crédito e outra forma de pagamento, exclua e lance de novo.');
    }
    if (b.shared !== undefined && b.shared !== e.shared) {
      assertOwner(e, user);
      if (e.purchaseId) throw badRequest('No crédito, quem vê o gasto é definido pelo cartão.');
    }
    const [u] = await db
      .update(expenses)
      .set({
        ...(b.description !== undefined && { description: b.description }),
        ...(b.amountCents !== undefined && { amountCents: b.amountCents }),
        ...(b.date !== undefined && { date: b.date }),
        ...(b.category !== undefined && { category: b.category }),
        ...(b.paymentMethod !== undefined && { paymentMethod: b.paymentMethod }),
        ...(b.shared !== undefined && { shared: b.shared }),
        ...(b.notes !== undefined && { notes: b.notes }),
        version: b.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(expenses.id, e.id), eq(expenses.version, b.version)))
      .returning();
    if (!u) throw conflict('stale', 'Esse gasto foi alterado em outro aparelho. Atualizamos a tela.');
    if (u.purchaseId) {
      const [row] = await db.select({ p: purchases, c: cards }).from(purchases).innerJoin(cards, eq(cards.id, purchases.cardId)).where(eq(purchases.id, u.purchaseId));
      if (row) {
        await db
          .update(purchases)
          .set({
            description: u.description,
            totalCents: u.amountCents,
            category: u.category,
            purchaseDate: u.date,
            ...(b.date !== undefined && { firstMonth: purchaseMonthFor(u.date, row.c) }),
            version: row.p.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(purchases.id, row.p.id));
      }
    }
    await logActivity(db, user.coupleId, actorOf(req), 'expense.updated', 'expense', e.id, { name: u.description }, onlyFor(u));
    changed(user);
    return { ok: true, version: u.version };
  });

  app.delete<{ Params: { id: string } }>('/api/expenses/:id', async (req) => {
    const user = requireUser(req);
    const e = await load(user, req.params.id);
    await db.update(expenses).set({ deletedAt: new Date() }).where(eq(expenses.id, e.id));
    if (e.purchaseId) await db.update(purchases).set({ deletedAt: new Date() }).where(eq(purchases.id, e.purchaseId));
    await logActivity(db, user.coupleId, actorOf(req), 'expense.deleted', 'expense', e.id, { name: e.description }, onlyFor(e));
    changed(user);
    return { ok: true };
  });
}

/** Para as fotos das notinhas: a pessoa pode ver este gasto? */
export async function expenseVisible(db: Db, user: SessionUser, id: string) {
  const [e] = await db.select().from(expenses).where(eq(expenses.id, id));
  return e && !e.deletedAt && canSee(e, user) ? e : null;
}
