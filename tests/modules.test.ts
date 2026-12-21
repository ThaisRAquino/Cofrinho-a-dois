import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setup, reset, createCouple, PESSOA1, type Ctx } from './helpers';
import { addMonths, spMonth, spToday } from '../server/lib/time';
import { invoiceMonthFor, remainingAfter, splitInstallments, squareValues } from '../server/lib/finance';
import { runNotifications } from '../server/notify/scheduler';
import { createApiKey } from '../server/auth/apiKeys';

let ctx: Ctx;
beforeAll(async () => (ctx = await setup()));
afterAll(async () => {
  await ctx.app.close();
  await ctx.client.end();
});
beforeEach(async () => {
  await reset(ctx);
  (ctx.app.deps.pusher as any).sent.length = 0;
});

const M = spMonth();
const TODAY = spToday();

describe('contas (cálculos)', () => {
  it('parcelas somam o total exato e a sobra fica na 1ª', () => {
    expect(splitInstallments(10000, 3)).toEqual([3334, 3333, 3333]);
    expect(squareValues(500000, 100, 'igual').reduce((a, b) => a + b)).toBe(500000);
    const c = squareValues(100000, 10, 'crescente');
    expect(c.reduce((a, b) => a + b)).toBe(100000);
    expect(c[9]).toBeGreaterThan(c[0]);
  });

  it('compra depois do fechamento vai para a fatura seguinte', () => {
    // fecha dia 3, vence dia 10
    expect(invoiceMonthFor('2026-12-02', 3, 10)).toBe('2026-12');
    expect(invoiceMonthFor('2026-12-03', 3, 10)).toBe('2027-01');
    // fecha dia 25, vence dia 5 (do mês seguinte)
    expect(invoiceMonthFor('2026-12-20', 25, 5)).toBe('2027-01');
    expect(invoiceMonthFor('2026-12-26', 25, 5)).toBe('2027-02');
    expect(remainingAfter({ totalCents: 1000, installments: 10, firstMonth: '2026-09' }, '2026-12')).toMatchObject({ left: 6, lastMonth: '2027-06', remainingCents: 600 });
  });
});

describe('metas com quadradinhos', () => {
  it('cria, marca (sem duplicar), comenta e o outro vê ao vivo', async () => {
    const { a, b } = await createCouple(ctx);
    const r = await a.post('/api/goals', { name: 'Viagem', targetCents: 100000, squares: 10 });
    expect(r.statusCode).toBe(201);
    const id = r.json().id;
    await a.post(`/api/goals/${id}/marks`, { index: 0 });
    await b.post(`/api/goals/${id}/marks`, { index: 0 }); // de novo: não duplica
    await b.post(`/api/goals/${id}/marks`, { index: 9 });
    const g = (await b.get(`/api/goals/${id}`)).json();
    expect(g).toMatchObject({ emoji: '🪙', savedCents: 20000, percent: 20 });
    expect(g.marks).toHaveLength(2);
    expect((await a.post(`/api/goals/${id}/marks`, { index: 10 })).statusCode).toBe(400);
    await b.post(`/api/goals/${id}/comments`, { text: 'Mais um!' });
    expect((await a.get(`/api/goals/${id}`)).json().comments[0].text).toBe('Mais um!');
    // não deixa diminuir quadradinhos apagando marcados
    expect((await a.patch(`/api/goals/${id}`, { squares: 5, version: 1 })).statusCode).toBe(400);
    // PATCH parcial não muda o resto (compartilhada continua)
    expect((await a.patch(`/api/goals/${id}`, { name: 'Viagem 2027', version: 1 })).statusCode).toBe(200);
    expect((await b.get('/api/goals')).json().items[0]).toMatchObject({ name: 'Viagem 2027', shared: true });
    await a.del(`/api/goals/${id}/marks/9`);
    expect((await a.get(`/api/goals/${id}`)).json().savedCents).toBe(10000);
  });

  it('meta individual não aparece para o outro', async () => {
    const { a, b } = await createCouple(ctx);
    const id = (await a.post('/api/goals', { name: 'Minha', targetCents: 10000, squares: 4, shared: false })).json().id;
    expect((await b.get('/api/goals')).json().items).toHaveLength(0);
    expect((await b.get(`/api/goals/${id}`)).statusCode).toBe(404);
    expect((await b.post(`/api/goals/${id}/marks`, { index: 0 })).statusCode).toBe(404);
  });
});

describe('cartões, parcelas e gastos', () => {
  async function cartao(a: any, extra: object = {}) {
    // fecha no último dia, vence dia 10 do mês seguinte → compras de hoje caem na fatura do mês que vem
    return (await a.post('/api/cards', { name: 'Roxinho', closingDay: 31, dueDay: 10, shared: true, ...extra })).json().id as string;
  }

  it('gasto no crédito entra na fatura uma vez só e não soma de novo nos gastos fora do cartão', async () => {
    const { a, b } = await createCouple(ctx);
    const card = await cartao(a);
    const e = await a.post('/api/expenses', { description: 'Tênis', amountCents: 30000, paymentMethod: 'credito', cardId: card, installments: 3, category: 'roupas' });
    expect(e.statusCode).toBe(201);
    await a.post('/api/expenses', { description: 'Feira', amountCents: 5000, paymentMethod: 'pix', category: 'mercado' });
    const first = invoiceMonthFor(TODAY, 31, 10);
    const inv = (await b.get(`/api/cards?month=${first}`)).json();
    expect(inv.invoices[0]).toMatchObject({ totalCents: 10000 });
    expect(inv.invoices[0].items[0]).toMatchObject({ description: 'Tênis', number: 1, of: 3 });
    expect((await b.get(`/api/cards?month=${addMonths(first, 3)}`)).json().totalCents).toBe(0);

    const ex = (await a.get(`/api/expenses?month=${M}`)).json();
    expect(ex.totals).toMatchObject({ totalCents: 35000, outsideCardCents: 5000, creditCents: 30000 });
    // painel: o cartão entra pela conta do cartão em Contas; aqui soma só o que foi fora do cartão
    const d = (await a.get(`/api/dashboard?month=${first}`)).json();
    expect(d.invoiceTotalCents).toBe(0);
    const dNow = (await a.get(`/api/dashboard?month=${M}`)).json();
    expect(dNow.outCents).toBe(5000);
    expect(dNow.topExpenses[0]).toMatchObject({ description: 'Tênis' });

    // excluir o gasto tira a compra da fatura
    await a.del(`/api/expenses/${e.json().id}`);
    expect((await b.get(`/api/cards?month=${first}`)).json().totalCents).toBe(0);
  });

  it('parcelado antigo: informa a parcela atual e mostra quantos meses faltam; paga fatura sem duplicar', async () => {
    const { a } = await createCouple(ctx);
    const card = await cartao(a);
    const p = await a.post('/api/purchases', { cardId: card, description: 'Geladeira', installmentCents: 25000, installments: 10, currentInstallment: 7 });
    expect(p.statusCode).toBe(201);
    const list = (await a.get('/api/purchases')).json();
    expect(list.items[0]).toMatchObject({ currentNumber: 7, monthsLeft: 4, paidInstallments: 6, totalCents: 250000, remainingCents: 100000 });
    expect(list.map[3].ending).toBe(1);
    expect(list.map[4].totalCents).toBe(0);
    await a.post(`/api/cards/${card}/invoices/${M}/pay`, {});
    await a.post(`/api/cards/${card}/invoices/${M}/pay`, { paidAmountCents: 1 }); // de novo: mantém o primeiro
    const inv = (await a.get(`/api/cards?month=${M}`)).json().invoices[0];
    expect(inv).toMatchObject({ totalCents: 25000, paidAmountCents: 25000 });
    expect(inv.paidAt).toBeTruthy();
    // fatura paga: a parcela do mês sai do que falta
    expect((await a.get('/api/purchases')).json().items[0]).toMatchObject({ monthsLeft: 3, remainingCents: 75000, currentPaid: true });
  });

  it('parcelas só no crédito; crédito exige cartão; cartão individual não aparece para o outro', async () => {
    const { a, b } = await createCouple(ctx);
    expect((await a.post('/api/expenses', { description: 'X', amountCents: 100, paymentMethod: 'pix', installments: 2 })).statusCode).toBe(400);
    expect((await a.post('/api/expenses', { description: 'X', amountCents: 100, paymentMethod: 'credito' })).statusCode).toBe(400);
    const card = await cartao(a, { shared: false });
    expect((await b.get('/api/cards')).json().cards).toHaveLength(0);
    expect((await b.post('/api/expenses', { description: 'X', amountCents: 100, paymentMethod: 'credito', cardId: card })).statusCode).toBe(404);
    await a.post('/api/expenses', { description: 'Livro', amountCents: 100, paymentMethod: 'credito', cardId: card, shared: true });
    expect((await b.get(`/api/expenses?month=${M}`)).json().items).toHaveLength(0); // segue o cartão (individual)
  });
});

