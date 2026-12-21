import { actorOf } from '../auth/apiKeys';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { importList, importSummary, itemError } from '../lib/importing';
import { normBill, resolveOwner, sameText } from '../lib/assistantInput';
import { notifyPartner } from '../lib/push';
import { brl } from '../lib/money';
import { z } from 'zod';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { attachments, billMonths, bills, cards, purchases } from '../db/schema';
import { isLinked, notifyFinishedParcels, syncInvoiceFromBill } from '../lib/links';
import type { Db } from '../db/client';
import { requireUser, type SessionUser } from '../auth/sessions';
import { badRequest, conflict, notFound } from '../errors';
import { reagir } from '../lib/moedas';
import { logActivity } from '../lib/activity';
import { assertOwner, assertVisible, canSee, CATEGORIAS, FORMAS_PAGAMENTO, onlyFor, patchOf } from '../lib/items';
import { parcelIn } from '../lib/finance';
import { cardBillAmounts, syncCardBillMonths } from '../lib/cardBills';
import { DATE_RE, MONTH_RE, addMonths, dueDateIn, monthDiff, spMonth, spToday } from '../lib/time';

type Bill = typeof bills.$inferSelect;
type BillMonth = typeof billMonths.$inferSelect;

const cents = z.number().int('Valor inválido.').min(0, 'Valor inválido.').max(100_000_000, 'Valor alto demais.');
const month = z.string().regex(MONTH_RE, 'Mês inválido.');

const billInput = z.object({
  name: z.string().trim().min(1, 'Dê um nome para a conta.').max(60, 'Nome com até 60 letras.'),
  amountCents: cents,
  dueDay: z.number().int().min(1, 'Dia de 1 a 31.').max(31, 'Dia de 1 a 31.'),
  category: z.enum(CATEGORIAS).default('outros'),
  paymentMethod: z.enum(FORMAS_PAGAMENTO).default('boleto'),
  shared: z.boolean().default(false),
  remindDaysBefore: z.number().int().min(0).max(15).default(2),
  startMonth: month.optional(),
  endMonth: month.nullable().optional(),
  notes: z.string().trim().max(300).nullable().optional(),
  /** Esta conta paga a fatura/carnê deste cartão (ligação). */
  cardId: z.uuid('cardId: cartão inválido.').nullable().optional(),
  /** Conta que é um carnê/boleto parcelado: cria o parcelamento junto, já ligado. */
  parcelado: z
    .object({
      kind: z.enum(['carne', 'boleto']).default('carne'),
      installments: z.number().int().min(2, 'parcelado.installments: no mínimo 2 parcelas.').max(480, 'parcelado.installments: no máximo 480.'),
      currentInstallment: z.number().int().min(1, 'parcelado.currentInstallment: de 1 em diante.').default(1),
    })
    .optional(),
});

/** A conta vale para este mês? (começou, não terminou e não foi arquivada antes) */
export function activeIn(b: Bill, m: string) {
  if (monthDiff(b.startMonth, m) < 0) return false;
  if (b.endMonth && monthDiff(m, b.endMonth) < 0) return false;
  // Excluída: some do mês em que foi excluída em diante (meses anteriores ficam no histórico).
  if (b.archivedAt && monthDiff(spMonth(b.archivedAt), m) >= 0) return false;
  return true;
}

/** Cria (se ainda não existir) o registro da conta naquele mês. Nunca duplica (único por conta+mês). */
export async function ensureMonths(db: Db, list: Bill[], m: string) {
  const need = list.filter((b) => activeIn(b, m));
  if (need.length === 0) return [];
  await db
    .insert(billMonths)
    .values(need.map((b) => ({ billId: b.id, month: m, amountCents: b.amountCents, dueDate: dueDateIn(m, b.dueDay) })))
    .onConflictDoNothing();
  const rows = await db
    .select()
    .from(billMonths)
    .where(and(eq(billMonths.month, m), inArray(billMonths.billId, need.map((b) => b.id))));
  return syncCardBillMonths(db, need, rows);
}

