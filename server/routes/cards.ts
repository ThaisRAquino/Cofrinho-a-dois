import type { FastifyInstance, FastifyRequest } from 'fastify';
import { importList, importSummary, itemError } from '../lib/importing';
import { normCard, normPurchase, resolveOwner, sameText } from '../lib/assistantInput';
import { isLinked, notifyFinishedParcels, syncBillsFromInvoice } from '../lib/links';
import { ensureMonths, visibleBills } from './bills';
import { notifyPartner } from '../lib/push';
import { brl } from '../lib/money';
import { z } from 'zod';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { bills, cardInvoices, cards, expenses, purchases } from '../db/schema';
import type { Db } from '../db/client';
import { requireUser, type SessionUser } from '../auth/sessions';
import { actorOf } from '../auth/apiKeys';
import { AppError, badRequest, conflict, notFound } from '../errors';
import { logActivity } from '../lib/activity';
import { assertOwner, assertVisible, canSee, CATEGORIAS, onlyFor, patchOf } from '../lib/items';
import { forecast } from '../lib/forecast';
import { chargesBetween, visibleSubscriptions } from './subscriptions';
import { effectiveLastMonth, invoiceMonthFor, parcelIn, purchaseProgress } from '../lib/finance';
import { addMonths, DATE_RE, dueDateIn, MONTH_RE, monthDiff, spMonth, spToday } from '../lib/time';

type Card = typeof cards.$inferSelect;
type Purchase = typeof purchases.$inferSelect;

const cents = z.number().int('Valor inválido.').min(1, 'Informe o valor.').max(100_000_000, 'Valor alto demais.');
const day = z.number().int().min(1, 'Dia de 1 a 31.').max(31, 'Dia de 1 a 31.');

/** Carnê e boleto não têm fechamento de fatura. */
export const semFatura = (k: string) => k === 'carne' || k === 'boleto';
export const KINDS = ['cartao', 'carne', 'boleto', 'terceiro'] as const;
const cardInput = z.object({
  name: z.string().trim().min(1, 'Dê um nome.').max(40, 'Nome com até 40 letras.'),
  kind: z.enum(KINDS).default('cartao'),
  /** Carnê/boleto não tem fechamento: se não vier, usa o dia do vencimento. */
  closingDay: day.optional(),
  dueDay: day,
  limitCents: z.number().int().min(0).max(100_000_000).nullable().optional(),
  shared: z.boolean().default(false),
  remindDaysBefore: z.number().int().min(0).max(15).default(3),
});

export function visibleCards(db: Db, user: SessionUser) {
  return db
    .select()
    .from(cards)
    .where(and(eq(cards.coupleId, user.coupleId), or(eq(cards.ownerId, user.id), eq(cards.shared, true))));
}

/** Compras ativas dos cartões que a pessoa vê. */
export async function visiblePurchases(db: Db, user: SessionUser, cardList?: Card[]) {
  const list = cardList ?? (await visibleCards(db, user));
  if (!list.length) return { cards: list, purchases: [] as Purchase[] };
  const ps = await db
    .select()
    .from(purchases)
    .where(and(inArray(purchases.cardId, list.map((c) => c.id)), isNull(purchases.deletedAt)));
  return { cards: list, purchases: ps };
}

/** Faturas de um mês: total por cartão (soma das parcelas que caem nele) e se já foi paga. */
export async function invoicesFor(db: Db, cardList: Card[], ps: Purchase[], month: string) {
  const paid = cardList.length
    ? await db
        .select()
        .from(cardInvoices)
        .where(and(eq(cardInvoices.month, month), inArray(cardInvoices.cardId, cardList.map((c) => c.id))))
    : [];
  return cardList
    .map((c) => {
      const items = ps
        .filter((p) => p.cardId === c.id)
        .map((p) => ({ p, parcel: parcelIn(p, month) }))
        .filter((x) => x.parcel)
        .map(({ p, parcel }) => ({
          purchaseId: p.id,
          description: p.description,
          category: p.category,
          number: parcel!.number,
          of: p.installments,
          amountCents: parcel!.amountCents,
        }));
      const inv = paid.find((x) => x.cardId === c.id);
      const totalCents = items.reduce((s, i) => s + i.amountCents, 0);
      return {
        cardId: c.id,
        cardName: c.name,
        kind: c.kind,
        ownerId: c.ownerId,
        shared: c.shared,
        archived: !!c.archivedAt,
        month,
        dueDate: dueDateIn(month, c.dueDay),
        totalCents,
        paidAt: inv?.paidAt ?? null,
        paidBy: inv?.paidBy ?? null,
        paidAmountCents: inv?.paidAmountCents ?? null,
        items: items.sort((a, b) => b.amountCents - a.amountCents),
      };
    })
    .filter((i) => i.totalCents > 0 || !i.archived);
}

