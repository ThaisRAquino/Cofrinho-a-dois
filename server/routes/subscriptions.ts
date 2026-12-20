import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, eq, inArray, or } from 'drizzle-orm';
import { bills, cards, subscriptionMonths, subscriptions } from '../db/schema';
import type { Db } from '../db/client';
import { requireUser, type SessionUser } from '../auth/sessions';
import { actorOf } from '../auth/apiKeys';
import { badRequest, conflict, notFound } from '../errors';
import { logActivity } from '../lib/activity';
import { assertOwner, assertVisible, canSee, CATEGORIAS, FORMAS_PAGAMENTO, onlyFor, patchOf } from '../lib/items';
import { addMonths, dueDateIn, MONTH_RE, monthDiff, spMonth, spToday } from '../lib/time';

type Sub = typeof subscriptions.$inferSelect;
type SubMonth = typeof subscriptionMonths.$inferSelect;

const cents = z.number().int('Valor inválido.').min(1, 'Informe o valor.').max(100_000_000, 'Valor alto demais.');
const subInput = z.object({
  name: z.string().trim().min(1, 'Dê um nome (ex.: Netflix).').max(60, 'Até 60 letras.'),
  amountCents: cents,
  chargeDay: z.number().int().min(1, 'Dia de 1 a 31.').max(31, 'Dia de 1 a 31.'),
  paymentMethod: z.enum(FORMAS_PAGAMENTO).default('credito'),
  cardId: z.uuid('Cartão inválido.').nullable().optional(),
  category: z.enum(CATEGORIAS).default('assinaturas'),
  shared: z.boolean().default(false),
  remindDaysBefore: z.number().int().min(0).max(15).default(2),
  startMonth: z.string().regex(MONTH_RE).optional(),
});

/** A assinatura é cobrada neste mês? Valor do mês (com ajuste, se houver). */
export function chargeIn(s: Sub, month: string, overrides: SubMonth[] = []) {
  if (monthDiff(s.startMonth, month) < 0) return null;
  if (s.endMonth && monthDiff(month, s.endMonth) < 0) return null;
  if (s.status === 'pausada' && s.pausedFrom && monthDiff(s.pausedFrom, month) >= 0) return null;
  const o = overrides.find((x) => x.subscriptionId === s.id && x.month === month);
  if (o?.skipped) return null;
  return { month, date: dueDateIn(month, s.chargeDay), amountCents: o?.amountCents ?? s.amountCents, adjusted: o?.amountCents != null };
}

export async function visibleSubscriptions(db: Db, user: SessionUser) {
  const subs = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.coupleId, user.coupleId), or(eq(subscriptions.ownerId, user.id), eq(subscriptions.shared, true))));
  const overrides = subs.length
    ? await db
        .select()
        .from(subscriptionMonths)
        .where(
          inArray(
            subscriptionMonths.subscriptionId,
            subs.map((s) => s.id),
          ),
        )
    : [];
  return { subs, overrides };
}

/** Cobranças das assinaturas entre duas datas (AAAA-MM-DD), uma por mês. */
export function chargesBetween(subs: Sub[], overrides: SubMonth[], from: string, to: string) {
  const out: (NonNullable<ReturnType<typeof chargeIn>> & { sub: Sub })[] = [];
  for (let m = from.slice(0, 7); monthDiff(m, to.slice(0, 7)) >= 0; m = addMonths(m, 1)) {
    for (const s of subs) {
      const c = chargeIn(s, m, overrides);
      if (c && c.date >= from && c.date <= to) out.push({ ...c, sub: s });
    }
  }
  return out;
}