/** Como ensureMonths, mas só olha: a agenda passeia pelos meses sem criar nem mudar nada em Contas. */
export async function peekMonths(db: Db, list: Bill[], m: string) {
  const need = list.filter((b) => activeIn(b, m));
  if (need.length === 0) return [];
  const saved = await db
    .select()
    .from(billMonths)
    .where(and(eq(billMonths.month, m), inArray(billMonths.billId, need.map((b) => b.id))));
  const rows = need.map((b) => {
    const s = saved.find((x) => x.billId === b.id);
    return {
      billId: b.id,
      month: m,
      amountCents: s?.amountCents ?? b.amountCents,
      dueDate: s?.dueDate ?? dueDateIn(m, b.dueDay),
      paidAt: s?.paidAt ?? null,
      paidAmountCents: s?.paidAmountCents ?? null,
      manualAmount: s?.manualAmount ?? false,
    };
  });
  const wanted = await cardBillAmounts(db, need, rows);
  return rows.map((r) => ({ ...r, amountCents: wanted.get(r) ?? r.amountCents }));
}

export type BillStatus = 'paga' | 'atrasada' | 'vence_hoje' | 'a_vencer';
export function statusOf(bm: Pick<BillMonth, 'paidAt' | 'dueDate'>, today = spToday()): BillStatus {
  if (bm.paidAt) return 'paga';
  if (bm.dueDate < today) return 'atrasada';
  if (bm.dueDate === today) return 'vence_hoje';
  return 'a_vencer';
}

/** Contas que a pessoa pode ver (dela + do casal). */
export function visibleBills(db: Db, user: Pick<SessionUser, 'id' | 'coupleId'>) {
  return db
    .select()
    .from(bills)
    .where(and(eq(bills.coupleId, user.coupleId), or(eq(bills.ownerId, user.id), eq(bills.shared, true))));
}

function view(b: Bill, bm: BillMonth | undefined, files: (typeof attachments.$inferSelect)[], today: string) {
  return {
    id: b.id,
    name: b.name,
    ownerId: b.ownerId,
    shared: b.shared,
    category: b.category,
    paymentMethod: b.paymentMethod,
    dueDay: b.dueDay,
    defaultAmountCents: b.amountCents,
    remindDaysBefore: b.remindDaysBefore,
    cardId: b.cardId,
    startMonth: b.startMonth,
    endMonth: b.endMonth,
    notes: b.notes,
    archived: !!b.archivedAt,
    version: b.version,
    month: bm && {
      id: bm.id,
      month: bm.month,
      amountCents: bm.amountCents,
      dueDate: bm.dueDate,
      paidAt: bm.paidAt,
      paidBy: bm.paidBy,
      paidAmountCents: bm.paidAmountCents,
      manualAmount: bm.manualAmount,
      status: statusOf(bm, today),
      version: bm.version,
      attachments: files
        .filter((f) => f.refId === bm.id)
        .map((f) => ({ id: f.id, name: f.name, contentType: f.contentType, size: f.size, createdAt: f.createdAt })),
    },
  };
}

