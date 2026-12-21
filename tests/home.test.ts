import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { setup, reset, createCouple, type Ctx } from './helpers';
import { billMonths, bills } from '../server/db/schema';
import { addMonths, spMonth } from '../server/lib/time';

let ctx: Ctx;
beforeAll(async () => (ctx = await setup()));
afterAll(async () => {
  await ctx.app.close();
  await ctx.client.end();
});
beforeEach(() => reset(ctx));

it('saídas do resumo: as partes somam o total; assinatura é só aviso (não soma); conta paga por outro valor', async () => {
  const { a } = await createCouple(ctx);
  const M = spMonth();
  await a.post('/api/incomes', { description: 'Salário', amountCents: 100000, date: `${M}-01` });
  const luz = (await a.post('/api/bills', { name: 'Luz', amountCents: 10000, dueDay: 10 })).json();
  await a.post(`/api/bills/${luz.id}/months/${M}/pay`, { amountCents: 9000 });
  expect((await a.post('/api/subscriptions', { name: 'Streaming', amountCents: 3000, chargeDay: 5, paymentMethod: 'pix' })).statusCode).toBe(201);
  const d = (await a.get('/api/dashboard')).json();
  const paga = d.balance.fixas.totalCents;
  expect(d.outCents).toBe(paga);
  expect(d.balance.assinaturas.outsideCents).toBe(3000); // aparece como aviso, mas não entra nas saídas
  expect(d.balanceCents).toBe(100000 - d.outCents);
  expect((await a.get('/api/check')).json().ok).toBe(true);
});

it('a pagar no Início: só o mês atual e o que ficou atrasado; pagou, sai; individual do outro não aparece', async () => {
  const { a, b } = await createCouple(ctx);
  const M = spMonth();
  const ANT = addMonths(M, -1);
  const criar = async (c: typeof a, body: object) => (await c.post('/api/bills', { amountCents: 10000, dueDay: 28, ...body })).json();
  const luz = await criar(a, { name: 'Luz', shared: true, startMonth: ANT });
  await criar(a, { name: 'Só da Ana' });
  await criar(b, { name: 'Mês que vem', shared: true, startMonth: addMonths(M, 1) });
  const toPay = async (c: typeof a) => (await c.get('/api/dashboard')).json().bills.toPay.map((x: any) => `${x.name} ${x.month}`);

  // cadastrada hoje: o mês passado não vira atraso
  expect((await toPay(a)).sort()).toEqual([`Luz ${M}`, `Só da Ana ${M}`].sort());
  expect(await toPay(b)).toEqual([`Luz ${M}`]);

  // já estava cadastrada no mês passado e não foi paga: continua aparecendo até pagar
  await ctx.db.update(bills).set({ createdAt: new Date(`${ANT}-01T12:00:00Z`) }).where(eq(bills.id, luz.id));
  await ctx.db.update(billMonths).set({ dueDate: `${ANT}-05` }).where(eq(billMonths.month, ANT));
  expect(await toPay(b)).toEqual([`Luz ${ANT}`, `Luz ${M}`]);
  expect((await b.post(`/api/bills/${luz.id}/months/${ANT}/pay`)).statusCode).toBe(200);
  expect((await b.post(`/api/bills/${luz.id}/months/${M}/pay`)).statusCode).toBe(200);
  expect(await toPay(b)).toEqual([]);
});
