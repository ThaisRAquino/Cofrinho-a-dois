import { chargesBetween } from '../routes/subscriptions';
import { addMonths, lastDayOfMonth } from './time';
import { purchaseMonthFor } from './finance';

type CardLike = { id: string; kind: string; closingDay: number; dueDay: number; notifyClosing: boolean };
type Charges = ReturnType<typeof chargesBetween>;

/**
 * Assinaturas no crédito, pela FATURA em que caem (não pelo mês da cobrança):
 * cobrança do dia 12 de dezembro num cartão que fecha dia 6 entra na fatura de janeiro,
 * a de 12 de janeiro entra na de fevereiro — igual a uma compra feita nesse dia.
 */
export function subsByInvoice(subs: Parameters<typeof chargesBetween>[0], overrides: Parameters<typeof chargesBetween>[1], cards: CardLike[], fromMonth: string, toMonth: string) {
  const start = `${addMonths(fromMonth, -2)}-01`;
  const end = `${toMonth}-${String(lastDayOfMonth(toMonth)).padStart(2, '0')}`;
  const out: (Charges[number] & { cardId: string; invoiceMonth: string })[] = [];
  for (const c of chargesBetween(
    subs.filter((s) => s.paymentMethod === 'credito' && s.cardId),
    overrides,
    start,
    end,
  )) {
    const card = cards.find((k) => k.id === c.sub.cardId);
    if (!card) continue;
    const invoiceMonth = purchaseMonthFor(c.date, card);
    if (invoiceMonth >= fromMonth && invoiceMonth <= toMonth) out.push({ ...c, cardId: card.id, invoiceMonth });
  }
  return out;
}
