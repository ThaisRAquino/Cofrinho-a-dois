import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { setup, reset, createCouple, type Ctx } from './helpers';
import { chores } from '../server/db/schema';
import { createApiKey } from '../server/auth/apiKeys';
import { addDays, spToday } from '../server/lib/time';
import { runNotifications } from '../server/notify/scheduler';
import { fallsOn, weekdayOf } from '../server/routes/chores';

let ctx: Ctx;
beforeAll(async () => (ctx = await setup()));
afterAll(async () => {
  await ctx.app.close();
  await ctx.client.end();
});
beforeEach(() => reset(ctx));

const HOJE = spToday();
const ONTEM = addDays(HOJE, -1);
type Cliente = Awaited<ReturnType<typeof createCouple>>['a'];
const dias = async (c: Cliente, from: string, to = from) => (await c.get(`/api/chores/days?from=${from}&to=${to}`)).json().days as { date: string; items: any[] }[];
const criar = async (c: Cliente, body: object) => {
  const r = await c.post('/api/chores', body);
  expect(r.statusCode, r.body).toBe(201);
  return r.json();
};
/** Finge que a tarefa existe há mais tempo. */
const desde = (id: string, since: string) => ctx.db.update(chores).set({ since }).where(eq(chores.id, id));

describe('afazeres da casa', () => {
  it('regra: cai só nos dias escolhidos, a partir da data em que passou a valer', () => {
    const c = { weekdays: '1,4', since: '2026-12-21', pausedAt: null, deletedAt: null };
    expect(weekdayOf('2026-12-21')).toBe(1); // segunda
    expect(fallsOn(c, '2026-12-21')).toBe(true);
    expect(fallsOn(c, '2026-12-22')).toBe(false);
    expect(fallsOn(c, '2026-12-24')).toBe(true);
    expect(fallsOn(c, '2026-12-17')).toBe(false); // antes de existir
    expect(fallsOn({ ...c, pausedAt: new Date() }, '2026-12-24')).toBe(false);
  });

  it('diária aparece todo dia; semanal só no dia dela; sem pendência no passado', async () => {
    const { a, b, userB } = await createCouple(ctx);
    const louca = await criar(a, { title: 'Lavar a louça', kind: 'diaria', assigneeId: userB.id });
    await criar(a, { title: 'Lavar roupas', emoji: '🧺', kind: 'semanal', weekdays: [weekdayOf(addDays(HOJE, 2))] });
    const s = await dias(b, ONTEM, addDays(HOJE, 6));
    expect(s.map((d) => d.items.map((i) => i.title))).toEqual([[], ['Lavar a louça'], ['Lavar a louça'], ['Lavar a louça', 'Lavar roupas'], ...Array(4).fill(['Lavar a louça'])]);
    expect(s[1].items[0]).toMatchObject({ choreId: louca.id, assigneeId: userB.id, done: null });
    expect((await a.post('/api/chores', { title: 'Sem dia', kind: 'semanal' })).statusCode).toBe(400);
    expect((await a.post('/api/chores', { title: 'X', kind: 'diaria', assigneeId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(400);
  });

  it('registra quem fez (mesmo se o responsável é o outro), uma vez só, e só quem ticou desfaz', async () => {
    const { a, b, userA, userB } = await createCouple(ctx);
    const c = await criar(a, { title: 'Tirar o lixo', kind: 'diaria', assigneeId: userA.id });
    const url = `/api/chores/${c.id}/done/${HOJE}`;
    const [r1, r2] = await Promise.all([b.post(url), b.post(url)]);
    expect([r1.json().already, r2.json().already].sort()).toEqual([false, true]);
    expect((await a.post(url)).json()).toMatchObject({ already: true, done: { by: userB.id } });
    const [d] = await dias(a, HOJE);
    expect(d.items).toHaveLength(1);
    expect(d.items[0].done.by).toBe(userB.id);
    expect((await a.get('/api/chores')).json().items[0].last).toMatchObject({ date: HOJE, by: userB.id });
    expect(Math.abs(Date.parse(d.items[0].done.at) - Date.now())).toBeLessThan(60_000);
    expect((await a.del(url)).statusCode).toBe(403);
    expect((await b.del(url)).statusCode).toBe(200);
    expect((await dias(a, HOJE))[0].items[0].done).toBeNull();
    const feitos = (await a.get('/api/activity')).json().items.filter((i: any) => i.action === 'chore.done');
    expect(feitos).toHaveLength(1);
  });

  it('dá para ticar atrasada e adiantar a da semana, mas não a diária de amanhã nem dia em que não cai', async () => {
    const { a } = await createCouple(ctx);
    const diaria = await criar(a, { title: 'Arrumar a cama', kind: 'diaria' });
    const semanal = await criar(a, { title: 'Regar as plantas', kind: 'semanal', weekdays: [weekdayOf(addDays(HOJE, 1))] });
    const tica = async (id: string, date: string) => (await a.post(`/api/chores/${id}/done/${date}`)).statusCode;
    expect(await tica(diaria.id, ONTEM)).toBe(400); // ainda não existia
    await desde(diaria.id, addDays(HOJE, -60));
    expect(await tica(diaria.id, ONTEM)).toBe(200);
    expect(await tica(diaria.id, addDays(HOJE, -40))).toBe(400);
    expect(await tica(diaria.id, addDays(HOJE, 1))).toBe(400);
    expect(await tica(semanal.id, addDays(HOJE, 1))).toBe(200);
    expect(await tica(semanal.id, HOJE)).toBe(400);
    expect(await tica(semanal.id, addDays(HOJE, 8))).toBe(400);
    expect(await tica(diaria.id, '2026-02-31')).toBe(400);
  });

  it('editar, pausar e apagar não perde o que já foi feito', async () => {
    const { a, b, userA } = await createCouple(ctx);
    const c = await criar(a, { title: 'Lavar a louça', kind: 'diaria' });
    await desde(c.id, addDays(HOJE, -3));
    await a.post(`/api/chores/${c.id}/done/${ONTEM}`);

    // muda nome e dia: ontem continua com o nome da época, e não aparece pendência velha
    const outro = weekdayOf(addDays(HOJE, 3));
    const e = await b.patch(`/api/chores/${c.id}`, { title: 'Louça e pia', kind: 'semanal', weekdays: [outro], version: 1 });
    expect(e.json()).toMatchObject({ title: 'Louça e pia', kind: 'semanal', weekdays: [outro], version: 2 });
    let s = await dias(a, addDays(HOJE, -3), HOJE);
    expect(s.map((d) => d.items.map((i) => i.title))).toEqual([[], [], ['Lavar a louça'], []]);
    expect((await a.patch(`/api/chores/${c.id}`, { title: 'velho', version: 1 })).statusCode).toBe(409);
    // diária que vira semanal precisa dizer o dia
    const d = await criar(a, { title: 'Outra', kind: 'diaria' });
    expect((await a.patch(`/api/chores/${d.id}`, { kind: 'semanal', version: 1 })).statusCode).toBe(400);
    await a.del(`/api/chores/${d.id}`);

    // pausa some do futuro; retomar volta; o resto não muda
    const alvo = addDays(HOJE, 3);
    expect((await a.patch(`/api/chores/${c.id}`, { paused: true, version: 2 })).json()).toMatchObject({ paused: true, weekdays: [outro] });
    expect((await dias(a, alvo))[0].items).toHaveLength(0);
    await a.patch(`/api/chores/${c.id}`, { paused: false, version: 3 });
    expect((await dias(a, alvo))[0].items).toHaveLength(1);

    expect((await a.get(`/api/chores/${c.id}/history`)).json().items).toMatchObject([{ date: ONTEM, title: 'Lavar a louça', by: userA.id }]);
    await b.del(`/api/chores/${c.id}`);
    s = await dias(a, ONTEM, alvo);
    expect(s.flatMap((x) => x.items)).toMatchObject([{ title: 'Lavar a louça', deleted: true, done: { by: userA.id } }]);
    expect((await a.get('/api/chores')).json().items).toHaveLength(0);
  });

  it('avisa 3 vezes ao dia só o que falta para cada um, e para quando fica tudo feito', async () => {
    const { a, b, userA } = await createCouple(ctx);
    const pusher = ctx.app.deps.pusher as any;
    pusher.sent.length = 0;
    const sub = (n: string) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: 'x'.repeat(20), auth: 'y'.repeat(12) } });
    await a.post('/api/push/subscribe', sub('ana'));
    await b.post('/api/push/subscribe', sub('bia'));
    const louca = await criar(a, { title: 'Louça', emoji: '🍽️', kind: 'diaria', assigneeId: userA.id });
    const casa = await criar(a, { title: 'Casa', emoji: '🧹', kind: 'semanal', weekdays: [weekdayOf(HOJE)] });
    await criar(a, { title: 'Amanhã', kind: 'semanal', weekdays: [weekdayOf(addDays(HOJE, 1))] });
    const roda = async (h: number, min = 0) => {
      pusher.sent.length = 0;
      await runNotifications(ctx.db, pusher, new Date(`${HOJE}T${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:00-03:00`));
      return pusher.sent.map((s: any) => [s.endpoint.split('/').pop(), s.msg.title, s.msg.body]).sort();
    };
    const toque = '. Toque para marcar como feita.';
    expect(await roda(8)).toEqual([]);
    expect(await roda(9)).toEqual([
      ['ana', 'Hoje tem 2 tarefas para você 💜', `🧹 Casa e 🍽️ Louça${toque}`],
      ['bia', 'Hoje tem 1 tarefa para você 💜', `🧹 Casa${toque}`],
    ]);
    expect(await roda(9, 30)).toEqual([]); // uma vez por horário
    await b.post(`/api/chores/${casa.id}/done/${HOJE}`);
    expect(await roda(14)).toEqual([['ana', 'Ainda falta 1 tarefa hoje', `🍽️ Louça${toque}`]]);
    await b.post(`/api/chores/${louca.id}/done/${HOJE}`); // o outro fez: também para
    expect(await roda(20)).toEqual([]);

    // cada pessoa muda os próprios horários; vazio desliga; nada de madrugada
    await b.del(`/api/chores/${casa.id}/done/${HOJE}`);
    expect((await a.put('/api/chores/notify', { hours: [18, 7, 18] })).json()).toEqual({ hours: [7, 18] });
    expect((await a.put('/api/chores/notify', { hours: [23] })).statusCode).toBe(400);
    expect((await b.put('/api/chores/notify', { hours: [] })).statusCode).toBe(200);
    expect((await b.get('/api/chores/notify')).json()).toEqual({ hours: [] });
    expect((await roda(18)).map((x: string[]) => x[0])).toEqual(['ana']);
  });

  it('outro casal não vê nem mexe, nem pelo assistente', async () => {
    const { a, userA } = await createCouple(ctx);
    const c = await criar(a, { title: 'Só nossa', kind: 'diaria' });
    // move a tarefa para um casal de fora
    const [fora] = (await ctx.db.execute(`insert into couples (name) values ('Outro') returning id`)) as any;
    await ctx.db.update(chores).set({ coupleId: fora.id }).where(eq(chores.id, c.id));
    expect((await dias(a, HOJE))[0].items).toHaveLength(0);
    for (const r of [await a.patch(`/api/chores/${c.id}`, { title: 'x', version: 1 }), await a.del(`/api/chores/${c.id}`), await a.post(`/api/chores/${c.id}/done/${HOJE}`), await a.get(`/api/chores/${c.id}/history`)]) expect(r.statusCode).toBe(404);
    const { key } = await createApiKey(ctx.db, userA.id, 'Teste');
    const r = await ctx.app.inject({ method: 'GET', url: '/api/chores', headers: { authorization: `Bearer ${key}` } });
    expect(r.json().items).toHaveLength(0);
    const m = await ctx.app.inject({ method: 'PATCH', url: `/api/chores/${c.id}`, headers: { authorization: `Bearer ${key}`, 'idempotency-key': 'x1' }, payload: { title: 'x', version: 1 } });
    expect(m.statusCode).toBe(404);
  });
});
