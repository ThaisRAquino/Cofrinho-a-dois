import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser, type SessionUser } from '../auth/sessions';
import type { Db } from '../db/client';
import { forecast } from '../lib/forecast';
import { subsByInvoice } from '../lib/subInvoice';
import { parcelIn } from '../lib/finance';
import { and, inArray, isNull, lt } from 'drizzle-orm';
import { billMonths, expenses as expensesTable } from '../db/schema';
import { chargesBetween, visibleSubscriptions } from './subscriptions';
import { brl } from '../lib/money';
import { MONTH_RE, addMonths, spMonth, spToday } from '../lib/time';
import { activeIn, ensureMonths, statusOf, visibleBills } from './bills';
import { invoicesFor, paidInvoiceSet, purchaseView, visiblePurchases } from './cards';
import { isLinked } from '../lib/links';
import { monthRange, visibleExpenses } from './expenses';
import { coupleIncomeTotals } from './incomes';
import { goalSummaries, visibleGoals } from './goals';

/** Mensagem do mês: direta, de acompanhamento financeiro. */
export function monthMessage(incomeCents: number, outCents: number, overdue: number) {
  if (overdue > 0) {
    return { tone: 'alerta', text: `${overdue === 1 ? 'Há 1 conta atrasada' : `Há ${overdue} contas atrasadas`}. Priorize o pagamento para evitar juros.` };
  }
  if (incomeCents === 0) {
    return outCents > 0 ? { tone: 'neutro', text: 'Cadastre as entradas do mês para comparar com as saídas.' } : { tone: 'neutro', text: 'Comece cadastrando entradas, contas e gastos do mês.' };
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

type Owned = { ownerId: string; shared: boolean };

/**
 * Balanço do mês: contas fixas, cartões (contas que pagam fatura de cartão), carnês fora das contas
 * e gastos fora do crédito. Nada conta duas vezes: compra no crédito entra pela conta do cartão.
 */
export async function monthBalance(db: Db, user: SessionUser, m: string, today = spToday()) {
  const allBills = await visibleBills(db, user);
  const bms = await ensureMonths(db, allBills, m);
  const { cards, purchases } = await visiblePurchases(db, user);
  const isCardBill = (b: (typeof allBills)[number]) => cards.some((c) => (c.kind === 'cartao' || c.kind === 'terceiro') && isLinked(b, c));
  const rows = bms.map((bm) => {
    const b = allBills.find((x) => x.id === bm.billId)!;
    return { bm, b, status: statusOf(bm, today), cartao: isCardBill(b) };
  });
  const paidOf = (r: (typeof rows)[number]) => (r.bm.paidAt ? (r.bm.paidAmountCents ?? r.bm.amountCents) : 0);
  const fixRows = rows.filter((r) => !r.cartao);
  const cardRows = rows.filter((r) => r.cartao);
  const fixas = {
    totalCents: fixRows.reduce((s, r) => s + (r.bm.paidAt ? paidOf(r) : r.bm.amountCents), 0),
    paidCents: fixRows.reduce((s, r) => s + paidOf(r), 0),
    pendingCents: fixRows.filter((r) => !r.bm.paidAt && r.status !== 'atrasada').reduce((s, r) => s + r.bm.amountCents, 0),
    overdueCents: fixRows.filter((r) => r.status === 'atrasada').reduce((s, r) => s + r.bm.amountCents, 0),
    count: fixRows.length,
    paidCount: fixRows.filter((r) => r.bm.paidAt).length,
    overdueCount: fixRows.filter((r) => r.status === 'atrasada').length,
  };
  const cartoes = {
    totalCents: cardRows.reduce((s, r) => s + (r.bm.paidAt ? paidOf(r) : r.bm.amountCents), 0),
    paidCents: cardRows.reduce((s, r) => s + paidOf(r), 0),
    pendingCents: cardRows.filter((r) => !r.bm.paidAt).reduce((s, r) => s + r.bm.amountCents, 0),
    overdueCents: cardRows.filter((r) => r.status === 'atrasada').reduce((s, r) => s + r.bm.amountCents, 0),
    items: cardRows.map((r) => ({ billId: r.b.id, name: r.b.name, amountCents: r.bm.paidAt ? paidOf(r) : r.bm.amountCents, paid: !!r.bm.paidAt, dueDate: r.bm.dueDate })),
  };
  // Carnê/boleto que não está em Contas ainda soma pela própria parcela.
  const activeBills = allBills.filter((b) => !b.archivedAt);
  const looseCards = cards.filter((c) => (c.kind === 'carne' || c.kind === 'boleto') && !activeBills.some((b) => isLinked(b, c)));
  const looseInv = (await invoicesFor(db, looseCards, purchases, m)).filter((i) => i.totalCents > 0);
  const carnes = {
    totalCents: looseInv.reduce((s, i) => s + i.totalCents, 0),
    paidCents: looseInv.filter((i) => i.paidAt).reduce((s, i) => s + i.totalCents, 0),
  };
  const [from, to] = monthRange(m);
  const exps = (await visibleExpenses(db, user, from, to)).filter((e) => e.paymentMethod !== 'credito');
  const avulsos = { totalCents: exps.reduce((s, e) => s + e.amountCents, 0), count: exps.length };
  // Assinaturas: no crédito já estão na conta do cartão; fora do cartão somam aqui.
  const { subs, overrides } = await visibleSubscriptions(db, user);
  const subCh = chargesBetween(subs, overrides, from, to);
  const subsOutside = subCh.filter((c) => c.sub.paymentMethod !== 'credito');
  const assinaturas = {
    totalCents: subCh.reduce((s, c) => s + c.amountCents, 0),
    creditCents: subCh.filter((c) => c.sub.paymentMethod === 'credito').reduce((s, c) => s + c.amountCents, 0),
    outsideCents: subsOutside.reduce((s, c) => s + c.amountCents, 0),
    count: subCh.length,
  };

  // Por quem vê: só meu (cadeado) × do casal. O individual do outro nunca aparece aqui.
  const scope = { meuCents: 0, casalCents: 0 };
  const add = (o: Owned, cents: number) => {
    if (o.shared) scope.casalCents += cents;
    else if (o.ownerId === user.id) scope.meuCents += cents;
  };
  for (const r of rows) add(r.b, r.bm.paidAt ? paidOf(r) : r.bm.amountCents);
  for (const i of looseInv) add(i, i.totalCents);
  for (const e of exps) add(e, e.amountCents);
  for (const c of subsOutside) add(c.sub, c.amountCents);

  const totalCents = fixas.totalCents + cartoes.totalCents + carnes.totalCents + avulsos.totalCents + assinaturas.outsideCents;
  const paidCents = fixas.paidCents + cartoes.paidCents + carnes.paidCents + avulsos.totalCents + subsOutside.filter((c) => c.date <= today).reduce((s, c) => s + c.amountCents, 0);
  return { month: m, fixas, cartoes, carnes, avulsos, assinaturas, totalCents, paidCents, pendingCents: totalCents - paidCents, byScope: scope };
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
    // Ficou para trás em meses anteriores (só depois que a conta já estava cadastrada).
    const liveBills = allBills.filter((b) => !b.archivedAt);
    const older = liveBills.length
      ? (await db.select().from(billMonths).where(and(inArray(billMonths.billId, liveBills.map((b) => b.id)), lt(billMonths.month, m), isNull(billMonths.paidAt))))
          .map((bm) => ({ bm, b: liveBills.find((b) => b.id === bm.billId)!, status: statusOf(bm, today) }))
          .filter((r) => r.status === 'atrasada' && activeIn(r.b, r.bm.month) && r.bm.dueDate >= spToday(r.b.createdAt))
      : [];
    const bills = {
      totalCents: billRows.reduce((s, r) => s + r.bm.amountCents, 0),
      paidCents: billRows.filter((r) => r.bm.paidAt).reduce((s, r) => s + (r.bm.paidAmountCents ?? r.bm.amountCents), 0),
      pendingCents: billRows.filter((r) => !r.bm.paidAt).reduce((s, r) => s + r.bm.amountCents, 0),
      count: billRows.length,
      paidCount: billRows.filter((r) => r.bm.paidAt).length,
      overdue: billRows.filter((r) => r.status === 'atrasada').map((r) => ({ id: r.b.id, name: r.b.name, amountCents: r.bm.amountCents, dueDate: r.bm.dueDate })),
      toPay: [...older, ...billRows.filter((r) => !r.bm.paidAt)]
        .sort((a, b) => a.bm.dueDate.localeCompare(b.bm.dueDate))
        .map((r) => ({ id: r.b.id, month: r.bm.month, name: r.b.name, amountCents: r.bm.amountCents, dueDate: r.bm.dueDate, status: r.status })),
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
    const paidSet = await paidInvoiceSet(
      db,
      cards.map((c) => c.id),
    );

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
    // Entradas do casal: o total de cada um entra, inclusive as "só eu" (só o valor somado).
    const incT = await coupleIncomeTotals(db, user, m);
    const incomeCents = incT.totalCents;
    const incomeByPerson = incT.byPerson;

    // Parcelas que terminam este mês ou no próximo
    const endingSoon = purchases
      .map((p) => ({ ...purchaseView(p, m, paidSet), cardName: cards.find((c) => c.id === p.cardId)?.name ?? '' }))
      .filter((p) => !p.finished && p.installments > 1 && (p.lastMonth === m || p.lastMonth === addMonths(m, 1)))
      .map((p) => ({
        id: p.id,
        description: p.description,
        cardName: p.cardName,
        lastMonth: p.lastMonth,
        currentNumber: p.currentNumber,
        installments: p.installments,
        amountCents: p.currentAmountCents,
        monthsLeft: p.monthsLeft,
      }));
    const activeInstallments = purchases.filter((p) => p.installments > 1 && purchaseView(p, m).currentNumber !== null).length;

    // Metas
    const goals = (
      await goalSummaries(
        db,
        (await visibleGoals(db, user)).filter((g) => !g.archivedAt),
      )
    ).map((g) => ({
      id: g.id,
      name: g.name,
      emoji: g.emoji,
      targetCents: g.targetCents,
      savedCents: g.savedCents,
      percent: g.percent,
    }));

    // Balanço do mês e comparação com o mês anterior
    const balance = await monthBalance(db, user, m, today);
    // Saídas = o mesmo total do balanço (conta paga entra pelo valor pago; assinatura fora do cartão também sai).
    const outCents = balance.totalCents;
    const prev = await monthBalance(db, user, addMonths(m, -1), today);
    const diffCents = balance.totalCents - prev.totalCents;
    const vsPrevious = { month: prev.month, totalCents: prev.totalCents, diffCents, diffPct: prev.totalCents ? Math.round((diffCents / prev.totalCents) * 1000) / 10 : null };
    // Previsão das faturas nos próximos 12 meses (parcelas × à vista no crédito)
    const { subs: allSubs, overrides: subOv } = await visibleSubscriptions(db, user);
    const subForecast = subsByInvoice(allSubs, subOv, cards, m, addMonths(m, 11)).map((c) => ({ cardId: c.cardId, month: c.invoiceMonth, amountCents: c.amountCents }));
    const forecastMonths = forecast(
      cards.filter((c) => !c.archivedAt),
      purchases,
      m,
      12,
      subForecast,
    );
    // Cartão de crédito: fatura deste mês (valor lançado em Contas, paga ou não) e
    // o que já foi lançado para a fatura do mês que vem (parcelas + compras + assinaturas).
    // Itens da fatura atual de cada cartão, com aviso de possível duplicado.
    const nextM = addMonths(m, 1);
    const fromGastos = new Set(
      purchases.length
        ? (await db.select({ pid: expensesTable.purchaseId }).from(expensesTable).where(and(inArray(expensesTable.purchaseId, purchases.map((p) => p.id)), isNull(expensesTable.deletedAt)))).map((x) => x.pid)
        : [],
    );
    const nextSubs = subsByInvoice(allSubs, subOv, cards, nextM, nextM);
    const itemsOf = (cardId: string) => {
      const list: { kind: 'parcela' | 'compra' | 'assinatura'; id: string; description: string; number: number | null; of: number | null; amountCents: number; source: 'Parcelas' | 'Gastos' | 'Assinaturas'; duplicate: boolean }[] = [];
      for (const p of purchases.filter((x) => x.cardId === cardId)) {
        const x = parcelIn(p, nextM);
        if (!x) continue;
        list.push({ kind: p.installments > 1 ? 'parcela' : 'compra', id: p.id, description: p.description, number: p.installments > 1 ? x.number : null, of: p.installments > 1 ? p.installments : null, amountCents: x.amountCents, source: fromGastos.has(p.id) ? 'Gastos' : 'Parcelas', duplicate: false });
      }
      for (const c of nextSubs.filter((x) => x.sub.cardId === cardId)) list.push({ kind: 'assinatura', id: c.sub.id, description: c.sub.name, number: null, of: null, amountCents: c.amountCents, source: 'Assinaturas', duplicate: false });
      // Possível duplicado: mesmo nome, ou parcelado com mesmo valor e mesmo nº de parcelas.
      const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
      for (const a of list)
        for (const b of list) {
          if (a === b) continue;
          const sameName = norm(a.description) === norm(b.description) && a.amountCents === b.amountCents;
          const sameParcel = a.kind === 'parcela' && b.kind === 'parcela' && a.amountCents === b.amountCents && a.of === b.of;
          if (sameName || sameParcel) a.duplicate = true;
        }
      return list.sort((a, b) => b.amountCents - a.amountCents);
    };
    const creditCards = cards
      .filter((c) => !c.archivedAt && (c.kind === 'cartao' || c.kind === 'terceiro'))
      .map((c) => {
        const bill = billRows.find((r) => isLinked(r.b, c));
        const now = forecastMonths[0]?.byCard.find((x) => x.cardId === c.id);
        const next = forecastMonths[1]?.byCard.find((x) => x.cardId === c.id);
        return {
          cardId: c.id,
          cardName: c.name,
          kind: c.kind,
          thisMonth: {
            billCents: bill ? (bill.bm.paidAt ? (bill.bm.paidAmountCents ?? bill.bm.amountCents) : bill.bm.amountCents) : null,
            paid: !!bill?.bm.paidAt,
            dueDate: bill?.bm.dueDate ?? null,
            launchedCents: now?.totalCents ?? 0,
          },
          nextMonth: {
            items: itemsOf(c.id),
            launchedCents: next?.totalCents ?? 0,
            parcelasCents: next?.parcelasCents ?? 0,
            avulsosCents: next?.avulsosCents ?? 0,
            assinaturasCents: next?.assinaturasCents ?? 0,
          },
        };
      })
      .filter((c) => c.thisMonth.billCents !== null || c.thisMonth.launchedCents > 0 || c.nextMonth.launchedCents > 0);
    const credit = {
      month: m,
      nextMonth: addMonths(m, 1),
      cards: creditCards,
      thisMonthCents: creditCards.reduce((s, c) => s + (c.thisMonth.billCents ?? c.thisMonth.launchedCents), 0),
      thisMonthPaidCents: creditCards.filter((c) => c.thisMonth.paid).reduce((s, c) => s + (c.thisMonth.billCents ?? 0), 0),
      nextMonthCents: creditCards.reduce((s, c) => s + c.nextMonth.launchedCents, 0),
    };
    return {
      month: m,
      today,
      credit,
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
      balance,
      vsPrevious,
      forecast: forecastMonths,
      message: monthMessage(incomeCents, outCents, bills.overdue.length),
    };
  });
}