/** Faturas/parcelas de carnê já pagas: conjunto "cartão:mês". */
export async function paidInvoiceSet(db: Db, cardIds: string[]) {
  if (!cardIds.length) return new Set<string>();
  const rows = await db.select().from(cardInvoices).where(inArray(cardInvoices.cardId, cardIds));
  return new Set(rows.filter((r) => r.paidAt).map((r) => `${r.cardId}:${r.month}`));
}

export function purchaseView(p: Purchase, month = spMonth(), paid?: Set<string>) {
  const last = effectiveLastMonth(p);
  const cur = parcelIn(p, month);
  const prog = purchaseProgress(p, paid, spMonth());
  return {
    id: p.id,
    cardId: p.cardId,
    ownerId: p.ownerId,
    description: p.description,
    category: p.category,
    totalCents: p.totalCents,
    installments: p.installments,
    firstMonth: p.firstMonth,
    lastMonth: last,
    purchaseDate: p.purchaseDate,
    currentNumber: cur?.number ?? null,
    currentAmountCents: cur?.amountCents ?? null,
    currentPaid: !!cur && (monthDiff(month, spMonth()) > 0 || !!paid?.has(`${p.cardId}:${month}`)),
    paidInstallments: prog.paidCount,
    monthsLeft: prog.left, // parcelas que ainda faltam pagar
    remainingCents: prog.remainingCents,
    prepaid: p.prepaid,
    finished: prog.left === 0,
    version: p.version,
  };
}