export async function billRoutes(app: FastifyInstance) {
  const { db, hub } = app.deps;
  const changed = (user: SessionUser) => {
    hub.publish(user.coupleId, { type: 'bills.changed', by: user.id });
    hub.publish(user.coupleId, { type: 'cards.changed', by: user.id }); // conta ligada a cartão/carnê
  };

  async function load(user: SessionUser, id: string) {
    if (!z.uuid().safeParse(id).success) throw notFound('Conta não encontrada.');
    const [b] = await db.select().from(bills).where(eq(bills.id, id));
    return assertVisible(b, user, 'Conta') as Bill;
  }

  /** Lista do mês: cada conta com o valor, vencimento e situação daquele mês. */
  app.get('/api/bills', async (req) => {
    const user = requireUser(req);
    const q = z.object({ month: month.optional() }).parse(req.query);
    const m = q.month ?? spMonth();
    const all = await visibleBills(db, user);
    const rows = await ensureMonths(db, all, m);
    const byBill = new Map(rows.map((r) => [r.billId, r]));
    const files = rows.length
      ? await db
          .select()
          .from(attachments)
          .where(and(eq(attachments.kind, 'bill_month'), inArray(attachments.refId, rows.map((r) => r.id)), isNull(attachments.deletedAt)))
      : [];
    const today = spToday();
    const creditCards = (await db.select().from(cards).where(eq(cards.coupleId, user.coupleId))).filter((c) => !c.archivedAt && (c.kind === 'cartao' || c.kind === 'terceiro'));
    const items = all
      .filter((b) => byBill.has(b.id))
      .map((b) => ({ ...view(b, byBill.get(b.id), files, today), followsCard: creditCards.some((c) => isLinked(b, c)) }))
      .sort((a, b) => (a.month!.dueDate < b.month!.dueDate ? -1 : a.month!.dueDate > b.month!.dueDate ? 1 : a.name.localeCompare(b.name)));
    const total = items.reduce((s, i) => s + i.month!.amountCents, 0);
    const paid = items.filter((i) => i.month!.paidAt).reduce((s, i) => s + (i.month!.paidAmountCents ?? i.month!.amountCents), 0);
    const pending = items.filter((i) => !i.month!.paidAt).reduce((s, i) => s + i.month!.amountCents, 0);
    return {
      month: m,
      today,
      items,
      totals: { totalCents: total, paidCents: paid, pendingCents: pending, count: items.length, paidCount: items.filter((i) => i.month!.paidAt).length },
      archived: all.filter((b) => b.archivedAt).map((b) => ({ id: b.id, name: b.name })),
    };
  });

  /** Cartão ligado precisa ser do casal e visível para quem liga. */
  async function checkCard(user: SessionUser, cardId: string | null | undefined) {
    if (!cardId) return null;
    const [c] = await db.select().from(cards).where(eq(cards.id, cardId));
    if (!canSee(c, user)) throw badRequest('cardId: cartão não encontrado.');
    return cardId;
  }

  type Parcelado = { kind: 'carne' | 'boleto'; installments: number; currentInstallment: number };
  /**
   * Conta de carnê/boleto parcelado: cria (ou reaproveita, pelo nome) o carnê com o parcelamento.
   * A parcela de `month` é a `currentInstallment`; as anteriores contam como pagas.
   */
  async function createParcelado(
    user: SessionUser,
    b: { name: string; amountCents: number; dueDay: number; category: string; remindDaysBefore: number; ownerId: string; shared: boolean },
    month: string,
    pz: Parcelado,
  ) {
    if (pz.currentInstallment > pz.installments) throw badRequest('parcelado.currentInstallment: não pode passar do total de parcelas.');
    const firstMonth = addMonths(month, -(pz.currentInstallment - 1));
    const lastMonth = addMonths(firstMonth, pz.installments - 1);
    const cardName = b.name.slice(0, 40);
    const existing = (await db.select().from(cards).where(and(eq(cards.coupleId, user.coupleId), isNull(cards.archivedAt)))).find(
      (c) => canSee(c, user) && sameText(c.name, cardName),
    );
    if (existing) return { cardId: existing.id, lastMonth };
    const [c] = await db
      .insert(cards)
      .values({
        coupleId: user.coupleId,
        name: cardName,
        kind: pz.kind,
        closingDay: b.dueDay,
        dueDay: b.dueDay,
        limitCents: null,
        ownerId: b.ownerId,
        shared: b.shared,
        remindDaysBefore: b.remindDaysBefore,
      })
      .returning();
    await db.insert(purchases).values({
      coupleId: user.coupleId,
      cardId: c.id,
      ownerId: b.ownerId,
      description: b.name,
      totalCents: b.amountCents * pz.installments,
      installments: pz.installments,
      firstMonth,
      category: b.category,
      purchaseDate: null,
    });
    return { cardId: c.id, lastMonth };
  }

  /** Cadastra uma conta. Pelo assistente: aceita o formato dele e não duplica conta igual. */
  async function createBill(req: FastifyRequest, raw: unknown) {
    const user = requireUser(req);
    const fromAssistant = !!req.apiKeyId;
    let input = raw;
    let ownerSpec: unknown;
    if (fromAssistant) ({ body: input, owner: ownerSpec } = normBill(raw));
    const body = billInput.parse(input);
    const own = fromAssistant ? await resolveOwner(db, user, ownerSpec, body.shared) : { ownerId: user.id, shared: body.shared };
    const start = body.startMonth ?? spMonth();
    if (body.endMonth && monthDiff(start, body.endMonth) < 0) throw badRequest('endMonth: o mês final precisa ser depois do início.');
    if (fromAssistant) {
      const same = (await visibleBills(db, user)).find(
        (b) => !b.archivedAt && sameText(b.name, body.name) && b.amountCents === body.amountCents && b.dueDay === body.dueDay,
      );
      if (same) return { bill: same, jaExistia: true };
    }
    let cardId = await checkCard(user, body.cardId);
    let endMonth = body.endMonth ?? null;
    if (body.parcelado && !cardId) {
      const r = await createParcelado(user, { ...body, ...own }, start, body.parcelado);
      cardId = r.cardId;
      if (!endMonth) endMonth = r.lastMonth;
    }
    const [b] = await db
      .insert(bills)
      .values({
        coupleId: user.coupleId,
        ownerId: own.ownerId,
        createdBy: user.id,
        name: body.name,
        amountCents: body.amountCents,
        dueDay: body.dueDay,
        category: body.category,
        paymentMethod: body.paymentMethod,
        shared: own.shared,
        remindDaysBefore: body.remindDaysBefore,
        startMonth: start,
        endMonth,
        notes: body.notes ?? null,
        cardId,
      })
      .returning();
    await logActivity(db, user.coupleId, actorOf(req), 'bill.created', 'bill', b.id, { name: b.name, amountCents: b.amountCents }, onlyFor(b));
    return { bill: b, jaExistia: false };
  }
  const billOut = (r: { bill: Bill; jaExistia: boolean }) => ({ ...view(r.bill, undefined, [], spToday()), description: r.bill.name, jaExistia: r.jaExistia });

  app.post('/api/bills', async (req, reply) => {
    const r = await createBill(req, req.body);
    changed(requireUser(req));
    return reply.code(r.jaExistia ? 200 : 201).send(billOut(r));
  });

  /** Importação em lote: cada item é tratado sozinho; um erro não derruba os outros. */
  app.post('/api/bills/import', { bodyLimit: 512 * 1024 }, async (req) => {
    const user = requireUser(req);
    const items = importList(req.body);
    const results = [];
    for (let i = 0; i < items.length; i++) {
      try {
        const r = await createBill(req, items[i]);
        results.push({ index: i, ok: true, jaExistia: r.jaExistia, item: billOut(r) });
      } catch (e) {
        results.push({ index: i, ok: false, ...itemError(e) });
      }
    }
    changed(user);
    return importSummary(results);
  });

  /** Muda a conta (vale deste mês em diante; meses já pagos não mudam). */
  app.patch<{ Params: { id: string } }>('/api/bills/:id', async (req) => {
    const user = requireUser(req);
    const b = await load(user, req.params.id);
    const body = patchOf(billInput).extend({ version: z.number().int() }).parse(req.body);
    if (body.shared !== undefined && body.shared !== b.shared) assertOwner(b, user);
    // Virou carnê/boleto parcelado agora: cria o parcelamento e liga.
    let novoParcelado: { cardId: string; lastMonth: string } | null = null;
    if (body.parcelado && !b.cardId && !body.cardId) {
      novoParcelado = await createParcelado(
        user,
        {
          name: body.name ?? b.name,
          amountCents: body.amountCents ?? b.amountCents,
          dueDay: body.dueDay ?? b.dueDay,
          category: body.category ?? b.category,
          remindDaysBefore: body.remindDaysBefore ?? b.remindDaysBefore,
          ownerId: b.ownerId,
          shared: body.shared ?? b.shared,
        },
        spMonth(),
        body.parcelado,
      );
      if (body.endMonth === undefined && !b.endMonth) body.endMonth = novoParcelado.lastMonth;
    }
    const [u] = await db
      .update(bills)
      .set({
        ...(body.name !== undefined && { name: body.name }),
        ...(body.amountCents !== undefined && { amountCents: body.amountCents }),
        ...(body.dueDay !== undefined && { dueDay: body.dueDay }),
        ...(body.category !== undefined && { category: body.category }),
        ...(body.paymentMethod !== undefined && { paymentMethod: body.paymentMethod }),
        ...(body.shared !== undefined && { shared: body.shared }),
        ...(body.remindDaysBefore !== undefined && { remindDaysBefore: body.remindDaysBefore }),
        ...(body.endMonth !== undefined && { endMonth: body.endMonth }),
        ...(body.notes !== undefined && { notes: body.notes }),
        ...(novoParcelado ? { cardId: novoParcelado.cardId } : body.cardId !== undefined && { cardId: await checkCard(user, body.cardId) }),
        version: body.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(bills.id, b.id), eq(bills.version, body.version)))
      .returning();
    if (!u) throw conflict('stale', 'Essa conta foi alterada em outro aparelho. Atualizamos a tela com o mais recente.');
    // Meses ainda não pagos, deste mês em diante, acompanham o novo valor/vencimento.
    if (body.amountCents !== undefined || body.dueDay !== undefined) {
      const open = await db.select().from(billMonths).where(eq(billMonths.billId, b.id));
      const cur = spMonth();
      for (const bm of open) {
        if (monthDiff(cur, bm.month) < 0) continue;
        // Já paga: só acompanha se foi paga pelo valor cadastrado (correção de valor digitado errado).
        if (bm.paidAt && (body.amountCents === undefined || bm.paidAmountCents !== bm.amountCents)) continue;
        await db
          .update(billMonths)
          .set({
            ...(body.amountCents !== undefined && { amountCents: u.amountCents }),
            ...(bm.paidAt && body.amountCents !== undefined && { paidAmountCents: u.amountCents }),
            ...(body.dueDay !== undefined && { dueDate: dueDateIn(bm.month, u.dueDay) }),
            version: bm.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(billMonths.id, bm.id));
      }
    }
    if (novoParcelado) {
      // Se a conta deste mês já estava paga, a parcela deste mês também fica.
      const [bm] = await db.select().from(billMonths).where(and(eq(billMonths.billId, u.id), eq(billMonths.month, spMonth())));
      if (bm?.paidAt) await syncInvoiceFromBill(db, u, bm.month, { paidAt: bm.paidAt, paidBy: bm.paidBy ?? user.id, amountCents: bm.paidAmountCents ?? bm.amountCents });
    }
    await logActivity(db, user.coupleId, actorOf(req), 'bill.updated', 'bill', b.id, { name: u.name }, onlyFor(u));
    changed(user);
    return { ok: true, version: u.version };
  });

  /** "Excluir" arquiva: some dos próximos meses, mas o histórico fica. */
  app.delete<{ Params: { id: string } }>('/api/bills/:id', async (req) => {
    const user = requireUser(req);
    const b = await load(user, req.params.id);
    if (!b.archivedAt) {
      await db.update(bills).set({ archivedAt: new Date(), version: b.version + 1, updatedAt: new Date() }).where(eq(bills.id, b.id));
      // Some deste mês em diante (pagas ou não). Meses anteriores ficam no histórico.
      const cur = spMonth();
      const rows = await db.select().from(billMonths).where(eq(billMonths.billId, b.id));
      const ids = rows.filter((bm) => monthDiff(cur, bm.month) >= 0).map((bm) => bm.id);
      if (ids.length) {
        await db.update(attachments).set({ deletedAt: new Date() }).where(and(eq(attachments.kind, 'bill_month'), inArray(attachments.refId, ids), isNull(attachments.deletedAt)));
        await db.delete(billMonths).where(inArray(billMonths.id, ids));
      }
      await logActivity(db, user.coupleId, actorOf(req), 'bill.archived', 'bill', b.id, { name: b.name }, onlyFor(b));
      changed(user);
    }
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/bills/:id/restore', async (req) => {
    const user = requireUser(req);
    const b = await load(user, req.params.id);
    await db.update(bills).set({ archivedAt: null, version: b.version + 1, updatedAt: new Date() }).where(eq(bills.id, b.id));
    changed(user);
    return { ok: true };
  });

  async function loadMonth(user: SessionUser, id: string, m: string) {
    const b = await load(user, id);
    if (!MONTH_RE.test(m)) throw badRequest('Mês inválido.');
    const [bm] = await ensureMonths(db, [b], m);
    if (!bm) throw notFound('Essa conta não existe nesse mês.');
    return { b, bm };
  }

  /** Valor só deste mês (ex.: conta de luz que veio diferente). */
  app.patch<{ Params: { id: string; month: string } }>('/api/bills/:id/months/:month', async (req) => {
    const user = requireUser(req);
    const { b, bm } = await loadMonth(user, req.params.id, req.params.month);
    const body = z.object({ amountCents: cents, version: z.number().int(), auto: z.boolean().optional() }).parse(req.body);
    // auto: true volta a seguir a fatura lançada (conta de cartão); valor digitado fica fixo.
    const [u] = await db
      .update(billMonths)
      .set({ amountCents: body.amountCents, manualAmount: !body.auto, version: body.version + 1, updatedAt: new Date() })
      .where(and(eq(billMonths.id, bm.id), eq(billMonths.version, body.version)))
      .returning();
    if (!u) throw conflict('stale', 'Essa conta foi alterada em outro aparelho. Atualizamos a tela.');
    await logActivity(db, user.coupleId, actorOf(req), 'bill.month_amount', 'bill', b.id, { name: b.name, month: bm.month, amountCents: body.amountCents }, onlyFor(b));
    changed(user);
    return { ok: true };
  });

  app.post<{ Params: { id: string; month: string } }>('/api/bills/:id/months/:month/pay', async (req) => {
    const user = requireUser(req);
    const { b, bm } = await loadMonth(user, req.params.id, req.params.month);
    const body = z
      .object({ paidAmountCents: cents.optional(), paidAt: z.string().regex(DATE_RE, 'Data inválida.').optional() })
      .parse(req.body ?? {});
    if (bm.paidAt) return { ok: true, alreadyPaid: true };
    const paidAt = body.paidAt ?? spToday();
    const [u] = await db
      .update(billMonths)
      .set({ paidAt, paidBy: user.id, paidAmountCents: body.paidAmountCents ?? bm.amountCents, version: bm.version + 1, updatedAt: new Date() })
      .where(and(eq(billMonths.id, bm.id), isNull(billMonths.paidAt)))
      .returning();
    let parcelas: { description: string; number: number; of: number; next: number | null }[] = [];
    if (u) {
      // Ligada a cartão/carnê: a fatura do mês fica paga junto (as parcelas diminuem sozinhas).
      const card = await syncInvoiceFromBill(db, b, bm.month, { paidAt, paidBy: user.id, amountCents: u.paidAmountCents ?? u.amountCents });
      if (card) {
        const ps = await db.select().from(purchases).where(and(eq(purchases.cardId, card.id), isNull(purchases.deletedAt)));
        parcelas = ps.flatMap((p) => {
          const x = parcelIn(p, bm.month);
          return x ? [{ description: p.description, number: x.number, of: p.installments, next: x.number < p.installments ? x.number + 1 : null }] : [];
        });
      }
      if (card) void notifyFinishedParcels(db, app.deps.pusher, card, bm.month, (e) => app.log.error(e));
      await logActivity(db, user.coupleId, actorOf(req), 'bill.paid', 'bill', b.id, { name: b.name, month: bm.month, amountCents: u.paidAmountCents }, onlyFor(b));
      changed(user);
      if (!onlyFor(b)) reagir(hub, user, 'conta');
      // Conta do casal: a outra pessoa recebe aviso no celular.
      if (b.shared) {
        notifyPartner(db, app.deps.pusher, user, 'bill.paid', `${bm.id}:${u.version}`, {
          title: `${b.name} foi paga`,
          body: `${req.apiKeyId ? 'Assistente' : user.displayName} marcou como paga: ${brl(u.paidAmountCents ?? u.amountCents)}. Toque para ver o comprovante.`,
          url: `/contas?mes=${bm.month}&conta=${b.id}`,
          tag: `paga-${bm.id}`,
        }, (e) => app.log.error(e, 'falha no aviso de pagamento'));
      }
    }
    return { ok: true, parcelas };
  });

  app.post<{ Params: { id: string; month: string } }>('/api/bills/:id/months/:month/unpay', async (req) => {
    const user = requireUser(req);
    const { b, bm } = await loadMonth(user, req.params.id, req.params.month);
    if (!bm.paidAt) return { ok: true };
    await syncInvoiceFromBill(db, b, bm.month, null);
    await db
      .update(billMonths)
      .set({ paidAt: null, paidBy: null, paidAmountCents: null, version: bm.version + 1, updatedAt: new Date() })
      .where(eq(billMonths.id, bm.id));
    await logActivity(db, user.coupleId, actorOf(req), 'bill.unpaid', 'bill', b.id, { name: b.name, month: bm.month }, onlyFor(b));
    changed(user);
    return { ok: true };
  });
}

/** Para os comprovantes: a pessoa pode ver este mês de conta? */
export async function billMonthVisible(db: Db, user: SessionUser, billMonthId: string) {
  const [row] = await db.select({ b: bills }).from(billMonths).innerJoin(bills, eq(bills.id, billMonths.billId)).where(eq(billMonths.id, billMonthId));
  return !!row && canSee(row.b, user) ? row.b : null;
}