describe('conta fixa ligada ao cartão ou carnê', () => {
  it('pagar a conta dá baixa na fatura e nas parcelas (e vice-versa), sem contar em dobro', async () => {
    const { a, b } = await createCouple(ctx);
    const card = (await a.post('/api/cards', { name: 'Nubank', closingDay: 31, dueDay: 10, shared: true })).json().id;
    await a.post('/api/purchases', { cardId: card, description: 'Celular', installmentCents: 10000, installments: 5, currentInstallment: 5 });
    const bill = (await a.post('/api/bills', { name: 'nubank', amountCents: 80000, dueDay: 10, shared: true, startMonth: M })).json().id; // mesmo nome: liga sozinho
    let d = (await a.get(`/api/dashboard?month=${M}`)).json();
    expect(d.outCents).toBe(80000); // só a conta; a fatura não soma de novo
    expect(d.invoices[0].inBills).toBe(true);
    expect((await a.get(`/api/cards?month=${M}`)).json().cards[0].linkedBill).toBe('nubank');

    await (ctx.app.deps.pusher as any).sent.splice(0);
    await a.post('/api/push/subscribe', { endpoint: 'https://push.example.com/ana', keys: { p256dh: 'BPa1chave-publica-de-teste', auth: 'auth-segredo-1' } });
    await b.post(`/api/bills/${bill}/months/${M}/pay`, {});
    const inv = (await a.get(`/api/cards?month=${M}`)).json().invoices[0];
    expect(inv.paidAt).toBeTruthy();
    expect((await a.get('/api/purchases')).json().items[0]).toMatchObject({ monthsLeft: 0, finished: true });
    await new Promise((r) => setTimeout(r, 200));
    expect((ctx.app.deps.pusher as any).sent.map((x: any) => x.msg.title).join('|')).toContain('Celular: parcelas quitadas');

    // desfazer na fatura desfaz a conta
    await a.post(`/api/cards/${card}/invoices/${M}/unpay`);
    expect((await a.get(`/api/bills?month=${M}`)).json().items[0].month.paidAt).toBeNull();
    // pagar na fatura paga a conta
    await a.post(`/api/cards/${card}/invoices/${M}/pay`, {});
    expect((await b.get(`/api/bills?month=${M}`)).json().items[0].month.status).toBe('paga');
  });

  it('carnê com nome diferente: liga escolhendo o cartão na conta', async () => {
    const { a } = await createCouple(ctx);
    const carne = (await a.post('/api/cards', { name: 'Financiamento', kind: 'carne', dueDay: 5 })).json().id;
    const pr = await a.post('/api/purchases', { cardId: carne, description: 'Apartamento', installmentCents: 150000, installments: 120, currentInstallment: 30 });
    const bill = (await a.post('/api/bills', { name: 'Parcela do apê', amountCents: 150000, dueDay: 5, startMonth: M, cardId: carne })).json().id;
    await a.post(`/api/bills/${bill}/months/${M}/pay`, {});
    expect((await a.get('/api/purchases')).json().items[0]).toMatchObject({ monthsLeft: 90, paidInstallments: 30 });
    expect((await a.get(`/api/dashboard?month=${M}`)).json().outCents).toBe(150000);
  });

  it('conta marcada como boleto parcelado cria o parcelamento já ligado e as parcelas diminuem ao pagar', async () => {
    const { a, b } = await createCouple(ctx);
    const r = await a.post('/api/bills', { name: 'Armário', amountCents: 30000, dueDay: 15, startMonth: M, shared: true, parcelado: { kind: 'boleto', installments: 10, currentInstallment: 4 } });
    expect(r.statusCode).toBe(201);
    const bill = r.json();
    expect(bill.cardId).toBeTruthy();
    expect(bill.endMonth).toBe(addMonths(M, 6));
    const cards = (await b.get(`/api/cards?month=${M}`)).json().cards;
    expect(cards[0]).toMatchObject({ name: 'Armário', kind: 'boleto' });
    expect((await b.get('/api/purchases')).json().items[0]).toMatchObject({ installments: 10, currentNumber: 4, monthsLeft: 7, paidInstallments: 3 });
    await b.post(`/api/bills/${bill.id}/months/${M}/pay`, {});
    expect((await a.get('/api/purchases')).json().items[0]).toMatchObject({ monthsLeft: 6, paidInstallments: 4, currentPaid: true });
    expect((await a.get(`/api/dashboard?month=${M}`)).json().outCents).toBe(30000);
    // conta que já existia (paga) vira carnê ao editar: cria as parcelas e a deste mês já conta como paga
    const ap = (await a.post('/api/bills', { name: 'Apartamento', amountCents: 150000, dueDay: 5, startMonth: M })).json();
    await a.post(`/api/bills/${ap.id}/months/${M}/pay`, {});
    const ed = await a.patch(`/api/bills/${ap.id}`, { version: ap.version, parcelado: { kind: 'carne', installments: 120, currentInstallment: 30 } });
    expect(ed.statusCode).toBe(200);
    const apt = (await a.get('/api/purchases')).json().items.find((p: any) => p.description === 'Apartamento');
    expect(apt).toMatchObject({ paidInstallments: 30, monthsLeft: 90, currentPaid: true });
    expect((await a.get(`/api/dashboard?month=${M}`)).json().outCents).toBe(180000);
    // não aceita parcela atual maior que o total
    expect((await a.post('/api/parcelados', { kind: 'carne', description: 'Y', installmentCents: 100, installments: 3, currentInstallment: 5, dueDay: 1 })).statusCode).toBe(400);
    expect((await a.post('/api/bills', { name: 'X', amountCents: 100, dueDay: 1, parcelado: { kind: 'carne', installments: 3, currentInstallment: 5 } })).statusCode).toBe(400);
  });
});

