import { addMonths, lastDayOfMonth, monthDiff } from './time';

/** Divide em parcelas inteiras (centavos). A diferença de arredondamento fica na 1ª parcela, como os bancos fazem. */
export function splitInstallments(totalCents: number, n: number): number[] {
  const base = Math.floor(totalCents / n);
  const parts = Array.from({ length: n }, () => base);
  parts[0] += totalCents - base * n;
  return parts;
}

/** Valores dos quadradinhos. "igual": todos iguais. "crescente": 1x, 2x, 3x... A soma é sempre exatamente a meta. */
export function squareValues(targetCents: number, n: number, mode: string): number[] {
  if (mode === 'crescente') {
    const sum = (n * (n + 1)) / 2;
    const vals = Array.from({ length: n }, (_, i) => Math.floor((targetCents * (i + 1)) / sum));
    vals[n - 1] += targetCents - vals.reduce((a, b) => a + b, 0);
    return vals;
  }
  const base = Math.floor(targetCents / n);
  const rest = targetCents - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < rest ? 1 : 0));
}

/**
 * Em qual fatura (mês do vencimento) cai uma compra feita em `date`.
 * Comprou no dia do fechamento ou depois: vai para a fatura seguinte.
 */
export function invoiceMonthFor(date: string, closingDay: number, dueDay: number): string {
  const m = date.slice(0, 7);
  const day = Number(date.slice(8, 10));
  const closing = Math.min(closingDay, lastDayOfMonth(m));
  const closesIn = day >= closing ? addMonths(m, 1) : m;
  return dueDay > closingDay ? closesIn : addMonths(closesIn, 1);
}

export interface PurchaseLike {
  totalCents: number;
  installments: number;
  firstMonth: string;
  /** Parcelas do fim já adiantadas/quitadas. */
  prepaid?: number;
}

/** Quantas parcelas ainda vão cair em faturas (total menos as adiantadas). */
export const effectiveInstallments = (p: PurchaseLike) => Math.max(0, p.installments - (p.prepaid ?? 0));
/** Mês da última parcela que ainda cai em fatura. */
export const effectiveLastMonth = (p: PurchaseLike) => addMonths(p.firstMonth, Math.max(1, effectiveInstallments(p)) - 1);

/** Parcela da compra numa fatura: número (1..n) e valor, ou null se não tem parcela nesse mês. */
export function parcelIn(p: PurchaseLike, month: string) {
  const i = monthDiff(p.firstMonth, month);
  if (i < 0 || i >= effectiveInstallments(p)) return null;
  return { number: i + 1, amountCents: splitInstallments(p.totalCents, p.installments)[i] };
}

/** Quantas parcelas faltam DEPOIS do mês informado, e o mês da última. */
export function remainingAfter(p: PurchaseLike, month: string) {
  const last = addMonths(p.firstMonth, p.installments - 1);
  const left = Math.max(0, Math.min(p.installments, monthDiff(month, last)));
  const parts = splitInstallments(p.totalCents, p.installments);
  const paidUpTo = Math.max(0, Math.min(p.installments, monthDiff(p.firstMonth, month) + 1));
  return { left, lastMonth: last, remainingCents: parts.slice(paidUpTo).reduce((a, b) => a + b, 0) };
}

/**
 * Quanto já foi pago de um parcelamento: parcelas de meses que já passaram contam como pagas;
 * do mês atual em diante, só as que estão em fatura/carnê marcado como pago.
 */
export function purchaseProgress(p: PurchaseLike & { cardId?: string }, paid: Set<string> | undefined, currentMonth: string) {
  const parts = splitInstallments(p.totalCents, p.installments);
  let paidCount = 0;
  let remainingCents = 0;
  for (let i = 0; i < p.installments; i++) {
    const m = addMonths(p.firstMonth, i);
    const isPaid = i >= effectiveInstallments(p) || monthDiff(m, currentMonth) > 0 || (!!paid && paid.has(`${p.cardId}:${m}`));
    if (isPaid) paidCount++;
    else remainingCents += parts[i];
  }
  return { paidCount, left: p.installments - paidCount, remainingCents };
}

/**
 * Fatura (mês do vencimento) de uma compra num cartão. Cartão de crédito sem dia de fechamento
 * cadastrado: a compra cai na fatura aberta, a do mês seguinte.
 */
export function purchaseMonthFor(date: string, card: { kind: string; closingDay: number; dueDay: number; notifyClosing: boolean }): string {
  if ((card.kind === 'cartao' || card.kind === 'terceiro') && !card.notifyClosing) return addMonths(date.slice(0, 7), 1);
  return invoiceMonthFor(date, card.closingDay, card.dueDay);
}
