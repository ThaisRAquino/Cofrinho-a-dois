import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { events, expenses, shoppingItems, shoppingTrips } from '../db/schema';
import { requireUser, type SessionUser } from '../auth/sessions';
import { actorOf } from '../auth/apiKeys';
import { badRequest, conflict, notFound } from '../errors';
import { canSee } from '../lib/items';
import { comQuem, quem } from '../lib/assistantInput';
import { ganharMoedas, reagir } from '../lib/moedas';
import { logActivity } from '../lib/activity';
import { DATE_RE, spToday } from '../lib/time';
import { eventDay, loadEvent, markDone } from './agenda';

const name = z.string().trim().min(1, 'Escreva o item.').max(60, 'Até 60 letras.');
const qty = z
  .string()
  .trim()
  .max(20, 'Quantidade com até 20 letras.')
  .nullable()
  .transform((s) => s || null);
const where = { eventId: z.uuid().nullable().default(null), day: z.string().regex(DATE_RE, 'Data inválida.').optional() };

type Tx = Pick<Db, 'select' | 'update'>;
type Trip = typeof shoppingTrips.$inferSelect;

/** Liga a compra a um gasto. Só um por compra; se o gasto antigo foi excluído, pode lançar de novo. */
export async function claimTrip(tx: Tx, user: SessionUser, tripId: string, expenseId: string) {
  // "for update": dois celulares lançando ao mesmo tempo, vale o primeiro.
  const [t] = await tx
    .select()
    .from(shoppingTrips)
    .where(and(eq(shoppingTrips.id, tripId), eq(shoppingTrips.coupleId, user.coupleId)))
    .for('update');
  if (!t) throw notFound('Compra não encontrada.');
  if (t.eventId) await assertEventVisible(tx, user, t.eventId);
  if (t.expenseId) {
    const [e] = await tx.select({ deletedAt: expenses.deletedAt }).from(expenses).where(eq(expenses.id, t.expenseId));
    if (e && !e.deletedAt) throw conflict('already_launched', 'O valor desta compra já foi lançado em Gastos.');
  }
  await tx.update(shoppingTrips).set({ expenseId, dismissed: false }).where(eq(shoppingTrips.id, t.id));
}

/** Compra de um compromisso "só eu vejo" não existe para o outro (mesmo depois de apagado). */
async function assertEventVisible(tx: Pick<Db, 'select'>, user: SessionUser, eventId: string) {
  const [e] = await tx.select({ private: events.private, ownerId: events.ownerId }).from(events).where(eq(events.id, eventId));
  if (e?.private && e.ownerId !== user.id) throw notFound('Compra não encontrada.');
}