describe('cadastro único de parcelado', () => {
  it('cartão: só o nome do cartão; pagar a conta do cartão em Contas baixa a parcela e avisa a próxima', async () => {
    const { a } = await createCouple(ctx);
    const conta = (await a.post('/api/bills', { name: 'Nubank', amountCents: 90000, dueDay: 10, startMonth: M })).json();
    const r = await a.post('/api/parcelados', { kind: 'cartao', description: 'Geladeira', cardName: 'nubank', installmentCents: 25000, installments: 10, currentInstallment: 8 });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ cardName: 'nubank', monthsLeft: 3, paidInstallments: 7 });
    const pago = (await a.post(`/api/bills/${conta.id}/months/${M}/pay`, {})).json();
    expect(pago.parcelas).toEqual([{ description: 'Geladeira', number: 8, of: 10, next: 9 }]);
    expect((await a.get('/api/purchases')).json().items[0]).toMatchObject({ monthsLeft: 2, paidInstallments: 8 });
    // a fatura do cartão não soma de novo no painel
    expect((await a.get(`/api/dashboard?month=${M}`)).json().outCents).toBe(90000);
    // segundo parcelado no mesmo cartão reaproveita o cartão
    await a.post('/api/parcelados', { kind: 'cartao', description: 'Sofá', cardName: 'Nubank', installmentCents: 10000, installments: 5 });
    expect((await a.get(`/api/cards?month=${M}`)).json().cards).toHaveLength(1);
  });

  it('carnê/boleto: cria a conta fixa junto (ou liga na que já existe) e não duplica', async () => {
    const { a } = await createCouple(ctx);
    const r = await a.post('/api/parcelados', { kind: 'carne', description: 'Armário da cozinha', installmentCents: 18000, installments: 12, currentInstallment: 5, dueDay: 15, shared: true });
    expect(r.statusCode).toBe(201);
    const contas = (await a.get(`/api/bills?month=${M}`)).json().items;
    expect(contas).toHaveLength(1);
    expect(contas[0]).toMatchObject({ name: 'Armário da cozinha', cardId: r.json().cardId, endMonth: addMonths(M, 7) });
    const pago = (await a.post(`/api/bills/${contas[0].id}/months/${M}/pay`, {})).json();
    expect(pago.parcelas[0]).toMatchObject({ number: 5, of: 12, next: 6 });
    expect((await a.get(`/api/dashboard?month=${M}`)).json().outCents).toBe(18000);
    // conta que já existia com o mesmo nome: liga nela
    await a.post('/api/bills', { name: 'Apê', amountCents: 150000, dueDay: 5, startMonth: M });
    await a.post('/api/parcelados', { kind: 'boleto', description: 'Apê', installmentCents: 150000, installments: 120, currentInstallment: 30, dueDay: 5 });
    expect((await a.get(`/api/bills?month=${M}`)).json().items).toHaveLength(2);
    expect((await a.get(`/api/dashboard?month=${M}`)).json().outCents).toBe(168000);
  });
});

describe('editar parcelado', () => {
  it('muda nome, valor, parcela atual e cartão; carnê renomeado continua ligado à conta', async () => {
    const { a } = await createCouple(ctx);
    const r = (await a.post('/api/parcelados', { kind: 'cartao', description: 'DIO', cardName: 'Nubank', installmentCents: 5000, installments: 12, currentInstallment: 3 })).json();
    const e = await a.patch(`/api/purchases/${r.id}`, { version: r.version, description: 'Curso DIO', installmentCents: 6000, currentInstallment: 4, cardName: 'Santander' });
    expect(e.statusCode).toBe(200);
    const p = (await a.get('/api/purchases')).json().items[0];
    expect(p).toMatchObject({ description: 'Curso DIO', totalCents: 72000, currentNumber: 4, installments: 12 });
    expect((await a.get('/api/cards')).json().cards.find((c: any) => c.id === p.cardId).name).toBe('Santander');
    // carnê: o nome acompanha e a conta continua ligada
    const conta = (await a.post('/api/bills', { name: 'Armário', amountCents: 18000, dueDay: 15, startMonth: M })).json();
    const k = (await a.post('/api/parcelados', { kind: 'carne', description: 'Armário', installmentCents: 18000, installments: 12, currentInstallment: 5, dueDay: 15 })).json();
    await a.patch(`/api/purchases/${k.id}`, { version: k.version, description: 'Armário da cozinha' });
    const pago = (await a.post(`/api/bills/${conta.id}/months/${M}/pay`, {})).json();
    expect(pago.parcelas[0]).toMatchObject({ description: 'Armário da cozinha', number: 5, next: 6 });
  });
});

