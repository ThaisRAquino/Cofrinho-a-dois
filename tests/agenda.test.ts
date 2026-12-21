import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setup, reset, createCouple, type Ctx } from './helpers';
import { occursOn } from '../server/routes/agenda';

let ctx: Ctx;
beforeAll(async () => (ctx = await setup()));
afterAll(async () => {
  await ctx.app.close();
  await ctx.client.end();
});
beforeEach(() => reset(ctx));

type Cliente = Awaited<ReturnType<typeof createCouple>>['a'];
const ver = async (c: Cliente, from: string, to: string) => (await c.get(`/api/agenda?from=${from}&to=${to}`)).json().items as any[];
const lista = async (c: Cliente, from: string, to: string) => (await ver(c, from, to)).map((i) => `${i.date.slice(5)} ${i.startTime ?? '-'} ${i.title}${i.done ? ' ✓' : ''}`);
const criar = async (c: Cliente, body: object) => {
  const r = await c.post('/api/agenda', body);
  expect(r.statusCode, r.body).toBe(201);
  return r.json();
};

describe('agenda', () => {
  it('regra de repetição', () => {
    const e = { date: '2027-01-31', repeat: 'mes', weekdays: null, until: null };
    expect(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'].every((d) => occursOn(e, d))).toBe(true);
    expect(occursOn(e, '2027-03-28')).toBe(false);
    expect(occursOn({ ...e, repeat: 'semana' }, '2027-02-07')).toBe(true);
    expect(occursOn({ ...e, repeat: 'semana', until: '2027-02-06' }, '2027-02-07')).toBe(false);
    expect(occursOn({ ...e, repeat: 'dias', weekdays: '1,3' }, '2027-02-03')).toBe(true);
  });

  it('cria, ordena por hora, valida e concluir registra quem fez', async () => {
    const { a, b, userA, userB } = await createCouple(ctx);
    const c = await criar(a, { title: 'Consulta', date: '2027-01-05', startTime: '14:00', endTime: '15:00', category: 'saude', forId: userA.id, place: ' ' });
    expect(c).toMatchObject({ place: null, forId: userA.id, repeat: 'nao' });
    await criar(b, { title: 'Mercado', date: '2027-01-05', startTime: '09:30', category: 'compras' });
    await criar(b, { title: 'Aniversário', date: '2027-01-05' });
    expect(await lista(a, '2027-01-01', '2027-01-31')).toEqual(['01-05 - Aniversário', '01-05 09:30 Mercado', '01-05 14:00 Consulta']);
    for (const ruim of [{ date: '2027-02-31' }, { startTime: '15:00', endTime: '14:00' }, { endTime: '14:00' }, { repeat: 'dias' }, { private: true, forId: userB.id }, { forId: '00000000-0000-4000-8000-000000000000' }])
      expect((await a.post('/api/agenda', { title: 'x', date: '2027-01-05', ...ruim })).statusCode, JSON.stringify(ruim)).toBe(400);

    expect((await b.post(`/api/agenda/${c.id}/done`, {})).json()).toMatchObject({ already: false, done: { by: userB.id } });
    expect((await a.post(`/api/agenda/${c.id}/done`, {})).json()).toMatchObject({ already: true, done: { by: userB.id } });
    expect((await a.del(`/api/agenda/${c.id}/done`)).statusCode).toBe(403);
    // mudar o dia de um concluído leva o "feito" junto
    await a.patch(`/api/agenda/${c.id}`, { date: '2027-01-06', version: 1 });
    expect(await lista(a, '2027-01-06', '2027-01-06')).toEqual(['01-06 14:00 Consulta ✓']);
    expect((await a.patch(`/api/agenda/${c.id}`, { title: 'velho', version: 1 })).statusCode).toBe(409);
  });

  it('repetido: mudar só um dia não duplica nem mexe nos outros', async () => {
    const { a, b } = await createCouple(ctx);
    const e = await criar(a, { title: 'Aula', date: '2027-01-04', startTime: '19:00', repeat: 'semana' });
    await a.post(`/api/agenda/${e.id}/done`, { day: '2027-01-04' });
    const r = await b.patch(`/api/agenda/${e.id}`, { day: '2027-01-11', date: '2027-01-12', startTime: '20:00', scope: 'dia', version: 1 });
    expect(r.statusCode, r.body).toBe(200);
    expect(await lista(a, '2027-01-01', '2027-01-31')).toEqual(['01-04 19:00 Aula ✓', '01-12 20:00 Aula', '01-18 19:00 Aula', '01-25 19:00 Aula']);
    // o dia que saiu da série não aceita mais ação
    expect((await a.post(`/api/agenda/${e.id}/done`, { day: '2027-01-11' })).statusCode).toBe(409);
  });

  it('repetido: mudar os próximos guarda o passado como era', async () => {
    const { a } = await createCouple(ctx);
    const e = await criar(a, { title: 'Aula', date: '2027-01-04', startTime: '19:00', repeat: 'semana' });
    // um dia mudado sozinho e outro já feito, os dois depois da mudança
    await a.patch(`/api/agenda/${e.id}`, { day: '2027-01-25', title: 'Prova', scope: 'dia', version: 1 });
    await a.post(`/api/agenda/${e.id}/done`, { day: '2027-01-18' });
    // só o nome: a regra continua a mesma, o passado fica, e nada duplica
    const n = (await a.patch(`/api/agenda/${e.id}`, { day: '2027-01-11', title: 'Inglês', version: 2 })).json();
    expect(await lista(a, '2027-01-01', '2027-02-02')).toEqual(['01-04 19:00 Aula', '01-11 19:00 Inglês', '01-18 19:00 Inglês ✓', '01-25 19:00 Prova', '02-01 19:00 Inglês']);
    // muda os dias da semana a partir de 1º de fevereiro
    await a.patch(`/api/agenda/${n.id}`, { day: '2027-02-01', repeat: 'dias', weekdays: [2, 4], version: n.version });
    expect(await lista(a, '2027-01-18', '2027-02-10')).toEqual(['01-18 19:00 Inglês ✓', '01-25 19:00 Prova', '02-02 19:00 Inglês', '02-04 19:00 Inglês', '02-09 19:00 Inglês']);
  });

  it('apagar: só um dia, os próximos ou tudo', async () => {
    const { a } = await createCouple(ctx);
    const e = await criar(a, { title: 'Feira', date: '2027-01-02', repeat: 'semana' });
    await a.del(`/api/agenda/${e.id}?day=2027-01-09&scope=dia`);
    expect(await lista(a, '2027-01-01', '2027-01-31')).toEqual(['01-02 - Feira', '01-16 - Feira', '01-23 - Feira', '01-30 - Feira']);
    await a.del(`/api/agenda/${e.id}?day=2027-01-23&scope=proximos`);
    expect(await lista(a, '2027-01-01', '2027-02-20')).toEqual(['01-02 - Feira', '01-16 - Feira']);
    await a.del(`/api/agenda/${e.id}`);
    expect(await lista(a, '2027-01-01', '2027-01-31')).toEqual([]);
  });

  it('"só eu vejo" não aparece para o outro, nem no histórico', async () => {
    const { a, b, userA } = await createCouple(ctx);
    const e = await criar(a, { title: 'Comprar presente', date: '2027-01-05', forId: userA.id, private: true });
    expect(await lista(b, '2027-01-01', '2027-01-31')).toEqual([]);
    for (const r of [await b.patch(`/api/agenda/${e.id}`, { title: 'x', version: 1 }), await b.del(`/api/agenda/${e.id}`), await b.post(`/api/agenda/${e.id}/done`, {})]) expect(r.statusCode).toBe(404);
    expect((await b.get('/api/activity')).body).not.toContain('presente');
    expect((await a.get('/api/activity')).body).toContain('presente');
    expect((await a.patch(`/api/agenda/${e.id}`, { forId: null, version: 1 })).statusCode).toBe(400);
    expect((await a.patch(`/api/agenda/${e.id}`, { forId: null, private: false, version: 1 })).statusCode).toBe(200);
    expect(await lista(b, '2027-01-01', '2027-01-31')).toHaveLength(1);
  });
});
