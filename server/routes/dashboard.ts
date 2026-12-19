import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser } from '../auth/sessions';
import { brl } from '../lib/money';
import { MONTH_RE, addMonths, spMonth, spToday } from '../lib/time';
import { ensureMonths, statusOf, visibleBills } from './bills';
import { invoicesFor, paidInvoiceSet, purchaseView, visiblePurchases } from './cards';
import { isLinked } from '../lib/links';
import { monthRange, visibleExpenses } from './expenses';
import { visibleIncomes } from './incomes';
import { goalSummaries, visibleGoals } from './goals';

/** Mensagem do mês: direta, de acompanhamento financeiro. */
export function monthMessage(incomeCents: number, outCents: number, overdue: number) {
  if (overdue > 0) {
    return { tone: 'alerta', text: `${overdue === 1 ? 'Há 1 conta atrasada' : `Há ${overdue} contas atrasadas`}. Priorize o pagamento para evitar juros.` };
  }
  if (incomeCents === 0) {
    return outCents > 0
      ? { tone: 'neutro', text: 'Cadastre as entradas do mês para comparar com as saídas.' }
      : { tone: 'neutro', text: 'Comece cadastrando entradas, contas e gastos do mês.' };
  }
  const diff = incomeCents - outCents;
  const pct = Math.round((outCents / incomeCents) * 100);
  if (diff < 0) {
    return { tone: 'alerta', text: `As saídas passam as entradas em ${brl(-diff)}. Revise os maiores gastos e o que pode ser adiado.` };
  }
  if (pct >= 90) return { tone: 'atencao', text: `As saídas consomem ${pct}% das entradas. Margem apertada: vale segurar gastos não essenciais.` };
  if (pct >= 70) return { tone: 'neutro', text: `As saídas consomem ${pct}% das entradas. Sobra ${brl(diff)} até agora.` };
  return { tone: 'positivo', text: `Saldo positivo de ${brl(diff)} (${100 - pct}% das entradas). Bom momento para reforçar as metas.` };
}