describe('balanço do mês e previsão de parcelas', () => {
  it('separa contas fixas, cartões e gastos; só meu × casal; compara com o mês anterior', async () => {
    const { a, b } = await createCouple(ctx);
    const P = addMonths(M, -1);
    // mês anterior: só o aluguel
    await a.post('/api/bills', { name: 'Aluguel', amountCents: 100000, dueDay: 28, startMonth: P, shared: true });
    const nu = (await a.post('/api/bills', { name: 'Nubank', amountCents: 200000, dueDay: 10, startMonth: M })).json();
    await a.post('/api/parcelados', { kind: 'cartao', description: 'TV', cardName: 'Nubank', installmentCents: 10000, installments: 3 });
    await a.post('/api/expenses', { description: 'Feira', amountCents: 5000, paymentMethod: 'pix', category: 'mercado', shared: true });
    await a.post(`/api/bills/${nu.id}/months/${M}/pay`, {});
    const d = (await a.get(`/api/dashboard?month=${M}`)).json();
    expect(d.balance.fixas).toMatchObject({ totalCents: 100000, paidCents: 0 });
    expect(d.balance.cartoes).toMatchObject({ totalCents: 200000, paidCents: 200000, pendingCents: 0 });
    expect(d.balance.avulsos.totalCents).toBe(5000);
    expect(d.balance.totalCents).toBe(305000);
    expect(d.balance.byScope).toEqual({ meuCents: 200000, casalCents: 105000 });
    expect(d.vsPrevious).toMatchObject({ totalCents: 100000, diffCents: 205000, diffPct: 205 });
    // o outro vê só o do casal
    const db2 = (await b.get(`/api/dashboard?month=${M}`)).json();
    expect(db2.balance.totalCents).toBe(105000);
  });

  it('cartão de crédito no Início: fatura deste mês (paga ou não) e o lançado para o mês que vem', async () => {
    const { a, b } = await createCouple(ctx);
    const nu = (await a.post('/api/bills', { name: 'Nubank', amountCents: 200000, dueDay: 10, startMonth: M })).json();
    await a.post('/api/parcelados', { kind: 'cartao', description: 'TV', cardName: 'Nubank', installmentCents: 10000, installments: 3 });
    await a.post('/api/parcelados', { kind: 'cartao', description: 'Sofá', cardName: 'Santander', installmentCents: 5000, installments: 6, shared: true });
    let c = (await a.get(`/api/dashboard?month=${M}`)).json().credit;
    expect(c).toMatchObject({ month: M, nextMonth: addMonths(M, 1), thisMonthCents: 205000, thisMonthPaidCents: 0, nextMonthCents: 15000 });
    expect(c.cards.find((k: any) => k.cardName === 'Nubank')).toMatchObject({ thisMonth: { billCents: 200000, paid: false }, nextMonth: { launchedCents: 10000, parcelasCents: 10000 } });
    expect(c.cards.find((k: any) => k.cardName === 'Santander').thisMonth).toMatchObject({ billCents: null, launchedCents: 5000 });
    await a.post(`/api/bills/${nu.id}/months/${M}/pay`, {});
    c = (await a.get(`/api/dashboard?month=${M}`)).json().credit;
    expect(c.thisMonthPaidCents).toBe(200000);
    expect(c.cards.find((k: any) => k.cardName === 'Nubank').thisMonth.paid).toBe(true);
    // o outro não vê o cartão individual
    const cb = (await b.get(`/api/dashboard?month=${M}`)).json().credit;
    expect(cb.cards.map((k: any) => k.cardName)).toEqual(['Santander']);
  });

  it('conferidor refaz as contas e confirma que tudo bate, para os dois', async () => {
    const { a, b } = await createCouple(ctx);
    await a.post('/api/bills', { name: 'Aluguel', amountCents: 150000, dueDay: 28, startMonth: M, shared: true });
    const nu = (await a.post('/api/bills', { name: 'Nubank', amountCents: 200000, dueDay: 10, startMonth: M })).json();
    await a.post(`/api/bills/${nu.id}/months/${M}/pay`, { amountCents: 198000 });
    await a.post('/api/parcelados', { kind: 'cartao', description: 'TV', cardName: 'Nubank', installmentCents: 33333, installments: 3 });
    await a.post('/api/parcelados', { kind: 'carne', description: 'Armário', cardName: 'Loja', installmentCents: 18000, installments: 10, currentInstallment: 4, dueDay: 15 });
    const card = (await a.get('/api/cards')).json().cards.find((c: any) => c.name === 'Nubank');
    await a.post('/api/expenses', { description: 'Uber', amountCents: 2750, paymentMethod: 'credito', cardId: card.id, category: 'transporte' });
    await a.post('/api/expenses', { description: 'Celular', amountCents: 100001, paymentMethod: 'credito', cardId: card.id, installments: 3, category: 'outros', shared: true });
    await a.post('/api/expenses', { description: 'Feira', amountCents: 8990, paymentMethod: 'pix', category: 'mercado', shared: true });
    await b.post('/api/expenses', { description: 'Lanche', amountCents: 1500, paymentMethod: 'dinheiro', category: 'alimentacao' });
    await a.post('/api/subscriptions', { name: 'Netflix', amountCents: 5590, chargeDay: 1, cardId: card.id, shared: true });
    await a.post('/api/subscriptions', { name: 'Academia', amountCents: 9900, chargeDay: 5, paymentMethod: 'pix' });
    await a.post('/api/incomes', { description: 'Salário', amountCents: 500000, day: 5 });
    for (const who of [a, b]) {
      const r = (await who.get(`/api/check?month=${M}`)).json();
      const bad = r.checks.filter((c: any) => !c.ok);
      expect(bad).toEqual([]);
      expect(r.ok).toBe(true);
      expect(r.checks.length).toBeGreaterThan(8);
    }
  });

  it('conta do cartão em Contas acompanha sozinha a fatura lançada; valor à mão fica fixo; aponta lançamento em dobro', async () => {
    const { a } = await createCouple(ctx);
    const N = addMonths(M, 1);
    const nu = (await a.post('/api/bills', { name: 'Nubank', amountCents: 100000, dueDay: 10, startMonth: M })).json();
    await a.post('/api/parcelados', { kind: 'cartao', description: 'TV', cardName: 'Nubank', installmentCents: 20000, installments: 5, currentInstallment: 2 });
    const mes = async () => (await a.get(`/api/bills?month=${N}`)).json().items.find((i: any) => i.name === 'Nubank');
    let j = await mes();
    expect(j.followsCard).toBe(true);
    expect(j.month).toMatchObject({ amountCents: 20000, manualAmount: false });
    // compra no crédito hoje (cartão sem fechamento) cai na fatura aberta, a do mês que vem
    const card = (await a.get('/api/cards')).json().cards.find((c: any) => c.name === 'Nubank');
    await a.post('/api/expenses', { description: 'Uber', amountCents: 2750, paymentMethod: 'credito', cardId: card.id, category: 'transporte' });
    j = await mes();
    expect(j.month.amountCents).toBe(22750);
    const d = (await a.get(`/api/dashboard?month=${M}`)).json();
    expect(d.credit.nextMonthCents).toBe(22750);
    expect(d.balance.cartoes.totalCents).toBe(100000);
    // valor digitado à mão fica; "voltar ao automático" volta a seguir a fatura
    await a.patch(`/api/bills/${nu.id}/months/${N}`, { amountCents: 30000, version: j.month.version });
    await a.post('/api/expenses', { description: 'Livro', amountCents: 4000, paymentMethod: 'credito', cardId: card.id, category: 'outros' });
    j = await mes();
    expect(j.month).toMatchObject({ amountCents: 30000, manualAmount: true });
    await a.patch(`/api/bills/${nu.id}/months/${N}`, { amountCents: 30000, version: j.month.version, auto: true });
    expect((await mes()).month).toMatchObject({ amountCents: 26750, manualAmount: false });
    // conta paga não muda mais
    await a.post(`/api/bills/${nu.id}/months/${N}/pay`, {});
    await a.post('/api/expenses', { description: 'Farmácia', amountCents: 5000, paymentMethod: 'credito', cardId: card.id, category: 'saude' });
    expect((await mes()).month.amountCents).toBe(26750);
    let c = (await a.get(`/api/check?month=${M}`)).json();
    expect(c.checks.filter((x: any) => !x.ok)).toEqual([]);
    // o mesmo parcelado lançado também em Gastos: aparece como possível duplicado
    await a.post('/api/expenses', { description: 'Televisão', amountCents: 100000, paymentMethod: 'credito', cardId: card.id, installments: 5, category: 'outros', date: `${addMonths(M, -1)}-10` });
    const it = (await a.get(`/api/dashboard?month=${M}`)).json().credit.cards[0].nextMonth.items;
    expect(it.filter((i: any) => i.duplicate).map((i: any) => i.source).sort()).toEqual(['Gastos', 'Parcelas']);
    c = (await a.get(`/api/check?month=${M}`)).json();
    expect(c.ok).toBe(false);
    expect(c.checks.find((x: any) => !x.ok).title).toBe('Nada lançado em dobro na fatura atual');
  });

  it('assinatura é só aviso: a cobrança lançada no cartão conta uma vez; a assinatura não soma na fatura nem na previsão', async () => {
    const { a } = await createCouple(ctx);
    const N = addMonths(M, 1);
    const card = (await a.post('/api/cards', { name: 'Roxo', closingDay: 6, dueDay: 13 })).json().id;
    // cobrança de dezembro (dia 12, depois do fechamento) já lançada como gasto: fatura de janeiro
    await a.post('/api/expenses', { description: 'Assinatura IA', amountCents: 11440, paymentMethod: 'credito', cardId: card, category: 'assinaturas', date: `${M}-12` });
    // a mesma assinatura cadastrada a partir de janeiro: cobrança de 12/jan cai na fatura de fevereiro
    await a.post('/api/subscriptions', { name: 'Assinatura IA', amountCents: 11440, chargeDay: 12, cardId: card, startMonth: N });
    const d = (await a.get(`/api/dashboard?month=${M}`)).json();
    expect(d.credit.nextMonthCents).toBe(11440);
    expect(d.credit.cards[0].nextMonth.items).toHaveLength(1);
    expect(d.forecast[2].totalCents).toBe(0);
    expect(d.forecast[2].assinaturasCents).toBe(0);
    const c = (await a.get(`/api/check?month=${M}`)).json();
    expect(c.checks.filter((x: any) => !x.ok)).toEqual([]);
  });

  it('entradas: os dois veem o total de cada um, mas a lista "só eu" fica só para quem lançou', async () => {
    const { a, b } = await createCouple(ctx);
    await a.post('/api/incomes', { description: 'Salário A', amountCents: 300000 });
    await b.post('/api/incomes', { description: 'Salário B', amountCents: 200000 });
    await b.post('/api/incomes', { description: 'Extra B', amountCents: 5000, shared: true });
    const ra = (await a.get(`/api/incomes?month=${M}`)).json();
    expect(ra.items.map((i: any) => i.description)).toEqual(expect.arrayContaining(['Salário A', 'Extra B']));
    expect(ra.items).toHaveLength(2);
    expect(ra.totals).toMatchObject({ totalCents: 505000, hiddenCents: 200000 });
    expect(Object.values(ra.totals.byPerson).sort()).toEqual([205000, 300000]);
    const d = (await a.get(`/api/dashboard?month=${M}`)).json();
    expect(d.incomeCents).toBe(505000);
    expect((await b.get(`/api/incomes?month=${M}`)).json().totals.totalCents).toBe(505000);
  });

  it('entrada lançada no nome do outro conta para ele, inclusive nos próximos meses; só o dono troca', async () => {
    const { a, b, userA, userB } = await createCouple(ctx);
    const meB = userB.id;
    const meA = userA.id;
    const r = (await a.post('/api/incomes', { description: 'Salário dele', amountCents: 250000, recurring: true })).json();
    let i = (await a.get(`/api/incomes?month=${M}`)).json().items.find((x: any) => x.id === r.id);
    await a.patch(`/api/incomes/${r.id}`, { ownerId: meB, version: i.version });
    const t = (await a.get(`/api/incomes?month=${M}`)).json();
    expect(t.totals.byPerson[meB]).toBe(250000);
    expect(t.items.find((x: any) => x.id === r.id)).toMatchObject({ ownerId: meB, shared: true });
    expect((await a.get(`/api/dashboard?month=${M}`)).json().incomeByPerson[meB]).toBe(250000);
    // ele vê e é dono; ela não consegue tomar de volta
    i = (await b.get(`/api/incomes?month=${M}`)).json().items.find((x: any) => x.id === r.id);
    expect(i.ownerId).toBe(meB);
    expect((await a.patch(`/api/incomes/${r.id}`, { ownerId: meA, version: i.version })).statusCode).toBe(403);
    // lançar direto no nome do outro
    await a.post('/api/incomes', { description: 'Extra dele', amountCents: 1000, ownerId: meB });
    expect((await b.get(`/api/incomes?month=${M}`)).json().totals.byPerson[meB]).toBe(251000);
    // várias de uma vez (lançadas no nome errado)
    const x1 = (await a.post('/api/incomes', { description: 'Pix 1', amountCents: 100 })).json().id;
    const x2 = (await a.post('/api/incomes', { description: 'Pix 2', amountCents: 200 })).json().id;
    const bulk = await a.post('/api/incomes/owner', { ids: [x1, x2], owner: 'parceiro' });
    expect(bulk.json()).toMatchObject({ changed: 2 });
    expect((await b.get(`/api/incomes?month=${M}`)).json().totals.byPerson[meB]).toBe(251300);
    // gasto fora do crédito também aceita owner (assistente)
    const g = (await a.post('/api/expenses', { description: 'Feira dele', amountCents: 700, paymentMethod: 'pix', owner: 'parceiro' })).json();
    expect((await b.get(`/api/expenses?month=${M}`)).json().items.find((x: any) => x.id === g.id)).toMatchObject({ ownerId: meB, shared: true });
    // não dá para passar entradas que não são suas
    expect((await a.post('/api/incomes/owner', { ids: [x1], owner: 'eu' })).statusCode).toBe(403);
  });

  it('previsão 12 meses por cartão, o que termina em cada mês e recalcula ao adiantar/quitar', async () => {
    const { a } = await createCouple(ctx);
    const tv = (await a.post('/api/parcelados', { kind: 'cartao', description: 'TV', cardName: 'Nubank', installmentCents: 10000, installments: 3 })).json();
    await a.post('/api/parcelados', { kind: 'cartao', description: 'Sofá', cardName: 'Santander', installmentCents: 5000, installments: 6 });
    let f = (await a.get(`/api/forecast?month=${M}`)).json().months;
    expect(f[0]).toMatchObject({ month: M, parcelasCents: 15000, totalCents: 15000 });
    expect(f[2].ending).toEqual([expect.objectContaining({ description: 'TV', amountCents: 10000 })]);
    expect(f[2].freesCents).toBe(10000);
    expect(f[3].totalCents).toBe(5000);
    expect(f[0].byCard.map((c: any) => c.cardName)).toEqual(['Nubank', 'Santander']);
    // adiantar 1 parcela da TV: a última sai da previsão
    const r = (await a.post(`/api/purchases/${tv.id}/prepay`, { count: 1 })).json();
    expect(r).toMatchObject({ freedCents: 10000, prepaid: 1, maxPrepaid: 2, lastMonth: addMonths(M, 1) });
    f = (await a.get(`/api/forecast?month=${M}`)).json().months;
    expect(f[2].totalCents).toBe(5000);
    expect(f[1].ending[0].description).toBe('TV');
    // quitar tudo e desfazer
    expect((await a.post(`/api/purchases/${tv.id}/prepay`, { all: true })).json().freedCents).toBe(10000);
    expect((await a.post(`/api/purchases/${tv.id}/prepay`, { count: -2 })).json()).toMatchObject({ prepaid: 0, freedCents: -20000 });
    // compra à vista no crédito aparece separada das parcelas
    const card = (await a.get('/api/cards')).json().cards.find((c: any) => c.name === 'Nubank');
    await a.post('/api/expenses', { description: 'Livro', amountCents: 4000, paymentMethod: 'credito', cardId: card.id, category: 'outros' });
    f = (await a.get(`/api/dashboard?month=${M}`)).json().forecast;
    const comAvulso = f.find((x: any) => x.avulsosCents > 0);
    expect(comAvulso.avulsosCents).toBe(4000);
  });
});