export async function cardRoutes(app: FastifyInstance) {
  const { db, hub } = app.deps;
  const changed = (user: SessionUser) => hub.publish(user.coupleId, { type: 'cards.changed', by: user.id });

  async function loadCard(user: SessionUser, id: string) {
    if (!z.uuid().safeParse(id).success) throw notFound('Cartão não encontrado.');
    const [c] = await db.select().from(cards).where(eq(cards.id, id));
    return assertVisible(c, user, 'Cartão') as Card;
  }
  async function loadPurchase(user: SessionUser, id: string) {
    if (!z.uuid().safeParse(id).success) throw notFound('Compra não encontrada.');
    const [row] = await db.select({ p: purchases, c: cards }).from(purchases).innerJoin(cards, eq(cards.id, purchases.cardId)).where(eq(purchases.id, id));
    if (!row || row.p.deletedAt || !canSee(row.c, user)) throw notFound('Compra não encontrada.');
    return row;
  }

  /** Cartões com a fatura do mês. */
  app.get('/api/cards', async (req) => {
    const user = requireUser(req);
    const q = z.object({ month: z.string().regex(MONTH_RE).optional() }).parse(req.query);
    const m = q.month ?? spMonth();
    const { cards: list, purchases: ps } = await visiblePurchases(db, user);
    const paid = await paidInvoiceSet(db, list.map((c) => c.id));
    const myBills = (await visibleBills(db, user)).filter((b) => !b.archivedAt);
    const linkedName = (c: Card) => myBills.find((b) => isLinked(b, c))?.name ?? null;
    const invoices = (await invoicesFor(db, list, ps, m)).map((i) => ({ ...i, linkedBill: linkedName(list.find((c) => c.id === i.cardId)!) }));
    return {
      month: m,
      cards: list.map((c) => ({
        linkedBill: linkedName(c),
        id: c.id,
        name: c.name,
        kind: c.kind,
        closingDay: c.closingDay,
        dueDay: c.dueDay,
        limitCents: c.limitCents,
        ownerId: c.ownerId,
        shared: c.shared,
        remindDaysBefore: c.remindDaysBefore,
        notifyClosing: c.notifyClosing,
        archived: !!c.archivedAt,
        version: c.version,
        // Limite comprometido: tudo que ainda falta pagar, desta fatura em diante.
        usedCents: ps.filter((p) => p.cardId === c.id).reduce((s, p) => s + purchaseProgress(p, paid, spMonth()).remainingCents, 0),
      })),
      invoices,
      totalCents: invoices.reduce((s, i) => s + i.totalCents, 0),
    };
  });

  async function createCard(req: FastifyRequest, raw: unknown) {
    const user = requireUser(req);
    const fromAssistant = !!req.apiKeyId;
    let input = raw;
    let ownerSpec: unknown;
    if (fromAssistant) ({ body: input, owner: ownerSpec } = normCard(raw));
    const b = cardInput.parse(input);
    const own = fromAssistant ? await resolveOwner(db, user, ownerSpec, b.shared) : { ownerId: user.id, shared: b.shared };
    if (fromAssistant) {
      const same = (await visibleCards(db, user)).find((c) => !c.archivedAt && sameText(c.name, b.name));
      if (same) return { card: same, jaExistia: true };
    }
    const [c] = await db
      .insert(cards)
      .values({
        coupleId: user.coupleId,
        ...b,
        ownerId: own.ownerId,
        shared: own.shared,
        closingDay: b.closingDay ?? b.dueDay,
        limitCents: b.limitCents ?? null,
        notifyClosing: (b.kind === 'cartao' || b.kind === 'terceiro') && b.closingDay !== undefined,
      })
      .returning();
    await logActivity(db, user.coupleId, actorOf(req), 'card.created', 'card', c.id, { name: c.name }, onlyFor(c));
    return { card: c, jaExistia: false };
  }
  const cardOut = (r: { card: Card; jaExistia: boolean }) => ({
    id: r.card.id,
    name: r.card.name,
    kind: r.card.kind,
    closingDay: r.card.closingDay,
    dueDay: r.card.dueDay,
    limitCents: r.card.limitCents,
    ownerId: r.card.ownerId,
    shared: r.card.shared,
    jaExistia: r.jaExistia,
  });

  app.post('/api/cards', async (req, reply) => {
    const r = await createCard(req, req.body);
    changed(requireUser(req));
    return reply.code(r.jaExistia ? 200 : 201).send(cardOut(r));
  });

  app.patch<{ Params: { id: string } }>('/api/cards/:id', async (req) => {
    const user = requireUser(req);
    const c = await loadCard(user, req.params.id);
    const b = patchOf(cardInput).extend({ version: z.number().int() }).parse(req.body);
    if (b.shared !== undefined && b.shared !== c.shared) assertOwner(c, user);
    const [u] = await db
      .update(cards)
      .set({
        ...(b.name !== undefined && { name: b.name }),
        ...(b.kind !== undefined && { kind: b.kind }),
        ...(b.closingDay !== undefined && { closingDay: b.closingDay, notifyClosing: true }),
        ...(b.dueDay !== undefined && { dueDay: b.dueDay }),
        ...(b.limitCents !== undefined && { limitCents: b.limitCents }),
        ...(b.shared !== undefined && { shared: b.shared }),
        ...(b.remindDaysBefore !== undefined && { remindDaysBefore: b.remindDaysBefore }),
        version: b.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(cards.id, c.id), eq(cards.version, b.version)))
      .returning();
    if (!u) throw conflict('stale', 'Esse cartão foi alterado em outro aparelho. Atualizamos a tela.');
    // Gastos no crédito seguem a visibilidade do cartão.
    if (b.shared !== undefined) {
      const ps = await db.select({ id: purchases.id }).from(purchases).where(eq(purchases.cardId, c.id));
      if (ps.length) await db.update(expenses).set({ shared: u.shared }).where(inArray(expenses.purchaseId, ps.map((p) => p.id)));
    }
    await logActivity(db, user.coupleId, actorOf(req), 'card.updated', 'card', c.id, { name: u.name }, onlyFor(u));
    changed(user);
    return { ok: true, version: u.version };
  });

  app.delete<{ Params: { id: string } }>('/api/cards/:id', async (req) => {
    const user = requireUser(req);
    const c = await loadCard(user, req.params.id);
    assertOwner(c, user);
    if (!c.archivedAt) {
      await db.update(cards).set({ archivedAt: new Date(), version: c.version + 1 }).where(eq(cards.id, c.id));
      await logActivity(db, user.coupleId, actorOf(req), 'card.archived', 'card', c.id, { name: c.name }, onlyFor(c));
      changed(user);
    }
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/cards/:id/restore', async (req) => {
    const user = requireUser(req);
    const c = await loadCard(user, req.params.id);
    await db.update(cards).set({ archivedAt: null, version: c.version + 1 }).where(eq(cards.id, c.id));
    changed(user);
    return { ok: true };
  });

  app.post<{ Params: { id: string; month: string } }>('/api/cards/:id/invoices/:month/pay', async (req) => {
    const user = requireUser(req);
    const c = await loadCard(user, req.params.id);
    if (!MONTH_RE.test(req.params.month)) throw badRequest('Mês inválido.');
    const b = z.object({ paidAmountCents: z.number().int().min(0).optional(), paidAt: z.string().regex(DATE_RE).optional() }).parse(req.body ?? {});
    const { purchases: ps } = await visiblePurchases(db, user, [c]);
    const [inv] = await invoicesFor(db, [c], ps, req.params.month);
    const values = { paidAt: b.paidAt ?? spToday(), paidBy: user.id, paidAmountCents: b.paidAmountCents ?? inv?.totalCents ?? 0 };
    const rows = await db
      .insert(cardInvoices)
      .values({ cardId: c.id, month: req.params.month, ...values })
      .onConflictDoUpdate({ target: [cardInvoices.cardId, cardInvoices.month], set: values, setWhere: isNull(cardInvoices.paidAt) })
      .returning();
    if (rows.length) {
      // Conta fixa ligada (ex.: "Nubank" em Contas do mês) fica paga junto.
      await syncBillsFromInvoice(db, c, req.params.month, { paidAt: values.paidAt, paidBy: user.id, amountCents: values.paidAmountCents }, (l, m) => ensureMonths(db, l, m));
      hub.publish(user.coupleId, { type: 'bills.changed', by: user.id });
      void notifyFinishedParcels(db, app.deps.pusher, c, req.params.month, (e) => app.log.error(e));
      await logActivity(db, user.coupleId, actorOf(req), 'invoice.paid', 'card', c.id, { name: c.name, month: req.params.month, amountCents: values.paidAmountCents }, onlyFor(c));
      changed(user);
      if (c.shared) {
        notifyPartner(db, app.deps.pusher, user, 'invoice.paid', `${c.id}:${req.params.month}:${rows[0].id}:${Date.now()}`, {
          title: `${c.kind === 'carne' || c.kind === 'boleto' ? 'Parcela' : 'Fatura'} ${c.name} paga`,
          body: `${req.apiKeyId ? 'Assistente' : user.displayName} marcou como paga: ${brl(values.paidAmountCents)}.`,
          url: `/parcelas?mes=${req.params.month}`,
          tag: `fatura-paga-${c.id}-${req.params.month}`,
        }, (e) => app.log.error(e, 'falha no aviso de pagamento'));
      }
    }
    return { ok: true };
  });

  app.post<{ Params: { id: string; month: string } }>('/api/cards/:id/invoices/:month/unpay', async (req) => {
    const user = requireUser(req);
    const c = await loadCard(user, req.params.id);
    await db
      .update(cardInvoices)
      .set({ paidAt: null, paidBy: null, paidAmountCents: null })
      .where(and(eq(cardInvoices.cardId, c.id), eq(cardInvoices.month, req.params.month)));
    await syncBillsFromInvoice(db, c, req.params.month, null, (l, m) => ensureMonths(db, l, m));
    hub.publish(user.coupleId, { type: 'bills.changed', by: user.id });
    await logActivity(db, user.coupleId, actorOf(req), 'invoice.unpaid', 'card', c.id, { name: c.name, month: req.params.month }, onlyFor(c));
    changed(user);
    return { ok: true };
  });

  /** Todas as compras parceladas, com quantas parcelas faltam, e o mapa dos próximos 12 meses. */
  app.get('/api/purchases', async (req) => {
    const user = requireUser(req);
    const q = z.object({ month: z.string().regex(MONTH_RE, 'month: use AAAA-MM.').optional() }).parse(req.query);
    const m = q.month ?? spMonth();
    const { cards: list, purchases: ps } = await visiblePurchases(db, user);
    const paid = await paidInvoiceSet(db, list.map((c) => c.id));
    const items = ps.map((p) => purchaseView(p, m, paid)).sort((a, b) => a.lastMonth.localeCompare(b.lastMonth));
    const map = Array.from({ length: 12 }, (_, i) => {
      const mm = addMonths(m, i);
      const perCard = list.map((c) => ({
        cardId: c.id,
        totalCents: ps.filter((p) => p.cardId === c.id).reduce((s, p) => s + (parcelIn(p, mm)?.amountCents ?? 0), 0),
      }));
      return { month: mm, totalCents: perCard.reduce((s, x) => s + x.totalCents, 0), perCard, ending: ps.filter((p) => addMonths(p.firstMonth, p.installments - 1) === mm).length };
    });
    return { month: m, items, map };
  });

  const purchaseInput = z.object({
    cardId: z.uuid('Escolha o cartão.'),
    description: z.string().trim().min(1, 'Descreva a compra.').max(80, 'Até 80 letras.'),
    totalCents: cents.optional(),
    installmentCents: cents.optional(),
    installments: z.number().int().min(1).max(480, 'No máximo 480 parcelas.'),
    category: z.enum(CATEGORIAS).default('outros'),
    purchaseDate: z.string().regex(DATE_RE, 'Data inválida.').optional(),
    /** Para compras antigas: qual parcela cai na fatura deste mês (ex.: 4 de 10). */
    currentInstallment: z.number().int().min(1).optional(),
    /** Mês da fatura da 1ª parcela (AAAA-MM). Se vier, tem prioridade. */
    firstMonth: z.string().regex(MONTH_RE, 'use AAAA-MM.').optional(),
    /** Com currentInstallment: em qual fatura cai essa parcela (padrão: mês atual). */
    invoiceMonth: z.string().regex(MONTH_RE, 'use AAAA-MM.').optional(),
  });

  async function createPurchase(req: FastifyRequest, raw: unknown) {
    const user = requireUser(req);
    const fromAssistant = !!req.apiKeyId;
    const b = purchaseInput.parse(fromAssistant ? normPurchase(raw).body : raw);
    const [c] = await db.select().from(cards).where(eq(cards.id, b.cardId));
    if (!canSee(c, user)) throw new AppError(404, 'not_found', 'cardId: cartão não encontrado.', [{ field: 'cardId', message: 'cartão não encontrado.' }]);
    const card = c as Card;
    if (card.archivedAt) throw badRequest('cardId: esse cartão está arquivado.');
    const total = b.totalCents ?? (b.installmentCents ? b.installmentCents * b.installments : undefined);
    if (!total) throw badRequest('installmentAmountCents: informe o valor da parcela (ou totalCents).');
    if (b.currentInstallment && b.currentInstallment > b.installments) throw badRequest('currentInstallment: não pode passar do total de parcelas.');
    const firstMonth = b.firstMonth
      ? b.firstMonth
      : b.currentInstallment
        ? addMonths(b.invoiceMonth ?? spMonth(), -(b.currentInstallment - 1))
        : invoiceMonthFor(b.purchaseDate ?? spToday(), card.closingDay, card.dueDay);
    if (fromAssistant) {
      const { purchases: ps } = await visiblePurchases(db, user, [card]);
      const same = ps.find((p) => sameText(p.description, b.description) && p.totalCents === total && p.installments === b.installments && p.firstMonth === firstMonth);
      if (same) return { purchase: same, card, jaExistia: true };
    }
    const [p] = await db
      .insert(purchases)
      .values({
        coupleId: user.coupleId,
        cardId: card.id,
        ownerId: user.id,
        description: b.description,
        totalCents: total,
        installments: b.installments,
        firstMonth,
        category: b.category,
        purchaseDate: b.purchaseDate ?? (b.currentInstallment || b.firstMonth ? null : spToday()),
      })
      .returning();
    await logActivity(db, user.coupleId, actorOf(req), 'purchase.created', 'purchase', p.id, { name: p.description, amountCents: total, installments: p.installments }, onlyFor(card));
    return { purchase: p, card, jaExistia: false };
  }
  const purchaseOut = (r: { purchase: Purchase; card: Card; jaExistia: boolean }) => ({
    ...purchaseView(r.purchase),
    cardName: r.card.name,
    installmentAmountCents: Math.round(r.purchase.totalCents / r.purchase.installments),
    jaExistia: r.jaExistia,
  });

  app.post('/api/purchases', async (req, reply) => {
    const user = requireUser(req);
    const r = await createPurchase(req, req.body);
    changed(user);
    hub.publish(user.coupleId, { type: 'expenses.changed', by: user.id });
    return reply.code(r.jaExistia ? 200 : 201).send(purchaseOut(r));
  });

  app.post('/api/purchases/import', { bodyLimit: 512 * 1024 }, async (req) => {
    const user = requireUser(req);
    const items = importList(req.body);
    const results = [];
    for (let i = 0; i < items.length; i++) {
      try {
        const r = await createPurchase(req, items[i]);
        results.push({ index: i, ok: true, jaExistia: r.jaExistia, item: purchaseOut(r) });
      } catch (e) {
        results.push({ index: i, ok: false, ...itemError(e) });
      }
    }
    changed(user);
    hub.publish(user.coupleId, { type: 'expenses.changed', by: user.id });
    return importSummary(results);
  });

  /**
   * Cadastro único de parcelado (tela Parcelas).
   * - Cartão: só o nome do cartão (sem vencimento); as parcelas baixam quando a conta do cartão em Contas é paga.
   * - Carnê/boleto: com vencimento; cria também a conta fixa em Contas (ou liga na que já tem o mesmo nome).
   */
  const parceladoInput = z.object({
    kind: z.enum(['cartao', 'carne', 'boleto']),
    description: z.string().trim().min(1, 'Diga o que foi parcelado.').max(60, 'Até 60 letras.'),
    cardName: z.string().trim().max(40, 'Nome do cartão com até 40 letras.').optional(),
    installmentCents: cents,
    installments: z.number().int().min(1, 'Total de parcelas: de 1 em diante.').max(480, 'No máximo 480 parcelas.'),
    currentInstallment: z.number().int().min(1, 'Parcela atual: de 1 em diante.').default(1),
    dueDay: day.optional(),
    category: z.enum(CATEGORIAS).default('outros'),
    shared: z.boolean().default(false),
  });
  app.post('/api/parcelados', async (req, reply) => {
    const user = requireUser(req);
    const b = parceladoInput.parse(req.body);
    if (b.currentInstallment > b.installments) throw badRequest('currentInstallment: a parcela atual não pode passar do total.');
    const cur = spMonth();
    const firstMonth = addMonths(cur, -(b.currentInstallment - 1));
    const lastMonth = addMonths(firstMonth, b.installments - 1);
    const mine = (await visibleCards(db, user)).filter((c) => !c.archivedAt);
    let card: Card;
    let billId: string | null = null;
    if (b.kind === 'cartao') {
      if (!b.cardName) throw badRequest('cardName: diga em qual cartão (ex.: Nubank).');
      const found = mine.find((c) => (c.kind === 'cartao' || c.kind === 'terceiro') && sameText(c.name, b.cardName!));
      card =
        found ??
        (
          await db
            .insert(cards)
            .values({ coupleId: user.coupleId, name: b.cardName, kind: 'cartao', closingDay: 1, dueDay: 1, limitCents: null, ownerId: user.id, shared: b.shared, remindDaysBefore: 0 })
            .returning()
        )[0];
    } else {
      if (!b.dueDay) throw badRequest('dueDay: informe o dia do vencimento.');
      const name = b.description.slice(0, 40);
      const found = mine.find((c) => (c.kind === 'carne' || c.kind === 'boleto') && sameText(c.name, name));
      if (found) throw badRequest('description: já existe um carnê/boleto com esse nome. Use outro nome.');
      [card] = await db
        .insert(cards)
        .values({ coupleId: user.coupleId, name, kind: b.kind, closingDay: b.dueDay, dueDay: b.dueDay, limitCents: null, ownerId: user.id, shared: b.shared, remindDaysBefore: 2 })
        .returning();
      // Conta fixa em Contas: liga na que já existe com o mesmo nome, ou cria.
      const existing = (await visibleBills(db, user)).find((x) => !x.archivedAt && (sameText(x.name, b.description) || sameText(x.name, name)));
      if (existing) {
        await db.update(bills).set({ cardId: card.id, endMonth: existing.endMonth ?? lastMonth, updatedAt: new Date(), version: existing.version + 1 }).where(eq(bills.id, existing.id));
        billId = existing.id;
      } else {
        const [nb] = await db
          .insert(bills)
          .values({
            coupleId: user.coupleId,
            ownerId: user.id,
            createdBy: user.id,
            name: b.description,
            amountCents: b.installmentCents,
            dueDay: b.dueDay,
            category: b.category,
            paymentMethod: 'boleto',
            shared: b.shared,
            remindDaysBefore: 2,
            startMonth: cur,
            endMonth: lastMonth,
            cardId: card.id,
          })
          .returning();
        billId = nb.id;
      }
    }
    const [p] = await db
      .insert(purchases)
      .values({
        coupleId: user.coupleId,
        cardId: card.id,
        ownerId: user.id,
        description: b.description,
        totalCents: b.installmentCents * b.installments,
        installments: b.installments,
        firstMonth,
        category: b.category,
        purchaseDate: null,
      })
      .returning();
    await logActivity(db, user.coupleId, actorOf(req), 'purchase.created', 'purchase', p.id, { name: p.description, amountCents: p.totalCents, installments: p.installments }, onlyFor(card));
    changed(user);
    hub.publish(user.coupleId, { type: 'bills.changed', by: user.id });
    return reply.code(201).send({ ...purchaseView(p), cardName: card.name, kind: card.kind, billId });
  });

  app.patch<{ Params: { id: string } }>('/api/purchases/:id', async (req) => {
    const user = requireUser(req);
    const { p, c } = await loadPurchase(user, req.params.id);
    const b = z
      .object({
        description: z.string().trim().min(1, 'Diga o que foi parcelado.').max(80).optional(),
        totalCents: cents.optional(),
        installmentCents: cents.optional(),
        installments: z.number().int().min(1).max(480, 'No máximo 480 parcelas.').optional(),
        /** Em qual parcela está neste mês (recalcula o início). */
        currentInstallment: z.number().int().min(1).optional(),
        /** Cartão: muda para outro cartão pelo nome (cria se não existir). */
        cardName: z.string().trim().min(1).max(40).optional(),
        category: z.enum(CATEGORIAS).optional(),
        firstMonth: z.string().regex(MONTH_RE).optional(),
        version: z.number().int(),
      })
      .parse(req.body);
    const installments = b.installments ?? p.installments;
    if (b.currentInstallment && b.currentInstallment > installments) throw badRequest('currentInstallment: a parcela atual não pode passar do total.');
    const perParcel = b.installmentCents ?? Math.round(p.totalCents / p.installments);
    const totalCents = b.totalCents ?? (b.installmentCents !== undefined || b.installments !== undefined ? perParcel * installments : undefined);
    const firstMonth = b.firstMonth ?? (b.currentInstallment ? addMonths(spMonth(), -(b.currentInstallment - 1)) : undefined);
    let cardId: string | undefined;
    if (b.cardName && !semFatura(c.kind) && !sameText(b.cardName, c.name)) {
      const mine = (await visibleCards(db, user)).filter((x) => !x.archivedAt && !semFatura(x.kind));
      const found = mine.find((x) => sameText(x.name, b.cardName!));
      cardId =
        found?.id ??
        (
          await db
            .insert(cards)
            .values({ coupleId: user.coupleId, name: b.cardName, kind: 'cartao', closingDay: 1, dueDay: 1, limitCents: null, ownerId: user.id, shared: c.shared, remindDaysBefore: 0 })
            .returning()
        )[0].id;
    }
    const [u] = await db
      .update(purchases)
      .set({
        ...(b.description !== undefined && { description: b.description }),
        ...(totalCents !== undefined && { totalCents }),
        ...(b.installments !== undefined && { installments: b.installments }),
        ...(b.category !== undefined && { category: b.category }),
        ...(firstMonth !== undefined && { firstMonth }),
        ...(cardId && { cardId }),
        version: b.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(purchases.id, p.id), eq(purchases.version, b.version)))
      .returning();
    if (!u) throw conflict('stale', 'Essa compra foi alterada em outro aparelho. Atualizamos a tela.');
    // Carnê/boleto com um só parcelamento: o nome do carnê acompanha o novo nome.
    if (b.description !== undefined && semFatura(c.kind)) {
      const outros = await db.select({ id: purchases.id }).from(purchases).where(and(eq(purchases.cardId, c.id), isNull(purchases.deletedAt)));
      if (outros.length === 1) {
        // Conta ligada só pelo nome: fixa a ligação antes de renomear, para não perder.
        for (const bill of await visibleBills(db, user)) if (!bill.cardId && isLinked(bill, c)) await db.update(bills).set({ cardId: c.id }).where(eq(bills.id, bill.id));
        await db.update(cards).set({ name: b.description.slice(0, 40), updatedAt: new Date() }).where(eq(cards.id, c.id));
      }
    }
    // O gasto ligado acompanha (descrição, valor, categoria).
    await db
      .update(expenses)
      .set({ description: u.description, amountCents: u.totalCents, category: u.category, updatedAt: new Date() })
      .where(eq(expenses.purchaseId, p.id));
    await logActivity(db, user.coupleId, actorOf(req), 'purchase.updated', 'purchase', p.id, { name: u.description }, onlyFor(c));
    changed(user);
    hub.publish(user.coupleId, { type: 'expenses.changed', by: user.id });
    return { ok: true, version: u.version };
  });

  /** Adiantar parcelas (do fim) ou quitar tudo. count negativo desfaz. As faturas futuras recalculam na hora. */
  app.post<{ Params: { id: string } }>('/api/purchases/:id/prepay', async (req) => {
    const user = requireUser(req);
    const { p, c } = await loadPurchase(user, req.params.id);
    const b = z.object({ count: z.number().int().min(-480).max(480).optional(), all: z.boolean().optional() }).parse(req.body ?? {});
    if (!b.all && !b.count) throw badRequest('count: diga quantas parcelas adiantar (ou all: true para quitar).');
    // Só parcelas de meses futuros podem ser adiantadas (a deste mês segue na fatura normal).
    const passed = Math.max(0, Math.min(p.installments, monthDiff(p.firstMonth, spMonth()) + 1));
    const max = p.installments - passed;
    const next = b.all ? max : Math.max(0, Math.min(max, p.prepaid + (b.count ?? 0)));
    const before = forecast([c], [p], addMonths(spMonth(), 1), 480).reduce((s, f) => s + f.totalCents, 0);
    const [u] = await db.update(purchases).set({ prepaid: next, version: p.version + 1, updatedAt: new Date() }).where(eq(purchases.id, p.id)).returning();
    const after = forecast([c], [u], addMonths(spMonth(), 1), 480).reduce((s, f) => s + f.totalCents, 0);
    await logActivity(db, user.coupleId, actorOf(req), 'purchase.prepaid', 'purchase', p.id, { name: p.description, prepaid: next, freedCents: before - after }, onlyFor(c));
    changed(user);
    hub.publish(user.coupleId, { type: 'bills.changed', by: user.id });
    return { ...purchaseView(u), freedCents: before - after, maxPrepaid: max };
  });

  /** Previsão das faturas nos próximos meses (parcelas × compras à vista no crédito), por cartão e no total. */
  app.get('/api/forecast', async (req) => {
    const user = requireUser(req);
    const q = z.object({ month: z.string().regex(MONTH_RE).optional(), months: z.coerce.number().int().min(1).max(36).default(12) }).parse(req.query);
    const { cards: list, purchases: ps } = await visiblePurchases(db, user);
    const from = q.month ?? spMonth();
    const { subs, overrides } = await visibleSubscriptions(db, user);
    const subCh = chargesBetween(subs.filter((x) => x.paymentMethod === 'credito'), overrides, `${from}-01`, `${addMonths(from, q.months - 1)}-31`).map((c) => ({ cardId: c.sub.cardId, month: c.month, amountCents: c.amountCents }));
    return { months: forecast(list.filter((x) => !x.archivedAt), ps, from, q.months, subCh) };
  });

  app.delete<{ Params: { id: string } }>('/api/purchases/:id', async (req) => {
    const user = requireUser(req);
    const { p, c } = await loadPurchase(user, req.params.id);
    await db.update(purchases).set({ deletedAt: new Date(), version: p.version + 1 }).where(eq(purchases.id, p.id));
    await db.update(expenses).set({ deletedAt: new Date() }).where(and(eq(expenses.purchaseId, p.id), isNull(expenses.deletedAt)));
    await logActivity(db, user.coupleId, actorOf(req), 'purchase.deleted', 'purchase', p.id, { name: p.description }, onlyFor(c));
    changed(user);
    hub.publish(user.coupleId, { type: 'expenses.changed', by: user.id });
    return { ok: true };
  });
}
