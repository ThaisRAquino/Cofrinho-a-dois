import { and, inArray, isNull } from 'drizzle-orm';
import { expenses, purchases as purchasesT, subscriptionMonths, subscriptions } from '../db/schema';
import type { Db } from '../db/client';
import { parcelIn } from './finance';
import { chargesBetween } from '../routes/subscriptions';

type Purchase = typeof purchasesT.$inferSelect;
type Sub = typeof subscriptions.$inferSelect;
type SubMonth = typeof subscriptionMonths.$inferSelect;

export interface InvoiceItem {
  kind: 'parcela' | 'compra' | 'assinatura';
  id: string;
  description: string;
  number: number | null;
  of: number | null;
  amountCents: number;
  source: 'Parcelas' | 'Gastos' | 'Assinaturas';
  duplicate: boolean;
}

export const normText = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Monta, para um mês de fatura, a função que lista os itens de cada cartão (com aviso de possível duplicado). */
export async function invoiceItemsFn(db: Db, purchases: Purchase[], subs: Sub[], overrides: SubMonth[], month: string) {
  const fromGastos = new Set(
    purchases.length
      ? (
          await db
            .select({ pid: expenses.purchaseId })
            .from(expenses)
            .where(
              and(
                inArray(
                  expenses.purchaseId,
                  purchases.map((p) => p.id),
                ),
                isNull(expenses.deletedAt),
              ),
            )
        ).map((x) => x.pid)
      : [],
  );
  const subCh = chargesBetween(
    subs.filter((x) => x.paymentMethod === 'credito'),
    overrides,
    `${month}-01`,
    `${month}-31`,
  );
  return (cardId: string): InvoiceItem[] => {
    const list: InvoiceItem[] = [];
    for (const p of purchases.filter((x) => x.cardId === cardId)) {
      const x = parcelIn(p, month);
      if (!x) continue;
      const parc = p.installments > 1;
      list.push({ kind: parc ? 'parcela' : 'compra', id: p.id, description: p.description, number: parc ? x.number : null, of: parc ? p.installments : null, amountCents: x.amountCents, source: fromGastos.has(p.id) ? 'Gastos' : 'Parcelas', duplicate: false });
    }
    for (const c of subCh.filter((x) => x.sub.cardId === cardId)) list.push({ kind: 'assinatura', id: c.sub.id, description: c.sub.name, number: null, of: null, amountCents: c.amountCents, source: 'Assinaturas', duplicate: false });
    // Possível duplicado: mesmo nome e valor, ou parcelado com mesmo valor e mesmo nº de parcelas.
    for (const a of list)
      for (const b of list) {
        if (a === b) continue;
        const sameName = normText(a.description) === normText(b.description) && a.amountCents === b.amountCents;
        const sameParcel = a.kind === 'parcela' && b.kind === 'parcela' && a.amountCents === b.amountCents && a.of === b.of;
        if (sameName || sameParcel) a.duplicate = true;
      }
    return list.sort((a, b) => b.amountCents - a.amountCents);
  };
}