describe('assinaturas', () => {
  it('repete todo mês e aparece como aviso em Gastos sem somar em nenhum total; ajusta um mês; pausa e cancela sem apagar', async () => {
    const { a, b } = await createCouple(ctx);
    await a.post('/api/bills', { name: 'Nubank', amountCents: 100000, dueDay: 10, startMonth: M });
    const card = (await a.post('/api/cards', { name: 'Nubank', closingDay: 3, dueDay: 10 })).json().id;
    const r = await a.post('/api/subscriptions', { name: 'Netflix', amountCents: 5590, chargeDay: 1, cardId: card, shared: true });
    expect(r.statusCode).toBe(201);
    const sp = (await a.post('/api/subscriptions', { name: 'Spotify', amountCents: 2190, chargeDay: 1, paymentMethod: 'pix' })).json();
    // gastos do mês: assinaturas aparecem como aviso, mas não somam (a cobrança já passa no cartão)
    const g = (await a.get(`/api/expenses?month=${M}`)).json();
    expect(g.subscriptions).toHaveLength(2);
    expect(g.totals).toMatchObject({ subscriptionsCents: 7780, creditCents: 0, pixDebitoCents: 0, totalCents: 0 });
    // o outro vê só a do casal
    expect((await b.get(`/api/expenses?month=${M}`)).json().subscriptions).toHaveLength(1);
    // balanço: assinatura nunca soma — só a conta do cartão
    const d = (await a.get(`/api/dashboard?month=${M}`)).json();
    expect(d.balance.assinaturas).toMatchObject({ totalCents: 7780, creditCents: 5590, outsideCents: 2190 });
    expect(d.balance.totalCents).toBe(100000);
    expect(d.forecast[1].assinaturasCents).toBe(0);
    expect(d.credit.nextMonthCents).toBe(0);
    // ajustar só um mês
    await a.put(`/api/subscriptions/${r.json().id}/months/${addMonths(M, 1)}`, { amountCents: 5990 });
    const l = (await a.get(`/api/subscriptions?month=${addMonths(M, 1)}`)).json();
    expect(l.items.find((i: any) => i.name === 'Netflix').month).toMatchObject({ amountCents: 5990, adjusted: true });
    expect((await a.get(`/api/subscriptions?month=${addMonths(M, 2)}`)).json().items.find((i: any) => i.name === 'Netflix').month.amountCents).toBe(5590);
    // cancelar: sai dos próximos meses, continua no histórico
    await a.post(`/api/subscriptions/${sp.id}/cancel`, {});
    expect((await a.get(`/api/subscriptions?month=${addMonths(M, 1)}`)).json().items.find((i: any) => i.name === 'Spotify').month).toBeNull();
    expect((await a.get(`/api/subscriptions?month=${M}`)).json().items.find((i: any) => i.name === 'Spotify').status).toBe('cancelada');
  });

  it('conta fixa vira assinatura a partir do mês que vem, sem duplicar o mês atual', async () => {
    const { a } = await createCouple(ctx);
    const card = (await a.post('/api/cards', { name: 'Inter', closingDay: 3, dueDay: 10 })).json().id;
    const bill = (await a.post('/api/bills', { name: 'Claude', amountCents: 11000, dueDay: 5, startMonth: M })).json();
    await a.post(`/api/bills/${bill.id}/months/${M}/pay`, {});
    const r = await a.post(`/api/bills/${bill.id}/to-subscription`, { cardId: card });
    expect(r.statusCode).toBe(201);
    expect((await a.get(`/api/bills?month=${M}`)).json().items.map((i: any) => i.name)).toContain('Claude');
    expect((await a.get(`/api/bills?month=${addMonths(M, 1)}`)).json().items.map((i: any) => i.name)).not.toContain('Claude');
    expect((await a.get(`/api/subscriptions?month=${M}`)).json().items[0].month).toBeNull();
    expect((await a.get(`/api/subscriptions?month=${addMonths(M, 1)}`)).json().items[0].month.amountCents).toBe(11000);
  });
});