export async function subscriptionRoutes(app: FastifyInstance) {
  const { db, hub } = app.deps;
  const changed = (user: SessionUser) => {
    hub.publish(user.coupleId, { type: 'subscriptions.changed', by: user.id });
  };

  async function load(user: SessionUser, id: string) {
    if (!z.uuid().safeParse(id).success) throw notFound('Assinatura não encontrada.');
    const [s] = await db.select().from(subscriptions).where(eq(subscriptions.id, id));
    if (!s || s.coupleId !== user.coupleId) throw notFound('Assinatura não encontrada.');
    return assertVisible(s, user, 'Assinatura');
  }
  async function checkCard(user: SessionUser, method: string, cardId: string | null | undefined) {
    if (method !== 'credito') return null;
    if (!cardId) throw badRequest('cardId: escolha o cartão onde a assinatura é cobrada.');
    const [c] = await db.select().from(cards).where(eq(cards.id, cardId));
    if (!canSee(c, user)) throw badRequest('cardId: cartão não encontrado.');
    return cardId;
  }

  function view(s: Sub, overrides: SubMonth[], month: string, cardName: string | null) {
    const c = chargeIn(s, month, overrides);
    // Próxima cobrança: este mês se ainda não passou, senão o próximo em que ela cobra.
    let next: string | null = null;
    for (let k = 0; k < 24 && !next; k++) {
      const m = addMonths(spMonth(), k);
      const x = chargeIn(s, m, overrides);
      if (x && x.date >= spToday()) next = x.date;
    }
    return {
      id: s.id,
      name: s.name,
      amountCents: s.amountCents,
      chargeDay: s.chargeDay,
      paymentMethod: s.paymentMethod,
      cardId: s.cardId,
      cardName,
      category: s.category,
      ownerId: s.ownerId,
      shared: s.shared,
      status: s.status,
      startMonth: s.startMonth,
      endMonth: s.endMonth,
      remindDaysBefore: s.remindDaysBefore,
      month: c ? { month, amountCents: c.amountCents, date: c.date, adjusted: c.adjusted } : null,
      nextChargeDate: next,
      version: s.version,
    };
  }

  /** Lista com o valor do mês, próxima cobrança e totais por pessoa e por cartão. */
  app.get('/api/subscriptions', async (req) => {
    const user = requireUser(req);
    const q = z.object({ month: z.string().regex(MONTH_RE).optional() }).parse(req.query);
    const m = q.month ?? spMonth();
    const { subs, overrides } = await visibleSubscriptions(db, user);
    const cardList = await db.select().from(cards).where(eq(cards.coupleId, user.coupleId));
    const items = subs.map((s) => view(s, overrides, m, cardList.find((c) => c.id === s.cardId)?.name ?? null)).sort((a, b) => (a.status === b.status ? a.chargeDay - b.chargeDay : a.status === 'ativa' ? -1 : 1));
    const charged = items.filter((i) => i.month);
    const byPerson: Record<string, number> = {};
    const byCard: Record<string, { cardName: string; totalCents: number }> = {};
    for (const i of charged) {
      byPerson[i.ownerId] = (byPerson[i.ownerId] ?? 0) + i.month!.amountCents;
      if (i.cardId) byCard[i.cardId] = { cardName: i.cardName ?? '', totalCents: (byCard[i.cardId]?.totalCents ?? 0) + i.month!.amountCents };
    }
    return {
      month: m,
      items,
      totals: {
        totalCents: charged.reduce((s, i) => s + i.month!.amountCents, 0),
        creditCents: charged.filter((i) => i.paymentMethod === 'credito').reduce((s, i) => s + i.month!.amountCents, 0),
        byPerson,
        byCard,
        active: items.filter((i) => i.status === 'ativa').length,
      },
    };
  });

  app.post('/api/subscriptions', async (req, reply) => {
    const user = requireUser(req);
    const b = subInput.parse(req.body);
    const [s] = await db
      .insert(subscriptions)
      .values({
        coupleId: user.coupleId,
        ownerId: user.id,
        name: b.name,
        amountCents: b.amountCents,
        chargeDay: b.chargeDay,
        paymentMethod: b.paymentMethod,
        cardId: await checkCard(user, b.paymentMethod, b.cardId),
        category: b.category,
        shared: b.shared,
        remindDaysBefore: b.remindDaysBefore,
        startMonth: b.startMonth ?? spMonth(),
      })
      .returning();
    await logActivity(db, user.coupleId, actorOf(req), 'subscription.created', 'subscription', s.id, { name: s.name, amountCents: s.amountCents }, onlyFor(s));
    changed(user);
    return reply.code(201).send(view(s, [], spMonth(), null));
  });

  /** Muda a assinatura (vale para os próximos meses). Para mudar só um mês, use /months/:month. */
  app.patch<{ Params: { id: string } }>('/api/subscriptions/:id', async (req) => {
    const user = requireUser(req);
    const s = await load(user, req.params.id);
    const b = patchOf(subInput).extend({ version: z.number().int() }).parse(req.body);
    if (b.shared !== undefined && b.shared !== s.shared) assertOwner(s, user);
    const method = b.paymentMethod ?? s.paymentMethod;
    const cardId = b.cardId !== undefined || b.paymentMethod !== undefined ? await checkCard(user, method, b.cardId ?? s.cardId) : undefined;
    const [u] = await db
      .update(subscriptions)
      .set({
        ...(b.name !== undefined && { name: b.name }),
        ...(b.amountCents !== undefined && { amountCents: b.amountCents }),
        ...(b.chargeDay !== undefined && { chargeDay: b.chargeDay }),
        ...(b.paymentMethod !== undefined && { paymentMethod: b.paymentMethod }),
        ...(cardId !== undefined && { cardId }),
        ...(b.category !== undefined && { category: b.category }),
        ...(b.shared !== undefined && { shared: b.shared }),
        ...(b.remindDaysBefore !== undefined && { remindDaysBefore: b.remindDaysBefore }),
        version: b.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(subscriptions.id, s.id), eq(subscriptions.version, b.version)))
      .returning();
    if (!u) throw conflict('stale', 'Essa assinatura foi alterada em outro aparelho. Atualizamos a tela.');
    await logActivity(db, user.coupleId, actorOf(req), 'subscription.updated', 'subscription', s.id, { name: u.name }, onlyFor(u));
    changed(user);
    return { ok: true, version: u.version };
  });

  /** Valor diferente só neste mês (não muda os próximos). amountCents null volta ao valor normal. */
  app.put<{ Params: { id: string; month: string } }>('/api/subscriptions/:id/months/:month', async (req) => {
    const user = requireUser(req);
    const s = await load(user, req.params.id);
    if (!MONTH_RE.test(req.params.month)) throw badRequest('Mês inválido.');
    const b = z.object({ amountCents: cents.nullable() }).parse(req.body);
    await db
      .insert(subscriptionMonths)
      .values({ subscriptionId: s.id, month: req.params.month, amountCents: b.amountCents })
      .onConflictDoUpdate({ target: [subscriptionMonths.subscriptionId, subscriptionMonths.month], set: { amountCents: b.amountCents } });
    await logActivity(db, user.coupleId, actorOf(req), 'subscription.month_adjusted', 'subscription', s.id, { name: s.name, month: req.params.month, amountCents: b.amountCents }, onlyFor(s));
    changed(user);
    return { ok: true };
  });

  /** Pausar (a partir do mês que vem, ou deste se ainda não cobrou), voltar ou cancelar. Nada do histórico é apagado. */
  app.post<{ Params: { id: string; action: string } }>('/api/subscriptions/:id/:action', async (req) => {
    const user = requireUser(req);
    const s = await load(user, req.params.id);
    const action = z.enum(['pause', 'resume', 'cancel']).parse(req.params.action);
    const cur = spMonth();
    const chargedThisMonth = !!chargeIn(s, cur) && dueDateIn(cur, s.chargeDay) <= spToday();
    const from = chargedThisMonth ? addMonths(cur, 1) : cur;
    let set: Partial<Sub> = {};
    if (action === 'pause') {
      if (s.status !== 'ativa') throw badRequest('Só dá para pausar uma assinatura ativa.');
      set = { status: 'pausada', pausedFrom: from };
    } else if (action === 'resume') {
      if (s.status !== 'pausada') throw badRequest('Essa assinatura não está pausada.');
      // Os meses em que ficou pausada continuam sem cobrança no histórico.
      for (let m = s.pausedFrom ?? cur; monthDiff(m, cur) > 0; m = addMonths(m, 1)) {
        await db
          .insert(subscriptionMonths)
          .values({ subscriptionId: s.id, month: m, skipped: true })
          .onConflictDoUpdate({ target: [subscriptionMonths.subscriptionId, subscriptionMonths.month], set: { skipped: true } });
      }
      set = { status: 'ativa', pausedFrom: null };
    } else {
      if (s.status === 'cancelada') throw badRequest('Essa assinatura já foi cancelada.');
      set = { status: 'cancelada', endMonth: addMonths(from, -1), pausedFrom: null };
    }
    const [u] = await db
      .update(subscriptions)
      .set({ ...set, version: s.version + 1, updatedAt: new Date() })
      .where(eq(subscriptions.id, s.id))
      .returning();
    await logActivity(db, user.coupleId, actorOf(req), `subscription.${action}`, 'subscription', s.id, { name: s.name }, onlyFor(s));
    changed(user);
    return { ok: true, status: u.status, endMonth: u.endMonth, pausedFrom: u.pausedFrom };
  });

  /**
   * Conta fixa que é assinatura (ex.: Claude): vira assinatura a partir do mês que vem.
   * A conta continua no histórico até este mês (o que já foi pago não muda), então nada conta em dobro.
   */
  app.post<{ Params: { id: string } }>('/api/bills/:id/to-subscription', async (req, reply) => {
    const user = requireUser(req);
    if (!z.uuid().safeParse(req.params.id).success) throw notFound('Conta não encontrada.');
    const [b] = await db.select().from(bills).where(eq(bills.id, req.params.id));
    if (!b || b.coupleId !== user.coupleId || b.archivedAt) throw notFound('Conta não encontrada.');
    assertVisible(b, user, 'Conta');
    const body = z.object({ paymentMethod: z.enum(FORMAS_PAGAMENTO).default('credito'), cardId: z.uuid().nullable().optional(), chargeDay: z.number().int().min(1).max(31).optional() }).parse(req.body ?? {});
    const cur = spMonth();
    const [s] = await db
      .insert(subscriptions)
      .values({
        coupleId: user.coupleId,
        ownerId: b.ownerId,
        name: b.name,
        amountCents: b.amountCents,
        chargeDay: body.chargeDay ?? b.dueDay,
        paymentMethod: body.paymentMethod,
        cardId: await checkCard(user, body.paymentMethod, body.cardId),
        category: b.category === 'outros' ? 'assinaturas' : b.category,
        shared: b.shared,
        remindDaysBefore: b.remindDaysBefore,
        startMonth: addMonths(cur, 1),
      })
      .returning();
    await db
      .update(bills)
      .set({ endMonth: cur, version: b.version + 1, updatedAt: new Date() })
      .where(eq(bills.id, b.id));
    await logActivity(db, user.coupleId, actorOf(req), 'subscription.created', 'subscription', s.id, { name: s.name, fromBill: b.id }, onlyFor(s));
    changed(user);
    hub.publish(user.coupleId, { type: 'bills.changed', by: user.id });
    return reply.code(201).send(view(s, [], addMonths(cur, 1), null));
  });
}
