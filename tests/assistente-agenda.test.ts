import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setup, reset, createCouple, type Ctx } from './helpers';
import { createApiKey } from '../server/auth/apiKeys';
import { addDays, spToday } from '../server/lib/time';

let ctx: Ctx;
beforeAll(async () => (ctx = await setup()));
afterAll(async () => {
  await ctx.app.close();
  await ctx.client.end();
});
beforeEach(() => reset(ctx));

/** Casal com o assistente da pessoa A conectado. */
async function comAssistente() {
  const casal = await createCouple(ctx);
  const { key } = await createApiKey(ctx.db, casal.userA.id, 'Alan');
  const call = (method: string, url: string, payload?: unknown, idem: string = crypto.randomUUID()) =>
    ctx.app.inject({ method: method as any, url, headers: { authorization: `Bearer ${key}`, 'idempotency-key': idem }, payload: payload as any });
  return { ...casal, call };
}
const agenda = (from: string, to = from) => `/api/agenda?from=${from}&to=${to}`;

describe('assistente: agenda', () => {
  it('cria para mim, para o parceiro e para os dois, sem duplicar', async () => {
    const { a, b, userA, userB, call } = await comAssistente();
    const body = { title: 'Dentista', date: '2027-01-05', startTime: '14:00', category: 'saude', remind: 1440 };
    const idem = crypto.randomUUID();
    const r = await call('POST', '/api/agenda', body, idem);
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ owner: 'eu', forId: userA.id, remind: 1440, jaExistia: false });
    expect((await call('POST', '/api/agenda', body, idem)).json().id).toBe(r.json().id); // mesmo pedido
    expect((await call('POST', '/api/agenda', { ...body, title: 'dentista' })).json()).toMatchObject({ id: r.json().id, jaExistia: true });
    expect((await call('POST', '/api/agenda', { ...body, owner: 'parceiro' })).json()).toMatchObject({ owner: 'parceiro', forId: userB.id, jaExistia: false });
    expect((await call('POST', '/api/agenda', { ...body, owner: 'casal' })).json()).toMatchObject({ owner: 'casal', forId: null });
    expect((await b.get(agenda('2027-01-05'))).json().items).toHaveLength(3);
    // o app continua recebendo o formato dele
    expect((await a.get(agenda('2027-01-05'))).json().items[0].owner).toBeUndefined();
  });

  it('campo errado é recusado em vez de criar pela metade', async () => {
    const { a, call } = await comAssistente();
    const r = await call('POST', '/api/agenda', { title: 'Cinema', date: '2027-01-05', time: '20:00' });
    expect(r.statusCode).toBe(400);
    expect(r.body).toContain('time');
    expect((await call('POST', '/api/agenda', { title: 'Cinema', date: '2027-01-05', owner: 'fulano' })).json().error.message).toContain('owner');
    expect((await call('POST', '/api/agenda', { title: 'Cinema', date: '2027-01-05', owner: 'parceiro', private: true })).statusCode).toBe(400);
    expect((await a.get(agenda('2027-01-05'))).json().items).toHaveLength(0);
  });

  it('compromisso que se repete: precisa dizer o dia e se muda só ele ou os próximos', async () => {
    const { a, call } = await comAssistente();
    const e = (await call('POST', '/api/agenda', { title: 'Academia', date: '2027-01-04', startTime: '07:00', repeat: 'semana', owner: 'casal' })).json();
    const mudar = (extra: object) => call('PATCH', `/api/agenda/${e.id}`, { startTime: '08:00', version: e.version, ...extra });
    expect((await mudar({})).json().error.message).toContain('day');
    expect((await mudar({ day: '2027-01-11' })).json().error.message).toContain('scope');
    expect((await call('POST', `/api/agenda/${e.id}/done`, {})).statusCode).toBe(400);
    expect((await mudar({ day: '2027-01-11', scope: 'dia' })).json()).toMatchObject({ date: '2027-01-11', startTime: '08:00', owner: 'casal' });
    const horas = (await a.get(agenda('2027-01-04', '2027-01-18'))).json().items.map((i: any) => `${i.date} ${i.startTime}`);
    expect(horas).toEqual(['2027-01-04 07:00', '2027-01-11 08:00', '2027-01-18 07:00']);
    expect((await call('POST', `/api/agenda/${e.id}/done`, { day: '2027-01-18' })).json().already).toBe(false);
    expect((await call('GET', agenda('2027-01-18'))).json().items[0].done.quem).toBe('eu');
  });

  it('não apaga, não desfaz e não enxerga o que é só do outro', async () => {
    const { a, b, call } = await comAssistente();
    const segredo = (await b.post('/api/agenda', { title: 'Surpresa', date: '2027-01-05', forId: (await b.get('/api/auth/me')).json().user.id, private: true })).json();
    await b.post('/api/shopping', { name: 'Presente', eventId: segredo.id });
    expect((await call('GET', agenda('2027-01-05'))).body).not.toContain('Surpresa');
    expect((await call('GET', '/api/shopping')).body).not.toContain('Presente');
    expect((await call('PATCH', `/api/agenda/${segredo.id}`, { title: 'x', version: 1 })).statusCode).toBe(404);
    expect((await call('POST', `/api/agenda/${segredo.id}/done`, {})).statusCode).toBe(404);
    expect((await call('POST', '/api/shopping', { name: 'x', eventId: segredo.id })).statusCode).toBe(404);
    const e = (await a.post('/api/agenda', { title: 'Feira', date: '2027-01-05' })).json();
    const t = (await a.post('/api/chores', { title: 'Louça', kind: 'diaria' })).json();
    const i = (await a.post('/api/shopping', { name: 'Leite' })).json();
    for (const [method, url] of [
      ['DELETE', `/api/agenda/${e.id}`],
      ['DELETE', `/api/agenda/${e.id}/done`],
      ['DELETE', `/api/chores/${t.id}`],
      ['DELETE', `/api/chores/${t.id}/done/${spToday()}`],
      ['DELETE', `/api/shopping/${i.id}`],
      ['POST', '/api/shopping/finish'],
      ['PUT', '/api/chores/notify'],
      ['PUT', '/api/notify/settings'],
      ['PUT', '/api/chibi/look'],
      ['POST', '/api/chibi/comprar'],
    ] as const) {
      expect((await call(method, url, {})).statusCode, `${method} ${url}`).toBe(403);
    }
    expect((await a.get(agenda('2027-01-05'))).json().items).toHaveLength(1);
  });
});