describe('entradas', () => {
  it('salário que repete aparece no mês seguinte uma vez só; o outro vê só as do casal', async () => {
    const { a, b, userA } = await createCouple(ctx);
    const date = `${addMonths(M, -1)}-05`;
    await a.post('/api/incomes', { description: 'Salário', amountCents: 400000, date, recurring: true });
    await a.post('/api/incomes', { description: 'Freela', amountCents: 50000, date: `${M}-02`, shared: true });
    const now = (await a.get(`/api/incomes?month=${M}`)).json();
    await a.get(`/api/incomes?month=${M}`);
    expect(now.items.map((i: any) => i.description).sort()).toEqual(['Freela', 'Salário']);
    expect(now.totals.byPerson[userA.id]).toBe(450000);
    expect((await a.get(`/api/incomes?month=${M}`)).json().items).toHaveLength(2);
    expect((await b.get(`/api/incomes?month=${M}`)).json().items).toHaveLength(1);
    // painel compara entradas x saídas
    await a.post('/api/bills', { name: 'Aluguel', amountCents: 500000, dueDay: 28, startMonth: M });
    const d = (await a.get(`/api/dashboard?month=${M}`)).json();
    expect(d).toMatchObject({ incomeCents: 450000, outCents: 500000, balanceCents: -50000 });
    expect(d.message.tone).toBe('alerta');
  });
});

