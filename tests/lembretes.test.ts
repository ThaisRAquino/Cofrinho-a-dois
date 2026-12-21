import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setup, reset, createCouple, type Ctx } from './helpers';
import { eventNotifications, remindAt } from '../server/notify/agenda';
import { isQuiet } from '../server/notify/settings';
import { runNotifications } from '../server/notify/scheduler';

let ctx: Ctx;
beforeAll(async () => (ctx = await setup()));
afterAll(async () => {
  await ctx.app.close();
  await ctx.client.end();
});
beforeEach(() => reset(ctx));

const sp = (d: string, t: string) => new Date(`${d}T${t}:00-03:00`);
const N = { quietFrom: 22, quietTo: 7 };
const PADRAO = { choreHours: [9, 14, 20], quietFrom: 22, quietTo: 7, morningHour: null, morningBy: 'celular' };

async function casal() {
  const c = await createCouple(ctx);
  const pusher = ctx.app.deps.pusher as any;
  const sub = (n: string) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: 'x'.repeat(20), auth: 'y'.repeat(12) } });
  await c.a.post('/api/push/subscribe', sub('ana'));
  await c.b.post('/api/push/subscribe', sub('bia'));
  const colhe = async (f: () => Promise<unknown>) => {
    pusher.sent.length = 0;
    await f();
    return pusher.sent.map((s: any) => `${s.endpoint.split('/').pop()}: ${s.msg.title} | ${s.msg.body}`).sort() as string[];
  };
  return { ...c, em: (d: string, t: string) => colhe(() => eventNotifications(ctx.db, pusher, sp(d, t))), geral: (d: string, t: string) => colhe(() => runNotifications(ctx.db, pusher, sp(d, t), undefined, { mailer: ctx.mailer, appUrl: 'http://app' })) };
}

