import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setup, reset, createCouple, type Ctx } from './helpers';

let ctx: Ctx;
beforeAll(async () => (ctx = await setup()));
afterAll(async () => {
  await ctx.app.close();
  await ctx.client.end();
});
beforeEach(() => reset(ctx));

type Cliente = Awaited<ReturnType<typeof createCouple>>['a'];
const ver = async (c: Cliente) => (await c.get('/api/shopping')).json() as { items: any[]; trips: any[] };
const nomes = async (c: Cliente) => (await ver(c)).items.map((i) => `${i.name}${i.bought ? ' ✓' : ''}${i.eventTitle ? ` @${i.eventTitle} ${i.eventDate}` : ''}`);
const item = async (c: Cliente, name: string, extra: object = {}) => (await c.post('/api/shopping', { name, ...extra })).json().id as string;
const riscar = (c: Cliente, id: string) => c.patch(`/api/shopping/${id}`, { bought: true });
const evento = async (c: Cliente, body: object = {}) => (await c.post('/api/agenda', { title: 'Mercado', date: '2027-01-05', category: 'compras', ...body })).json();
const gastos = async (c: Cliente) => (await c.get('/api/expenses')).json().items as any[];

describe('lista de compras', () => {
  it('adiciona sem repetir, risca, desfaz, edita e tira da lista', async () => {
    const { a, b, userA, userB } = await createCouple(ctx);
    const leite = await item(a, 'Leite', { qty: '2 caixas' });
    expect((await b.post('/api/shopping', { name: ' leite ' })).json()).toEqual({ id: leite, already: true });
    const pao = await item(b, 'Pão');
    await riscar(b, leite);
    await riscar(a, leite); // já riscado: continua de quem riscou primeiro
    const { items } = await ver(a);
    expect(items).toMatchObject([
      { name: 'Leite', qty: '2 caixas', askedBy: userA.id, bought: { by: userB.id } },
      { name: 'Pão', qty: null, askedBy: userB.id, bought: null },
    ]);
    await a.patch(`/api/shopping/${leite}`, { bought: false, name: 'Leite integral' });
    await a.del(`/api/shopping/${pao}`);
    expect(await nomes(b)).toEqual(['Leite integral']);
    expect((await b.patch(`/api/shopping/${pao}`, { bought: true })).statusCode).toBe(404);
  });

  it('concluir a lista da casa e lançar o valor uma vez só', async () => {
    const { a, b } = await createCouple(ctx);
    expect((await a.post('/api/shopping/finish', {})).statusCode).toBe(400);
    await riscar(a, await item(a, 'Leite'));
    await item(a, 'Sabão');
    const { trip } = (await a.post('/api/shopping/finish', {})).json();
    expect(trip).toMatchObject({ launched: false, items: [{ name: 'Leite' }] });
    expect(await nomes(b)).toEqual(['Sabão']);

    const gasto = { description: 'Mercado', amountCents: 5000, category: 'mercado', paymentMethod: 'pix', tripId: trip.id };
    const rs = await Promise.all([a.post('/api/expenses', gasto), b.post('/api/expenses', { ...gasto, shared: true })]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect((await gastos(a)).length + (await gastos(b)).length).toBeLessThanOrEqual(2);
    const dono = rs[0].statusCode === 201 ? a : b;
    const [g] = await gastos(dono);
    expect(await gastos(dono)).toHaveLength(1);
    expect((await ver(dono)).trips[0]).toMatchObject({ launched: true, amountCents: 5000 });
    // excluiu o gasto: pode lançar de novo
    await dono.del(`/api/expenses/${g.id}`);
    expect((await ver(a)).trips[0]).toMatchObject({ launched: false, amountCents: null });
    expect((await a.post('/api/expenses', gasto)).statusCode).toBe(201);
    // gasto só da Ana: o outro sabe que foi lançado, sem ver o valor
    expect((await ver(b)).trips[0]).toMatchObject({ launched: true, amountCents: null });
  });

  it('já estava em Gastos: liga sem lançar de novo', async () => {
    const { a, b } = await createCouple(ctx);
    const novo = async (c: Cliente, shared: boolean) => (await c.post('/api/expenses', { description: 'Mercado', amountCents: 7000, category: 'mercado', paymentMethod: 'pix', shared })).json().id;
    const g = await novo(a, true);
    const deB = await novo(b, false);
    const compra = async (n: string) => {
      await riscar(a, await item(a, n));
      return (await a.post('/api/shopping/finish', {})).json().trip.id;
    };
    const t1 = await compra('Leite');
    const t2 = await compra('Pão');
    expect((await a.post(`/api/shopping/trips/${t1}/link`, { expenseId: deB })).statusCode).toBe(404);
    expect((await a.post(`/api/shopping/trips/${t1}/link`, { expenseId: g })).statusCode).toBe(200);
    expect((await a.post(`/api/shopping/trips/${t2}/link`, { expenseId: g })).statusCode).toBe(409);
    expect((await a.post(`/api/shopping/trips/${t2}/dismiss`, {})).statusCode).toBe(200);
    expect((await ver(a)).trips).toMatchObject([{ id: t2, dismissed: true, launched: false }, { id: t1, launched: true, amountCents: 7000 }]);
    expect(await gastos(a)).toHaveLength(1);
  });

  it('no compromisso: conclui os dois, e o que faltou volta para a lista da casa', async () => {
    const { a, b, userB } = await createCouple(ctx);
    const e = await evento(a);
    await riscar(b, await item(a, 'Arroz', { eventId: e.id }));
    await item(a, 'Feijão', { eventId: e.id });
    expect(await nomes(b)).toEqual(['Arroz ✓ @Mercado 2027-01-05', 'Feijão @Mercado 2027-01-05']);
    const r = (await b.post('/api/shopping/finish', { eventId: e.id })).json();
    expect(r).toMatchObject({ already: false, done: { by: userB.id }, trip: { eventTitle: 'Mercado', items: [{ name: 'Arroz' }] } });
    expect(await nomes(a)).toEqual(['Feijão']);
    // concluir de novo é a mesma compra
    const de_novo = (await a.post('/api/shopping/finish', { eventId: e.id })).json();
    expect(de_novo).toMatchObject({ already: true, trip: { id: r.trip.id } });
    expect((await ver(a)).trips).toHaveLength(1);
  });

  it('a lista acompanha o compromisso que muda de dia ou é apagado', async () => {
    const { a } = await createCouple(ctx);
    const e = await evento(a, { title: 'Feira', repeat: 'semana' }); // 05, 12, 19, 26
    for (const [n, day] of [['Banana', '2027-01-05'], ['Uva', '2027-01-12'], ['Pera', '2027-01-19'], ['Figo', '2027-01-26']]) await item(a, n, { eventId: e.id, day });
    await a.patch(`/api/agenda/${e.id}`, { day: '2027-01-12', date: '2027-01-13', scope: 'dia', version: 1 });
    const n = (await a.patch(`/api/agenda/${e.id}`, { day: '2027-01-19', title: 'Feirinha', scope: 'proximos', version: 2 })).json();
    expect(await nomes(a)).toEqual(['Banana @Feira 2027-01-05', 'Uva @Feira 2027-01-13', 'Pera @Feirinha 2027-01-19', 'Figo @Feirinha 2027-01-26']);
    await a.del(`/api/agenda/${n.id}?day=2027-01-19&scope=dia`);
    expect(await nomes(a)).toEqual(['Banana @Feira 2027-01-05', 'Uva @Feira 2027-01-13', 'Pera', 'Figo @Feirinha 2027-01-26']);
  });

  it('compra de compromisso escondido nunca aparece para o outro', async () => {
    const { a, b, userA } = await createCouple(ctx);
    const e = await evento(a, { title: 'Presente', forId: userA.id, private: true });
    const i = await item(a, 'Relógio', { eventId: e.id });
    await item(a, 'Cartão', { eventId: e.id });
    expect(await ver(b)).toEqual({ items: [], trips: [] });
    expect((await riscar(b, i)).statusCode).toBe(404);
    expect((await b.post('/api/shopping', { name: 'x', eventId: e.id })).statusCode).toBe(404);
    await riscar(a, i);
    const { trip } = (await a.post('/api/shopping/finish', { eventId: e.id })).json();
    expect(await ver(b)).toEqual({ items: [], trips: [] });
    expect((await b.post(`/api/shopping/trips/${trip.id}/dismiss`, {})).statusCode).toBe(404);
    expect((await b.post('/api/expenses', { description: 'x', amountCents: 1, paymentMethod: 'pix', tripId: trip.id })).statusCode).toBe(404);
    expect(await gastos(b)).toHaveLength(0);
    await a.del(`/api/agenda/${e.id}`);
    expect(await ver(b)).toEqual({ items: [], trips: [] });
    expect((await b.get('/api/activity')).body).not.toContain('Presente');
  });
});