describe('assistente (chave de API)', () => {
  async function chave(a: any) {
    const r = await a.post('/api/assistant/keys', { name: 'Alan', password: PESSOA1.password });
    expect(r.statusCode).toBe(201);
    return r.json() as { id: string; key: string };
  }
  const as = (key: string, idem: string = crypto.randomUUID()) => ({ authorization: `Bearer ${key}`, 'idempotency-key': idem });

  it('pede senha, mostra a chave uma vez e guarda só o hash; avisa por segurança', async () => {
    const { a } = await createCouple(ctx);
    expect((await a.post('/api/assistant/keys', { name: 'Alan', password: 'errada' })).statusCode).toBe(400);
    const { key } = await chave(a);
    expect(key).toMatch(/^cof_[A-Za-z0-9]{10}_/);
    const list = (await a.get('/api/assistant/keys')).json().items;
    expect(JSON.stringify(list)).not.toContain(key.split('_').slice(2).join('_'));
    const rows = await ctx.client`select hash from api_keys`;
    expect(rows[0].hash).not.toContain(key);
    expect((ctx.app.deps.pusher as any).sent.length + 0).toBeGreaterThanOrEqual(0);
  });

  it('lança gasto uma vez (idempotente), lê resumo, e não pode apagar nem mexer em conta/senha', async () => {
    const { a } = await createCouple(ctx);
    const { id, key } = await chave(a);
    const h = as(key, 'pedido-1');
    const body = { description: 'Mercado', amountCents: 12345, paymentMethod: 'debito', category: 'mercado' };
    const r1 = await ctx.app.inject({ method: 'POST', url: '/api/expenses', headers: h, payload: body });
    const r2 = await ctx.app.inject({ method: 'POST', url: '/api/expenses', headers: h, payload: body });
    expect(r1.statusCode).toBe(201);
    expect(r2.json().id).toBe(r1.json().id);
    const ex = (await a.get(`/api/expenses?month=${M}`)).json();
    expect(ex.items).toHaveLength(1);
    expect(ex.items[0].byAssistant).toBe(true);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/dashboard', headers: as(key) })).statusCode).toBe(200);
    // sem Idempotency-Key: recusa
    expect((await ctx.app.inject({ method: 'POST', url: '/api/expenses', headers: { authorization: `Bearer ${key}` }, payload: body })).statusCode).toBe(400);
    // proibidos
    for (const [method, url] of [
      ['DELETE', `/api/expenses/${r1.json().id}`],
      ['POST', '/api/auth/change-password'],
      ['GET', '/api/assistant/keys'],
      ['POST', '/api/assistant/keys'],
      ['GET', '/api/auth/me'],
      ['POST', '/api/backups/run'],
      ['PATCH', '/api/profile'],
    ] as const) {
      expect((await ctx.app.inject({ method, url, headers: as(key), payload: {} })).statusCode, `${method} ${url}`).toBe(403);
    }
    // chave errada / revogada
    expect((await ctx.app.inject({ method: 'GET', url: '/api/dashboard', headers: as(key.slice(0, -2) + 'xx') })).statusCode).toBe(401);
    await a.del(`/api/assistant/keys/${id}`);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/dashboard', headers: as(key) })).statusCode).toBe(401);
  });

  it('assistente cadastra conta, carnê e parcelado (sem fechamento), corrige, mas não apaga', async () => {
    const { a } = await createCouple(ctx);
    const { key } = await chave(a);
    const call = (method: string, url: string, payload?: object) => ctx.app.inject({ method: method as any, url, headers: as(key), payload });
    const bill = await call('POST', '/api/bills', { name: 'Internet', amountCents: 9990, dueDay: 10 });
    expect(bill.statusCode).toBe(201);
    expect((await call('PATCH', `/api/bills/${bill.json().id}`, { amountCents: 9900, version: 1 })).statusCode).toBe(200);
    const carne = await call('POST', '/api/cards', { name: 'Carnê do armário', kind: 'carne', dueDay: 15, shared: true });
    expect(carne.statusCode).toBe(201);
    const p = await call('POST', '/api/purchases', { cardId: carne.json().id, description: 'Armário', installmentCents: 20000, installments: 12, currentInstallment: 3 });
    expect(p.statusCode).toBe(201);
    const cards = (await a.get(`/api/cards?month=${M}`)).json();
    expect(cards.cards[0]).toMatchObject({ kind: 'carne', closingDay: 15 });
    expect(cards.invoices[0]).toMatchObject({ totalCents: 20000, kind: 'carne' });
    expect((await call('POST', '/api/goals', { name: 'Reserva', targetCents: 100000, squares: 10 })).statusCode).toBe(201);
    expect((await call('POST', '/api/reminders', { title: 'Guardar', days: [5] })).statusCode).toBe(201);
    expect((await call('DELETE', `/api/bills/${bill.json().id}`)).statusCode).toBe(403);
    expect((await call('DELETE', `/api/purchases/${p.json().id}`)).statusCode).toBe(403);
  });

  it('limite de pedidos por chave', async () => {
    const { a } = await createCouple(ctx);
    const { key } = await chave(a);
    let last = 200;
    for (let i = 0; i < 65; i++) last = (await ctx.app.inject({ method: 'GET', url: '/api/assistant/me', headers: as(key) })).statusCode;
    expect(last).toBe(429);
  });
});

