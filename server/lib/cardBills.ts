import { and, eq, inArray, isNull } from 'drizzle-orm';
import { billMonths, bills, cards, purchases, subscriptionMonths, subscriptions } from '../db/schema';
import type { Db } from '../db/client';
import { parcelIn } from './finance';
import { isLinked } from './links';
import { spMonth } from './time';
import { subsByInvoice } from './subInvoice';

type Bill = typeof bills.$inferSelect;
type BillMonth = typeof billMonths.$inferSelect;

/** Total lançado na fatura de um mês, por cartão: parcelas, compras no crédito e assinaturas no cartão. */
export async function launchedByCard(db: Db, cardIds: string[], month: string) {
  const out = new Map<string, number>();
  if (!cardIds.length) return out;
  const ps = await db
    .select()
    .from(purchases)
    .where(and(inArray(purchases.cardId, cardIds), isNull(purchases.deletedAt)));
  for (const p of ps) {
    const x = parcelIn(p, month);
    if (x) out.set(p.cardId, (out.get(p.cardId) ?? 0) + x.amountCents);
  }
  const subs = await db
    .select()
    .from(subscriptions)
    .where(and(inArray(subscriptions.cardId, cardIds), eq(subscriptions.paymentMethod, 'credito')));
  const ov = subs.length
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
  const cs = await db.select().from(cards).where(inArray(cards.id, cardIds));
  for (const c of subsByInvoice(subs, ov, cs, month, month)) out.set(c.cardId, (out.get(c.cardId) ?? 0) + c.amountCents);
  return out;
}

type Open = Pick<BillMonth, 'billId' | 'month' | 'amountCents' | 'paidAt' | 'manualAmount'>;

/**
 * Conta de cartão de crédito em Contas acompanha sozinha a fatura lançada (da fatura aberta em diante: meses depois do atual),
 * enquanto não foi paga e ninguém digitou um valor à mão. Sem nada lançado, fica o valor da conta.
 * Só calcula: devolve as linhas cujo valor precisa mudar.
 */
export async function cardBillAmounts<R extends Open>(db: Db, list: Bill[], rows: R[]) {
  const out = new Map<R, number>();
  const open = rows.filter((r) => !r.paidAt && !r.manualAmount && r.month > spMonth());
  if (!open.length) return out;
  const coupleIds = [...new Set(list.map((b) => b.coupleId))];
  const cs = (await db.select().from(cards).where(inArray(cards.coupleId, coupleIds))).filter((c) => !c.archivedAt && (c.kind === 'cartao' || c.kind === 'terceiro'));
  if (!cs.length) return out;
  const byMonth = new Map<string, Map<string, number>>();
  for (const r of open) {
    const b = list.find((x) => x.id === r.billId);
    const c = b && cs.find((cc) => isLinked(b, cc));
    if (!b || !c) continue;
    if (!byMonth.has(r.month)) byMonth.set(r.month, await launchedByCard(db, cs.map((x) => x.id), r.month));
    const launched = byMonth.get(r.month)!.get(c.id) ?? 0;
    const want = launched > 0 ? launched : b.amountCents;
    if (want !== r.amountCents) out.set(r, want);
  }
  return out;
}

/** Grava o valor das contas de cartão que mudou. */
export async function syncCardBillMonths(db: Db, list: Bill[], rows: BillMonth[]) {
  const out = [...rows];
  for (const [r, want] of await cardBillAmounts(db, list, rows)) {
    const [u] = await db
      .update(billMonths)
      .set({ amountCents: want, version: r.version + 1, updatedAt: new Date() })
      .where(and(eq(billMonths.id, r.id), eq(billMonths.version, r.version)))
      .returning();
    if (u) out[out.indexOf(r)] = u;
  }
  return out;
}