export async function dashboardRoutes(app: FastifyInstance) {
  const { db } = app.deps;

  app.get('/api/dashboard', async (req) => {
    const user = requireUser(req);
    const q = z.object({ month: z.string().regex(MONTH_RE).optional() }).parse(req.query);
    const m = q.month ?? spMonth();
    const today = spToday();

    // Contas do mês
    const allBills = await visibleBills(db, user);
    const bms = await ensureMonths(db, allBills, m);
    const billRows = bms.map((bm) => ({ bm, b: allBills.find((b) => b.id === bm.billId)!, status: statusOf(bm, today) }));
    const bills = {
      totalCents: billRows.reduce((s, r) => s + r.bm.amountCents, 0),
      paidCents: billRows.filter((r) => r.bm.paidAt).reduce((s, r) => s + (r.bm.paidAmountCents ?? r.bm.amountCents), 0),
      pendingCents: billRows.filter((r) => !r.bm.paidAt).reduce((s, r) => s + r.bm.amountCents, 0),
      count: billRows.length,
      paidCount: billRows.filter((r) => r.bm.paidAt).length,
      overdue: billRows.filter((r) => r.status === 'atrasada').map((r) => ({ id: r.b.id, name: r.b.name, amountCents: r.bm.amountCents, dueDate: r.bm.dueDate })),
      next: billRows
        .filter((r) => !r.bm.paidAt && r.status !== 'atrasada')
        .sort((a, b) => a.bm.dueDate.localeCompare(b.bm.dueDate))
        .slice(0, 3)
        .map((r) => ({ id: r.b.id, name: r.b.name, amountCents: r.bm.amountCents, dueDate: r.bm.dueDate, status: r.status })),
    };

    // Cartões: fatura do mês
    const { cards, purchases } = await visiblePurchases(db, user);
    // Cartão/carnê ligado a uma conta fixa já entra pela conta: não soma de novo.
    const activeBills = allBills.filter((b) => !b.archivedAt);
    // Cartão de crédito: o total da fatura é lançado em Contas, então a fatura daqui nunca soma.
    const linked = (cardId: string) => {
      const c = cards.find((x) => x.id === cardId)!;
      return c.kind === 'cartao' || c.kind === 'terceiro' || activeBills.some((b) => isLinked(b, c));
    };
    const invoices = (await invoicesFor(db, cards, purchases, m)).filter((i) => i.totalCents > 0).map((i) => ({ ...i, inBills: linked(i.cardId) }));
    const counted = invoices.filter((i) => !i.inBills);
    const invoiceTotal = counted.reduce((s, i) => s + i.totalCents, 0);
    const invoicePaid = counted.filter((i) => i.paidAt).reduce((s, i) => s + i.totalCents, 0);
    const paidSet = await paidInvoiceSet(db, cards.map((c) => c.id));

    // Gastos fora do cartão (crédito conta só pela fatura, nunca em dobro)
    const [from, to] = monthRange(m);
    const exps = await visibleExpenses(db, user, from, to);
    const outside = exps.filter((e) => e.paymentMethod !== 'credito');
    const outsideCents = outside.reduce((s, e) => s + e.amountCents, 0);
    const byCategory: Record<string, number> = {};
    for (const e of exps) byCategory[e.category] = (byCategory[e.category] ?? 0) + e.amountCents;
    const topExpenses = [...exps]
      .sort((a, b) => b.amountCents - a.amountCents)
      .slice(0, 5)
      .map((e) => ({ id: e.id, description: e.description, amountCents: e.amountCents, date: e.date, category: e.category, paymentMethod: e.paymentMethod }));

    // Entradas
    const incs = await visibleIncomes(db, user, m);
    const incomeCents = incs.reduce((s, i) => s + i.amountCents, 0);
    const incomeByPerson: Record<string, number> = {};
    for (const i of incs) incomeByPerson[i.ownerId] = (incomeByPerson[i.ownerId] ?? 0) + i.amountCents;

    // Parcelas que terminam este mês ou no próximo
    const endingSoon = purchases
      .map((p) => ({ ...purchaseView(p, m, paidSet), cardName: cards.find((c) => c.id === p.cardId)?.name ?? '' }))
      .filter((p) => !p.finished && p.installments > 1 && (p.lastMonth === m || p.lastMonth === addMonths(m, 1)))
      .map((p) => ({ id: p.id, description: p.description, cardName: p.cardName, lastMonth: p.lastMonth, currentNumber: p.currentNumber, installments: p.installments, amountCents: p.currentAmountCents, monthsLeft: p.monthsLeft }));
    const activeInstallments = purchases.filter((p) => p.installments > 1 && purchaseView(p, m).currentNumber !== null).length;

    // Metas
    const goals = (await goalSummaries(db, (await visibleGoals(db, user)).filter((g) => !g.archivedAt))).map((g) => ({
      id: g.id,
      name: g.name,
      emoji: g.emoji,
      targetCents: g.targetCents,
      savedCents: g.savedCents,
      percent: g.percent,
    }));

    const outCents = bills.totalCents + invoiceTotal + outsideCents;
    return {
      month: m,
      today,
      incomeCents,
      incomeByPerson,
      outCents,
      balanceCents: incomeCents - outCents,
      paidCents: bills.paidCents + invoicePaid + outsideCents,
      pendingCents: bills.pendingCents + (invoiceTotal - invoicePaid),
      bills,
      invoices: invoices.map((i) => ({ cardId: i.cardId, cardName: i.cardName, totalCents: i.totalCents, dueDate: i.dueDate, paidAt: i.paidAt, inBills: i.inBills })),
      invoiceTotalCents: invoiceTotal,
      expensesOutsideCardCents: outsideCents,
      expensesTotalCents: exps.reduce((s, e) => s + e.amountCents, 0),
      byCategory,
      topExpenses,
      endingSoon,
      activeInstallments,
      goals,
      message: monthMessage(incomeCents, outCents, bills.overdue.length),
    };
  });
}
