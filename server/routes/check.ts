import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { and, inArray, isNull } from 'drizzle-orm';
import { billMonths, expenses } from '../db/schema';
import { requireUser, type SessionUser } from '../auth/sessions';
import type { Db } from '../db/client';
import { MONTH_RE, addMonths, monthDiff, spMonth } from '../lib/time';
import { visibleBills } from './bills';
import { visibleCards, visiblePurchases } from './cards';
import { monthRange } from './expenses';
import { visibleSubscriptions } from './subscriptions';
import { canSee } from '../lib/items';
import { subsByInvoice } from '../lib/subInvoice';
import { isLinked } from '../lib/links';

/**
 * Conferidor dos cálculos: refaz as contas do jeito mais simples possível, direto dos lançamentos,
 * e compara com o que as telas mostram (as mesmas respostas que o app recebe).
 * Não grava nada. Se algo não bater, mostra onde.
 */
export interface Check {
  area: string;
  title: string;
  expectedCents: number;
  shownCents: number;
  ok: boolean;
  how: string;
}

const check = (area: string, title: string, expectedCents: number, shownCents: number, how: string): Check => ({
  area,
  title,
  expectedCents,
  shownCents,
  ok: expectedCents === shownCents,
  how,
});

/** Parcela i (0..n-1) de um total, feita aqui de novo: a sobra do arredondamento vai na 1ª. */
function parcela(totalCents: number, n: number, i: number) {
  const base = Math.floor(totalCents / n);
  return i === 0 ? totalCents - base * (n - 1) : base;
}

/** O que cai na fatura de cada cartão num mês, refeito compra a compra. */
async function invoiceByCard(db: Db, user: SessionUser, month: string) {
  const { cards, purchases } = await visiblePurchases(db, user);
  const out = new Map<string, number>();
  for (const p of purchases) {
    const i = monthDiff(p.firstMonth, month);
    const cai = i >= 0 && i < p.installments - (p.prepaid ?? 0);
    if (cai) out.set(p.cardId, (out.get(p.cardId) ?? 0) + parcela(p.totalCents, p.installments, i));
  }
  const { subs, overrides } = await visibleSubscriptions(db, user);
  const [from, to] = monthRange(month);
  for (const c of subsByInvoice(subs, overrides, cards, month, month)) out.set(c.cardId, (out.get(c.cardId) ?? 0) + c.amountCents);
  return { cards, out };
}