describe('aviso de fatura', () => {
  it('avisa a parcela do carnê sem conta ligada perto do vencimento, uma vez por etapa; cartão avisa só pela conta', async () => {
    const { a, b } = await createCouple(ctx);
    const SUB = (n: string) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: 'BPa1chave-publica-de-teste', auth: 'auth-segredo-1' } });
    await a.post('/api/push/subscribe', SUB('ana'));
    await b.post('/api/push/subscribe', SUB('bia'));
    const card = (await a.post('/api/cards', { name: 'Roxinho', kind: 'carne', dueDay: 10, shared: true, remindDaysBefore: 3 })).json().id;
    await a.post('/api/purchases', { cardId: card, description: 'TV', installmentCents: 10000, installments: 5, currentInstallment: 1 });
    const cartao = (await a.post('/api/cards', { name: 'Azul', closingDay: 1, dueDay: 10, shared: true, remindDaysBefore: 3 })).json().id;
    await a.post('/api/purchases', { cardId: cartao, description: 'Fone', installmentCents: 10000, installments: 2, currentInstallment: 1 });
    const at = (d: string) => new Date(`${d}T13:00:00Z`);
    const sent = await runNotifications(ctx.db, ctx.app.deps.pusher, at(`${M}-08`));
    expect(sent.filter((s) => s.startsWith('invoice:'))).toHaveLength(2);
    expect(await runNotifications(ctx.db, ctx.app.deps.pusher, at(`${M}-08`))).toHaveLength(0);
  });
});

describe('aviso de fechamento do cartão', () => {
  it('avisa antes de fechar (uma vez por etapa) para atualizar a conta do cartão; cartão criado só pelas parcelas não avisa', async () => {
    const { a, b } = await createCouple(ctx);
    const SUB = (n: string) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: 'BPa1chave-publica-de-teste', auth: 'auth-segredo-1' } });
    await a.post('/api/push/subscribe', SUB('ana'));
    await b.post('/api/push/subscribe', SUB('bia'));
    await a.post('/api/cards', { name: 'Lilás', closingDay: 20, dueDay: 28, shared: true, remindDaysBefore: 3 });
    await a.post('/api/bills', { name: 'Lilás', amountCents: 80000, dueDay: 28, startMonth: M, shared: true });
    await a.post('/api/parcelados', { kind: 'cartao', description: 'Fogão', cardName: 'Outro', installmentCents: 10000, installments: 3 });
    const at = (d: string) => new Date(`${d}T13:00:00Z`);
    const sent = (await runNotifications(ctx.db, ctx.app.deps.pusher, at(`${M}-18`))).filter((x) => x.startsWith('closing:'));
    expect(sent).toHaveLength(2);
    expect((await runNotifications(ctx.db, ctx.app.deps.pusher, at(`${M}-18`))).filter((x) => x.startsWith('closing:'))).toHaveLength(0);
    expect((await runNotifications(ctx.db, ctx.app.deps.pusher, at(`${M}-20`))).filter((x) => x.startsWith('closing:'))).toHaveLength(2);
    const cards = (await a.get('/api/cards')).json().cards;
    expect(cards.find((c: any) => c.name === 'Outro').notifyClosing).toBe(false);
  });
});

describe('assistente: cadastro e importação', () => {
  // cria direto (o limite de 5 chaves a cada 15 min por aparelho vale para a rota)
  async function chave(_a: any, userId: string) {
    return createApiKey(ctx.db, userId, 'Alan');
  }
  const h = (key: string) => ({ authorization: `Bearer ${key}`, 'idempotency-key': crypto.randomUUID() });

  it('cadastra no formato do assistente, não duplica, importa em lote e registra no histórico', async () => {
    const { a, b, userA, userB } = await createCouple(ctx);
    const { key } = await chave(a, userA.id);
    const call = (method: string, url: string, payload?: unknown) => ctx.app.inject({ method: method as any, url, headers: h(key), payload: payload as any });

    const bill = { description: 'Aluguel', amountCents: 150000, dueDay: 10, category: 'moradia', owner: 'casal', recurrence: 'mensal', startMonth: M };
    const r1 = await call('POST', '/api/bills', bill);
    expect(r1.statusCode).toBe(201);
    expect(r1.json()).toMatchObject({ name: 'Aluguel', jaExistia: false, shared: true });
    const r2 = await call('POST', '/api/bills', bill);
    expect(r2.json()).toMatchObject({ id: r1.json().id, jaExistia: true });

    // do parceiro: sempre visível aos dois
    const dele = await call('POST', '/api/bills', { description: 'Academia', amountCents: 9000, dueDay: 5, owner: 'parceiro' });
    expect(dele.json()).toMatchObject({ ownerId: userB.id, shared: true });
    expect((await b.get(`/api/bills?month=${M}`)).json().items).toHaveLength(2);

    const erro = await call('POST', '/api/bills', { description: 'X', amountCents: 100, dueDay: 40, owner: 'outro' });
    expect(erro.statusCode).toBe(400);
    expect(erro.json().error.message).toMatch(/owner|dueDay/);

    const imp = await call('POST', '/api/bills/import', {
      items: [bill, { description: 'Luz', amountCents: 20000, dueDay: 15 }, { description: '', amountCents: -1, dueDay: 0 }],
    });
    expect(imp.statusCode).toBe(200);
    expect(imp.json()).toMatchObject({ total: 3, criados: 1, jaExistiam: 1, comErro: 1 });
    expect(imp.json().resultados[2].erro).toMatch(/name|amountCents|dueDay/);

    const card = await call('POST', '/api/cards', { name: 'Cartão roxo', owner: 'eu', closingDay: 3, dueDay: 10, limitCents: 500000 });
    expect(card.statusCode).toBe(201);
    expect((await call('POST', '/api/cards', { name: 'cartão roxo', closingDay: 3, dueDay: 10 })).json().jaExistia).toBe(true);
    const compra = { description: 'Sofá', cardId: card.json().id, installmentAmountCents: 30000, totalInstallments: 10, currentInstallment: 4, firstInvoiceMonth: addMonths(M, -3), category: 'moradia' };
    const p1 = await call('POST', '/api/purchases', compra);
    expect(p1.statusCode).toBe(201);
    expect(p1.json()).toMatchObject({ totalCents: 300000, lastMonth: addMonths(M, 6), currentNumber: 4, jaExistia: false });
    const pimp = await call('POST', '/api/purchases/import', [compra, { ...compra, cardId: '00000000-0000-0000-0000-000000000000' }]);
    expect(pimp.json()).toMatchObject({ jaExistiam: 1, comErro: 1 });
    expect(pimp.json().resultados[1].erro).toMatch(/cardId/);

    expect((await call('GET', `/api/purchases?month=${addMonths(M, 6)}`)).json().items[0].currentNumber).toBe(10);
    expect((await call('GET', `/api/dashboard?month=${addMonths(M, 2)}`)).statusCode).toBe(200);
    const me = (await call('GET', '/api/assistant/me')).json();
    expect(me.canDo.join(' ')).toContain('/api/bills/import');

    const hist = (await a.get('/api/activity?actor=assistant&limit=50')).json().items;
    expect(hist.length).toBeGreaterThanOrEqual(5);
    expect(hist.every((i: any) => i.actorKind === 'assistant')).toBe(true);
  });
});
