import { addMonths } from './time';
import { effectiveLastMonth, parcelIn, type PurchaseLike } from './finance';

type CardLike = { id: string; name: string; kind: string };
type P = PurchaseLike & { id: string; cardId: string; description: string };

/**
 * Previsão das faturas mês a mês, a partir de `from`:
 * só parcelas (compras em 2x ou mais) × compras à vista no crédito, por cartão e no total,
 * e quais parcelamentos terminam em cada mês (quanto libera a partir do mês seguinte).
 */
export function forecast(cards: CardLike[], purchases: P[], from: string, months = 12) {
  const out = [];
  for (let k = 0; k < months; k++) {
    const m = addMonths(from, k);
    const byCard = new Map<string, { cardId: string; cardName: string; kind: string; parcelasCents: number; avulsosCents: number; totalCents: number }>();
    const ending: { purchaseId: string; description: string; cardName: string; amountCents: number }[] = [];
    for (const p of purchases) {
      const x = parcelIn(p, m);
      if (!x) continue;
      const c = cards.find((cc) => cc.id === p.cardId);
      if (!c) continue;
      const row = byCard.get(c.id) ?? { cardId: c.id, cardName: c.name, kind: c.kind, parcelasCents: 0, avulsosCents: 0, totalCents: 0 };
      if (p.installments > 1) row.parcelasCents += x.amountCents;
      else row.avulsosCents += x.amountCents;
      row.totalCents += x.amountCents;
      byCard.set(c.id, row);
      if (p.installments > 1 && effectiveLastMonth(p) === m) ending.push({ purchaseId: p.id, description: p.description, cardName: c.name, amountCents: x.amountCents });
    }
    const cardsRows = [...byCard.values()].sort((a, b) => b.totalCents - a.totalCents);
    out.push({
      month: m,
      parcelasCents: cardsRows.reduce((s, r) => s + r.parcelasCents, 0),
      avulsosCents: cardsRows.reduce((s, r) => s + r.avulsosCents, 0),
      totalCents: cardsRows.reduce((s, r) => s + r.totalCents, 0),
      byCard: cardsRows,
      ending,
      /** Quanto deixa de sair por mês a partir do mês seguinte. */
      freesCents: ending.reduce((s, e) => s + e.amountCents, 0),
    });
  }
  return out;
}