describe('lembretes dos compromissos', () => {
  it('silêncio vira a noite, e o lembrete que cairia nele é adiantado', () => {
    expect([21, 22, 3, 6, 7].map((h) => isQuiet(N, h))).toEqual([false, true, true, true, false]);
    expect(isQuiet({ quietFrom: 13, quietTo: 15 }, 14)).toBe(true);
    expect(isQuiet({ quietFrom: 8, quietTo: 8 }, 8)).toBe(false);
    const at = (startTime: string | null, remind: number | null, q = N) => {
      const m = remindAt({ date: '2027-01-05', startTime, remind }, q);
      return m === null ? null : new Date(m * 60000).toISOString().slice(5, 16);
    };
    expect(at('14:00', 60)).toBe('01-05T13:00');
    expect(at('14:00', 1440)).toBe('01-04T14:00');
    expect(at('07:30', 60)).toBe('01-04T21:00');
    expect(at('23:00', 15)).toBe('01-05T21:00');
    expect(at(null, 60)).toBe('01-05T09:00');
    expect(at(null, 1440)).toBe('01-04T09:00');
    expect(at('14:00', null)).toBe(null);
    expect(at('14:30', 60, { quietFrom: 13, quietTo: 15 })).toBe('01-05T12:00');
  });

  it('avisa quem é dono, uma vez, e de novo só se a hora mudar', async () => {
    const { a, b, userA, em } = await casal();
    const dia = '2027-01-05';
    const consulta = (await a.post('/api/agenda', { title: 'Consulta', date: dia, startTime: '14:00', category: 'saude', forId: userA.id, place: 'Centro' })).json();
    expect(consulta.remind).toBe(60);
    await b.post('/api/agenda', { title: 'Cinema', date: dia, startTime: '20:00', category: 'lazer', remind: 15 });
    await a.post('/api/agenda', { title: 'Sem aviso', date: dia, startTime: '14:00', remind: null });
    expect((await a.post('/api/agenda', { title: 'x', date: dia, remind: 7 })).statusCode).toBe(400);

    expect(await em(dia, '12:59')).toEqual([]);
    expect(await em(dia, '13:00')).toEqual(['ana: 🩺 Consulta | Daqui a 1 hora · às 14h · Centro']);
    expect(await em(dia, '13:01')).toEqual([]);
    expect(await em(dia, '19:45')).toEqual(['ana: 🎬 Cinema | Daqui a 15 min · às 20h', 'bia: 🎬 Cinema | Daqui a 15 min · às 20h']);
    await a.patch(`/api/agenda/${consulta.id}`, { startTime: '16:00', version: 1 });
    expect(await em(dia, '15:00')).toEqual(['ana: 🩺 Consulta | Daqui a 1 hora · às 16h · Centro']);
    expect(await em(dia, '20:01')).toEqual([]);
  });

  it('concluído não avisa; repetido avisa em cada dia; de madrugada nada toca', async () => {
    const { a, em } = await casal();
    const aula = (await a.post('/api/agenda', { title: 'Treino', date: '2027-01-05', startTime: '07:00', repeat: 'semana' })).json();
    expect(await em('2027-01-04', '21:00')).toHaveLength(2); // 6h da manhã é silêncio: vai na véspera
    expect(await em('2027-01-05', '06:00')).toEqual([]);
    await a.post(`/api/agenda/${aula.id}/done`, { day: '2027-01-12' });
    expect(await em('2027-01-11', '21:00')).toEqual([]);
    expect((await em('2027-01-18', '21:30'))[0]).toBe('ana: 📌 Treino | Amanhã às 7h');
    // criado à noite, depois da hora do lembrete: chega quando o silêncio acaba
    await a.post('/api/agenda', { title: 'Reunião', date: '2027-02-02', startTime: '07:40' });
    expect(await em('2027-02-01', '23:00')).toEqual([]);
    expect(await em('2027-02-02', '07:00')).toContain('ana: 📌 Reunião | Daqui a 40 min · às 7h40');
  });

  it('cada um escolhe os seus avisos; o silêncio vale para contas também', async () => {
    const { a, b, geral } = await casal();
    expect((await a.get('/api/notify/settings')).json()).toEqual({ ...PADRAO, emailReady: true });
    const muda = (x: object) => a.put('/api/notify/settings', { ...PADRAO, ...x });
    expect((await muda({ quietFrom: 20 })).statusCode).toBe(400); // tarefa às 20h cairia no silêncio
    expect((await muda({ morningHour: 6 })).statusCode).toBe(400);
    expect((await muda({ morningHour: 6, morningBy: 'email' })).statusCode).toBe(200);
    expect((await muda({ choreHours: [14], quietFrom: 22, quietTo: 11 })).statusCode).toBe(200);
    expect((await b.get('/api/notify/settings')).json()).toMatchObject(PADRAO);
    await a.post('/api/bills', { name: 'Luz', amountCents: 18000, dueDay: 10, shared: true, startMonth: '2027-01' });
    expect((await geral('2027-01-10', '09:00')).map((s) => s.slice(0, 3))).toEqual(['bia']);
    expect((await geral('2027-01-10', '11:00')).map((s) => s.slice(0, 3))).toEqual(['ana']);
  });

  it('resumo da manhã: uma vez por dia, só o que a pessoa pode ver, e nada em dia vazio', async () => {
    const { a, b, userA, userB, geral } = await casal();
    for (const c of [a, b]) await c.put('/api/notify/settings', { ...PADRAO, choreHours: [], morningHour: 8, morningBy: 'ambos' });
    const dia = '2027-01-09';
    await a.post('/api/agenda', { title: 'Consulta', date: dia, startTime: '14:00', forId: userA.id });
    await a.post('/api/agenda', { title: 'Presente', date: dia, forId: userA.id, private: true });
    await b.post('/api/agenda', { title: 'Futebol', date: dia, startTime: '10:00', forId: userB.id });
    await a.post('/api/bills', { name: 'Luz', amountCents: 18000, dueDay: 10, shared: true, startMonth: '2027-01', remindDaysBefore: 0 });
    expect(await geral(dia, '07:00')).toEqual([]);
    ctx.mailer.sent.length = 0;
    const luz = '💰 Luz, R$ 180,00, vence amanhã';
    expect((await geral(dia, '08:00')).map((s) => s.replace(/\u00a0/g, ' '))).toEqual([`ana: Bom dia, Ana! 💜 | Dia todo: Presente\n14h: Consulta\n${luz}`, `bia: Bom dia, Bia! 💜 | 10h: Futebol\n${luz}`]);
    expect(ctx.mailer.sent.map((m) => m.to)).toHaveLength(2);
    expect(ctx.mailer.sent.find((m) => m.toName === 'Bia')!.text).not.toMatch(/Presente|Consulta/);
    expect(await geral(dia, '08:05')).toEqual([]);
    expect(ctx.mailer.sent).toHaveLength(2);
    expect(await geral('2027-01-15', '08:00')).toEqual([]);
  });
});