export async function runChecks(app: FastifyInstance, req: FastifyRequest, user: SessionUser, m: string) {
  const { db } = app.deps;
  const headers: Record<string, string> = {};
  if (req.headers.cookie) headers.cookie = req.headers.cookie;
  if (req.headers.authorization) headers.authorization = req.headers.authorization;
  const ask = async (url: string) => {
    const r = await app.inject({ method: 'GET', url, headers });
    if (r.statusCode !== 200) throw new Error(`${url}: ${r.statusCode}`);
    return r.json();
  };
  const d = await ask(`/api/dashboard?month=${m}`);
  const g = await ask(`/api/expenses?month=${m}`);
  const b = d.balance;
  const checks: Check[] = [];

  // 1. Balanço do mês: as partes somam o total, pago + falta = total, só meu + casal = total.
  const partes = b.fixas.totalCents + b.cartoes.totalCents + b.carnes.totalCents + b.avulsos.totalCents + b.assinaturas.outsideCents;
  checks.push(check('Balanço do mês', 'Total = contas fixas + cartões + carnês + gastos fora do cartão + assinaturas fora do cartão', partes, b.totalCents, 'Soma das linhas do balanço.'));
  checks.push(check('Balanço do mês', 'Já pago + falta pagar = total', b.totalCents, b.paidCents + b.pendingCents, 'Soma do pago com o que falta.'));
  checks.push(check('Balanço do mês', 'Só meu + do casal = total', b.totalCents, b.byScope.meuCents + b.byScope.casalCents, 'Tudo que você vê é seu ou do casal.'));

  // 2. Contas do mês, direto das contas cadastradas.
  const myBills = await visibleBills(db, user);
  const bms = myBills.length ? await db.select().from(billMonths).where(inArray(billMonths.billId, myBills.map((x) => x.id))) : [];
  const contasMes = bms.filter((x) => x.month === m).reduce((s, x) => s + (x.paidAt ? (x.paidAmountCents ?? x.amountCents) : x.amountCents), 0);
  checks.push(check('Contas', 'Contas do mês (fixas + faturas em Contas)', contasMes, b.fixas.totalCents + b.cartoes.totalCents, 'Soma de cada conta do mês; paga conta pelo valor pago.'));

  // 3. Gastos: crédito nunca soma em dobro; abas batem com os lançamentos.
  const [from, to] = monthRange(m);
  const exps = (await db.select().from(expenses).where(and(isNull(expenses.deletedAt)))).filter((e) => e.coupleId === user.coupleId && canSee(e, user) && e.date >= from && e.date <= to);
  const fora = exps.filter((e) => e.paymentMethod !== 'credito').reduce((s, e) => s + e.amountCents, 0);
  checks.push(check('Gastos', 'Gastos fora do cartão no balanço (crédito fica de fora, entra pela fatura)', fora, b.avulsos.totalCents, 'Soma dos gastos do mês que não são no crédito.'));
  checks.push(check('Gastos', 'Total da aba Gastos', exps.reduce((s, e) => s + e.amountCents, 0), g.totals.expensesCents, 'Soma de todos os gastos do mês.'));
  checks.push(
    check(
      'Gastos',
      'Pix/débito + crédito + outros = total da aba Gastos (com assinaturas)',
      g.totals.totalCents,
      g.totals.pixDebitoCents + g.totals.creditCents + g.totals.outrosCents,
      'As três caixinhas do topo somam o total.',
    ),
  );

  // 4. Cartão de crédito: fatura atual (mês que vem) e a deste mês, refeitas compra a compra.
  const next = addMonths(m, 1);
  const agora = await invoiceByCard(db, user, next);
  const credito = agora.cards.filter((c) => !c.archivedAt && (c.kind === 'cartao' || c.kind === 'terceiro'));
  for (const c of credito) {
    const shown = d.credit.cards.find((x: { cardId: string }) => x.cardId === c.id)?.nextMonth.launchedCents ?? 0;
    checks.push(check('Cartão de crédito', `Fatura atual do ${c.name}`, agora.out.get(c.id) ?? 0, shown, 'Parcela de cada compra que cai nessa fatura + assinaturas no cartão.'));
  }
  checks.push(
    check(
      'Cartão de crédito',
      'Fatura atual, todos os cartões',
      credito.reduce((s, c) => s + (agora.out.get(c.id) ?? 0), 0),
      d.credit.nextMonthCents,
      'Soma das faturas atuais.',
    ),
  );

  // 4b. Conta do cartão em Contas acompanha a fatura lançada (quando automática).
  const contasNext = await ask(`/api/bills?month=${next}`);
  for (const bill of contasNext.items as { name: string; cardId: string | null; followsCard?: boolean; month: { amountCents: number; paidAt: string | null; manualAmount: boolean } }[]) {
    if (!bill.followsCard || bill.month.paidAt || bill.month.manualAmount) continue;
    const c = credito.find((k) => isLinked({ ...bill, coupleId: user.coupleId }, k));
    const launched = c ? (agora.out.get(c.id) ?? 0) : 0;
    if (!launched) continue;
    checks.push(check('Cartão de crédito', `Conta "${bill.name}" em Contas acompanha a fatura`, launched, bill.month.amountCents, 'Valor automático da conta do cartão = fatura lançada.'));
  }
  // 4c. Itens que parecem lançados em dobro.
  const dup = (d.credit.cards as { nextMonth: { items: { duplicate: boolean; amountCents: number }[] } }[]).flatMap((k) => k.nextMonth.items).filter((i) => i.duplicate);
  checks.push(check('Cartão de crédito', 'Nada lançado em dobro na fatura atual', 0, dup.reduce((s2, i) => s2 + i.amountCents, 0), 'Mesmo nome e valor, ou parcelado com mesmo valor e nº de parcelas, no mesmo cartão.'));

  // 5. Previsão: cada mês soma os cartões, e bate com a conta refeita.
  for (let k = 0; k < Math.min(3, d.forecast.length); k++) {
    const f = d.forecast[k];
    const ref = await invoiceByCard(db, user, f.month);
    const cardIds = new Set((await visibleCards(db, user)).filter((c) => !c.archivedAt).map((c) => c.id));
    const esperado = [...ref.out.entries()].filter(([id]) => cardIds.has(id)).reduce((s, [, v]) => s + v, 0);
    checks.push(check('Parcelas', `Previsão da fatura de ${f.month}`, esperado, f.totalCents, 'Parcelas, compras no crédito e assinaturas daquele mês.'));
  }

  // 6. Entradas x saídas.
  checks.push(check('Entradas x saídas', 'Saídas = total do balanço do mês', b.totalCents, d.outCents, 'O mesmo total nas duas contas.'));
  checks.push(check('Entradas x saídas', 'Saldo = entradas − saídas', d.incomeCents - d.outCents, d.balanceCents, 'Entradas menos saídas do mês.'));

  return { month: m, ok: checks.every((c) => c.ok), checkedAt: new Date().toISOString(), checks };
}

export async function checkRoutes(app: FastifyInstance) {
  app.get('/api/check', async (req) => {
    const user = requireUser(req);
    const q = z.object({ month: z.string().regex(MONTH_RE).optional() }).parse(req.query);
    return runChecks(app, req, user, q.month ?? spMonth());
  });
}
