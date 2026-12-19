import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { billMonths, bills, cardInvoices, cards, purchases, users } from '../db/schema';
import { pushOnce, type Pusher } from './push';
import { addMonths } from './time';
import { sameText } from './assistantInput';

type Bill = typeof bills.$inferSelect;
type Card = typeof cards.$inferSelect;

/**
 * Conta fixa ligada a um cartão/carnê: escolhida na conta (cardId) ou, se não escolhida,
 * pelo mesmo nome (ex.: conta "Nubank" e cartão "Nubank"; boleto "Apartamento" e carnê "Apartamento").
 */
export function isLinked(b: Pick<Bill, 'cardId' | 'name' | 'coupleId'>, c: Pick<Card, 'id' | 'name' | 'coupleId'>) {
  if (b.coupleId !== c.coupleId) return false;
  return b.cardId ? b.cardId === c.id : sameText(b.name, c.name);
}

export async function linkedCardOf(db: Db, b: Bill): Promise<Card | null> {
  const list = await db
    .select()
    .from(cards)
    .where(and(eq(cards.coupleId, b.coupleId), isNull(cards.archivedAt)));
  return list.find((c) => isLinked(b, c)) ?? null;
}

export async function linkedBillsOf(db: Db, c: Card): Promise<Bill[]> {
  const list = await db
    .select()
    .from(bills)
    .where(and(eq(bills.coupleId, c.coupleId), isNull(bills.archivedAt)));
  return list.filter((b) => isLinked(b, c));
}

export interface Paid {
  paidAt: string;
  paidBy: string;
  amountCents: number;
}

/** Conta paga/desfeita → fatura (ou parcela do carnê) do mesmo mês paga/desfeita. */
export async function syncInvoiceFromBill(db: Db, b: Bill, month: string, paid: Paid | null) {
  const c = await linkedCardOf(db, b);
  if (!c) return null;
  if (paid) {
    await db
      .insert(cardInvoices)
      .values({ cardId: c.id, month, paidAt: paid.paidAt, paidBy: paid.paidBy, paidAmountCents: paid.amountCents })
      .onConflictDoUpdate({
        target: [cardInvoices.cardId, cardInvoices.month],
        set: { paidAt: paid.paidAt, paidBy: paid.paidBy, paidAmountCents: paid.amountCents },
        setWhere: isNull(cardInvoices.paidAt),
      });
  } else {
    await db
      .update(cardInvoices)
      .set({ paidAt: null, paidBy: null, paidAmountCents: null })
      .where(and(eq(cardInvoices.cardId, c.id), eq(cardInvoices.month, month)));
  }
  return c;
}

/** Fatura paga/desfeita → conta fixa ligada do mesmo mês paga/desfeita. */
export async function syncBillsFromInvoice(
  db: Db,
  c: Card,
  month: string,
  paid: Paid | null,
  ensure: (list: Bill[], m: string) => Promise<(typeof billMonths.$inferSelect)[]>,
) {
  const linked = await linkedBillsOf(db, c);
  if (!linked.length) return [];
  const rows = await ensure(linked, month);
  for (const bm of rows) {
    if (paid && !bm.paidAt) {
      await db
        .update(billMonths)
        .set({ paidAt: paid.paidAt, paidBy: paid.paidBy, paidAmountCents: paid.amountCents || bm.amountCents, version: bm.version + 1, updatedAt: new Date() })
        .where(and(eq(billMonths.id, bm.id), isNull(billMonths.paidAt)));
    } else if (!paid && bm.paidAt) {
      await db
        .update(billMonths)
        .set({ paidAt: null, paidBy: null, paidAmountCents: null, version: bm.version + 1, updatedAt: new Date() })
        .where(eq(billMonths.id, bm.id));
    }
  }
  return linked;
}

/** Fatura/carnê do mês pago: avisa os dois quando um parcelamento terminou (uma vez por compra). */
export async function notifyFinishedParcels(db: Db, pusher: Pusher, c: Card, month: string, log?: (e: unknown) => void) {
  const ps = await db
    .select()
    .from(purchases)
    .where(and(eq(purchases.cardId, c.id), isNull(purchases.deletedAt)));
  const done = ps.filter((p) => p.installments > 1 && addMonths(p.firstMonth, p.installments - 1) === month);
  if (!done.length) return;
  const people = await db.select({ id: users.id }).from(users).where(eq(users.coupleId, c.coupleId));
  for (const p of done) {
    for (const u of people) {
      if (!c.shared && u.id !== c.ownerId) continue;
      await pushOnce(
        db,
        pusher,
        { userId: u.id, kind: 'purchase.finished', ref: p.id, msg: { title: `🏁 ${p.description}: parcelas quitadas`, body: `A última parcela (${p.installments}/${p.installments}) em ${c.name} foi paga. Esse valor sai do orçamento a partir do próximo mês.`, url: '/parcelas?aba=parcelas', tag: `quitado-${p.id}` } },
        log,
      ).catch(log ?? (() => {}));
    }
  }
}