describe('assistente: tarefas e compras', () => {
  it('cria tarefa, vê o dia, marca feita e pausa', async () => {
    const { b, userB, call } = await comAssistente();
    const hoje = spToday();
    const t = (await call('POST', '/api/chores', { title: 'Louça', emoji: '🍽️', kind: 'diaria', owner: 'parceiro' })).json();
    expect(t).toMatchObject({ owner: 'parceiro', assigneeId: userB.id, jaExistia: false });
    expect((await call('POST', '/api/chores', { title: 'louça', kind: 'diaria' })).json()).toMatchObject({ id: t.id, jaExistia: true });
    expect((await call('PATCH', `/api/chores/${t.id}`, { owner: 'casal', version: t.version })).json()).toMatchObject({ owner: 'casal', title: 'Louça' });
    expect((await call('POST', `/api/chores/${t.id}/done/${hoje}`, {})).json().already).toBe(false);
    expect((await call('GET', `/api/chores/days?from=${hoje}&to=${addDays(hoje, 1)}`)).json().days[0].items[0]).toMatchObject({ owner: 'casal', done: { quem: 'eu' } });
    expect((await call('PATCH', `/api/chores/${t.id}`, { paused: true, version: t.version + 1 })).json().paused).toBe(true);
    expect((await b.get('/api/chores')).json().items[0].paused).toBe(true);
  });

  it('adiciona e risca na lista, e tudo fica no histórico do assistente', async () => {
    const { a, b, call } = await comAssistente();
    const r = await call('POST', '/api/shopping', { name: 'Leite', qty: '2 caixas' });
    expect(r.json()).toMatchObject({ name: 'Leite', qty: '2 caixas', jaExistia: false });
    expect((await call('POST', '/api/shopping', { name: 'leite' })).json()).toMatchObject({ id: r.json().id, jaExistia: true });
    await b.post('/api/shopping', { name: 'Pão' });
    expect((await call('PATCH', `/api/shopping/${r.json().id}`, { bought: true })).statusCode).toBe(200);
    expect((await call('GET', '/api/shopping')).json().items).toMatchObject([
      { name: 'Leite', quemPediu: 'eu', bought: { quem: 'eu' } },
      { name: 'Pão', quemPediu: 'parceiro', bought: null },
    ]);
    // compra de compromisso escondido: o outro não vê nem no histórico
    const e = (await call('POST', '/api/agenda', { title: 'Surpresa', date: '2027-01-05', private: true })).json();
    await call('POST', '/api/shopping', { name: 'Presente', eventId: e.id });
    const log = async (c: typeof a) => (await c.get('/api/activity?actor=assistant')).json().items.map((i: any) => i.action + ' ' + i.data.name);
    expect(await log(a)).toEqual(['shopping.added Presente', 'event.created Surpresa', 'shopping.bought Leite', 'shopping.added Leite']);
    expect(await log(b)).toEqual(['shopping.bought Leite', 'shopping.added Leite']);
  });

  it('mostra no /me o que pode fazer', async () => {
    const { call } = await comAssistente();
    const me = (await call('GET', '/api/assistant/me')).json();
    for (const p of ['/api/agenda', '/api/chores', '/api/shopping']) expect(me.canDo.join()).toContain(p);
    expect(me.cannotDo).toContain('Apagar qualquer coisa');
  });
});