/** Lista de compras: a fixa "Compras da casa" e a de cada compromisso. Tudo é do casal. */
export async function shoppingRoutes(app: FastifyInstance) {
  const { db, hub } = app.deps;
  const changed = (u: SessionUser) => hub.publish(u.coupleId, { type: 'shopping.changed', by: u.id });
  const visible = (u: SessionUser) => or(isNull(events.id), eq(events.private, false), eq(events.ownerId, u.id));

  /** No app a lista muda toda hora e não vai para o histórico; o que o assistente faz sempre vai. */
  async function logAssistant(req: Parameters<typeof actorOf>[0], u: SessionUser, action: string, i: { id: string; name: string; eventId: string | null }) {
    if (!req.apiKeyId) return;
    const e = i.eventId ? await loadEvent(db, u, i.eventId) : null;
    await logActivity(db, u.coupleId, actorOf(req), action, 'shopping', i.id, { name: i.name }, e?.private ? e.ownerId : null);
  }

  async function load(user: SessionUser, id: string) {
    if (!z.uuid().safeParse(id).success) throw notFound('Item não encontrado.');
    const [r] = await db
      .select({ i: shoppingItems })
      .from(shoppingItems)
      .leftJoin(events, eq(events.id, shoppingItems.eventId))
      .where(and(eq(shoppingItems.id, id), eq(shoppingItems.coupleId, user.coupleId), isNull(shoppingItems.deletedAt), visible(user)));
    if (!r) throw notFound('Esse item não está mais na lista.');
    if (r.i.tripId) throw conflict('stale', 'Esse item já saiu da lista: a compra foi concluída.');
    return r.i;
  }

  async function tripView(user: SessionUser, t: Trip, items: (typeof shoppingItems.$inferSelect)[]) {
    const [e] = t.expenseId ? await db.select().from(expenses).where(eq(expenses.id, t.expenseId)) : [];
    const launched = !!e && !e.deletedAt;
    return {
      id: t.id,
      date: t.date,
      eventId: t.eventId,
      closedBy: t.closedBy,
      dismissed: t.dismissed,
      launched,
      expenseId: launched && canSee(e, user) ? e.id : null,
      // O valor só aparece para quem pode ver o gasto.
      amountCents: launched && canSee(e, user) ? e.amountCents : null,
      items: items.filter((i) => i.tripId === t.id).map((i) => ({ id: i.id, name: i.name, qty: i.qty })),
    };
  }

  app.get('/api/shopping', async (req) => {
    const user = requireUser(req);
    const rows = await db
      .select({ i: shoppingItems, eventTitle: events.title })
      .from(shoppingItems)
      .leftJoin(events, eq(events.id, shoppingItems.eventId))
      .where(and(eq(shoppingItems.coupleId, user.coupleId), isNull(shoppingItems.deletedAt), isNull(shoppingItems.tripId), visible(user)))
      .orderBy(asc(shoppingItems.createdAt));
    const trips = (
      await db
        .select({ t: shoppingTrips, eventTitle: events.title, private: events.private })
        .from(shoppingTrips)
        .leftJoin(events, eq(events.id, shoppingTrips.eventId))
        .where(and(eq(shoppingTrips.coupleId, user.coupleId), visible(user)))
        .orderBy(desc(shoppingTrips.createdAt))
        .limit(10)
    ).map((r) => ({ ...r.t, eventTitle: r.eventTitle, private: !!r.private }));
    const bought = trips.length ? await db.select().from(shoppingItems).where(inArray(shoppingItems.tripId, trips.map((t) => t.id))) : [];
    return {
      items: rows.map(({ i, eventTitle }) => ({
        id: i.id,
        name: i.name,
        qty: i.qty,
        askedBy: i.askedBy,
        bought: i.boughtBy && i.boughtAt ? { by: i.boughtBy, at: i.boughtAt } : null,
        eventId: i.eventId,
        eventDate: i.eventDate,
        eventTitle,
        ...(req.apiKeyId && { quemPediu: quem(user, i.askedBy), bought: comQuem(user, i.boughtBy && i.boughtAt ? { by: i.boughtBy, at: i.boughtAt } : null) }),
      })),
      trips: await Promise.all(trips.map(async (t) => ({ ...(await tripView(user, t, bought)), eventTitle: t.eventTitle, private: t.private }))),
    };
  });

  app.post('/api/shopping', async (req, reply) => {
    const user = requireUser(req);
    const form = z.object({ name, qty: qty.default(null), ...where });
    const b = (req.apiKeyId ? form.strict() : form).parse(req.body);
    let eventDate: string | null = null;
    if (b.eventId) {
      const e = await loadEvent(db, user, b.eventId);
      eventDate = b.day ?? e.date;
      await eventDay(db, e, eventDate);
    }
    // Já está na mesma lista e ainda não foi comprado: não repete.
    const [same] = await db
      .select()
      .from(shoppingItems)
      .where(
        and(
          eq(shoppingItems.coupleId, user.coupleId),
          b.eventId ? and(eq(shoppingItems.eventId, b.eventId), eq(shoppingItems.eventDate, eventDate!)) : isNull(shoppingItems.eventId),
          sql`lower(${shoppingItems.name}) = lower(${b.name})`,
          isNull(shoppingItems.boughtBy),
          isNull(shoppingItems.tripId),
          isNull(shoppingItems.deletedAt),
        ),
      );
    if (same) return { id: same.id, already: true, ...(req.apiKeyId && { name: same.name, qty: same.qty, jaExistia: true }) };
    const [i] = await db.insert(shoppingItems).values({ coupleId: user.coupleId, eventId: b.eventId, eventDate, name: b.name, qty: b.qty, askedBy: user.id }).returning();
    await logAssistant(req, user, 'shopping.added', i);
    changed(user);
    return reply.code(201).send({ id: i.id, already: false, ...(req.apiKeyId && { name: i.name, qty: i.qty, jaExistia: false }) });
  });

  app.patch<{ Params: { id: string } }>('/api/shopping/:id', async (req) => {
    const user = requireUser(req);
    const i = await load(user, req.params.id);
    const form = z.object({ name: name.optional(), qty: qty.optional(), bought: z.boolean().optional() });
    const b = (req.apiKeyId ? form.strict() : form).parse(req.body);
    const buy = b.bought === true && !i.boughtBy ? { boughtBy: user.id, boughtAt: new Date() } : b.bought === false ? { boughtBy: null, boughtAt: null } : {};
    const set = { ...(b.name !== undefined && { name: b.name }), ...(b.qty !== undefined && { qty: b.qty }), ...buy };
    if (Object.keys(set).length) {
      const [u] = await db.update(shoppingItems).set(set).where(and(eq(shoppingItems.id, i.id), isNull(shoppingItems.tripId))).returning();
      if (!u) throw conflict('stale', 'Esse item já saiu da lista: a compra foi concluída.');
      await logAssistant(req, user, buy.boughtBy ? 'shopping.bought' : 'boughtBy' in buy && i.boughtBy ? 'shopping.unbought' : 'shopping.updated', u);
      changed(user);
    }
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/shopping/:id', async (req) => {
    const user = requireUser(req);
    const i = await load(user, req.params.id);
    await db.update(shoppingItems).set({ deletedAt: new Date() }).where(and(eq(shoppingItems.id, i.id), isNull(shoppingItems.tripId)));
    changed(user);
    return { ok: true };
  });

  /**
   * Conclui a compra: os itens riscados saem da lista e o que faltou fica.
   * Num compromisso, também marca o dia como feito, e o que faltou volta para "Compras da casa".
   */
  app.post('/api/shopping/finish', async (req) => {
    const user = requireUser(req);
    const b = z.object(where).parse(req.body ?? {});
    const e = b.eventId ? await loadEvent(db, user, b.eventId) : null;
    const day = e ? (b.day ?? e.date) : null;
    const done = e && day ? await markDone(db, user, e, day) : null;
    const { trip, items, fresh } = await db.transaction(async (tx) => {
      const here = and(
        eq(shoppingItems.coupleId, user.coupleId),
        isNull(shoppingItems.deletedAt),
        isNull(shoppingItems.tripId),
        e && day ? and(eq(shoppingItems.eventId, e.id), eq(shoppingItems.eventDate, day)) : isNull(shoppingItems.eventId),
      );
      const got = await tx.select().from(shoppingItems).where(and(here, isNotNull(shoppingItems.boughtBy))).for('update');
      if (!e && !got.length) throw badRequest('Risque primeiro o que vocês compraram.');
      const [created] = await tx.insert(shoppingTrips).values({ coupleId: user.coupleId, eventId: e?.id ?? null, eventDate: day, date: spToday(), closedBy: user.id }).onConflictDoNothing().returning();
      // O mesmo compromisso concluído de novo continua sendo a mesma compra.
      const trip = created ?? (await tx.select().from(shoppingTrips).where(and(eq(shoppingTrips.eventId, e!.id), eq(shoppingTrips.eventDate, day!))))[0];
      if (got.length) await tx.update(shoppingItems).set({ tripId: trip.id }).where(inArray(shoppingItems.id, got.map((i) => i.id)));
      if (e && !e.private) await tx.update(shoppingItems).set({ eventId: null, eventDate: null }).where(and(here, isNull(shoppingItems.boughtBy)));
      return { trip, fresh: !!created, items: await tx.select().from(shoppingItems).where(eq(shoppingItems.tripId, trip.id)) };
    });
    if (fresh) await logActivity(db, user.coupleId, actorOf(req), 'shopping.finished', 'shopping', trip.id, { name: e?.title ?? 'Compras da casa' }, e?.private ? e.ownerId : null);
    const moedas = e ? (done?.moedas ?? 0) : await ganharMoedas(db, user, 'coinEvent', `compra:${trip.id}`);
    changed(user);
    if (!e?.private) reagir(hub, user, 'compra');
    if (e) hub.publish(user.coupleId, { type: 'agenda.changed', by: user.id });
    return { trip: { ...(await tripView(user, trip, items)), eventTitle: e?.title ?? null, private: !!e?.private }, done: done?.done ?? null, already: done?.already ?? false, moedas };
  });

  async function loadTrip(user: SessionUser, id: string) {
    if (!z.uuid().safeParse(id).success) throw notFound('Compra não encontrada.');
    const [t] = await db.select().from(shoppingTrips).where(and(eq(shoppingTrips.id, id), eq(shoppingTrips.coupleId, user.coupleId)));
    if (!t) throw notFound('Compra não encontrada.');
    if (t.eventId) await assertEventVisible(db, user, t.eventId);
    return t;
  }

  /** O valor já estava em Gastos: só liga os dois, sem lançar de novo. */
  app.post<{ Params: { id: string } }>('/api/shopping/trips/:id/link', async (req) => {
    const user = requireUser(req);
    const t = await loadTrip(user, req.params.id);
    const { expenseId } = z.object({ expenseId: z.uuid() }).parse(req.body);
    const [e] = await db.select().from(expenses).where(eq(expenses.id, expenseId));
    if (!e || e.deletedAt || !canSee(e, user)) throw notFound('Gasto não encontrado.');
    const [used] = await db.select({ id: shoppingTrips.id }).from(shoppingTrips).where(eq(shoppingTrips.expenseId, e.id));
    if (used && used.id !== t.id) throw conflict('already_linked', 'Esse gasto já é de outra compra.');
    if (!used) await db.transaction((tx) => claimTrip(tx, user, t.id, e.id));
    changed(user);
    return { ok: true };
  });

  /** "Não precisa lançar": para de oferecer. */
  app.post<{ Params: { id: string } }>('/api/shopping/trips/:id/dismiss', async (req) => {
    const user = requireUser(req);
    const t = await loadTrip(user, req.params.id);
    await db.update(shoppingTrips).set({ dismissed: true }).where(eq(shoppingTrips.id, t.id));
    changed(user);
    return { ok: true };
  });
}
