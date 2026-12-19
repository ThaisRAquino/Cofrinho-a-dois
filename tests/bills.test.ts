import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setup, reset, createCouple, type Ctx } from './helpers';
import { runNotifications } from '../server/notify/scheduler';
import { spMonth, addMonths } from '../server/lib/time';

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

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SUB = (n: string) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: 'BPa1chave-publica-de-teste', auth: 'auth-segredo-1' } });
const pushes = () => (ctx.app.deps.pusher as any).sent as { endpoint: string; msg: any }[];
const M = '2026-12';

describe('contas do mês', () => {
  it('cria, lista no mês com vencimento e totais, paga e desfaz', async () => {
    const { a } = await createCouple(ctx);
    const r = await a.post('/api/bills', { name: 'Luz', amountCents: 12050, dueDay: 10, category: 'energia', startMonth: M });
    expect(r.statusCode).toBe(201);
    const id = r.json().id;
    let list = (await a.get(`/api/bills?month=${M}`)).json();
    expect(list.items).toHaveLength(1);
    expect(list.items[0].month).toMatchObject({ amountCents: 12050, dueDate: '2026-12-10' });
    expect(list.totals).toMatchObject({ totalCents: 12050, pendingCents: 12050, paidCents: 0 });

    // o mesmo mês listado de novo não duplica
    await a.get(`/api/bills?month=${M}`);
    expect((await a.get(`/api/bills?month=${M}`)).json().items).toHaveLength(1);

    await a.post(`/api/bills/${id}/months/${M}/pay`, { paidAmountCents: 13000 });
    await a.post(`/api/bills/${id}/months/${M}/pay`, {}); // pagar de novo não muda nada
    list = (await a.get(`/api/bills?month=${M}`)).json();
    expect(list.items[0].month).toMatchObject({ status: 'paga', paidAmountCents: 13000 });
    expect(list.totals).toMatchObject({ paidCents: 13000, pendingCents: 0 });

    await a.post(`/api/bills/${id}/months/${M}/unpay`);
    expect((await a.get(`/api/bills?month=${M}`)).json().items[0].month.paidAt).toBeNull();
  });

  it('dia 31 em fevereiro vira o último dia do mês', async () => {
    const { a } = await createCouple(ctx);
    await a.post('/api/bills', { name: 'Aluguel', amountCents: 150000, dueDay: 31, startMonth: '2027-01' });
    expect((await a.get('/api/bills?month=2027-02')).json().items[0].month.dueDate).toBe('2027-02-28');
  });

  it('conta com fim não aparece depois do último mês; antes do início também não', async () => {
    const { a } = await createCouple(ctx);
    await a.post('/api/bills', { name: 'Curso', amountCents: 9900, dueDay: 5, startMonth: '2027-01', endMonth: '2027-03' });
    expect((await a.get('/api/bills?month=2026-12')).json().items).toHaveLength(0);
    expect((await a.get('/api/bills?month=2027-03')).json().items).toHaveLength(1);
    expect((await a.get('/api/bills?month=2027-04')).json().items).toHaveLength(0);
  });

  it('individual: o outro não vê nem nos totais; do casal: os dois veem e podem pagar', async () => {
    const { a, b } = await createCouple(ctx);
    const priv = (await a.post('/api/bills', { name: 'Academia', amountCents: 8000, dueDay: 5, startMonth: M })).json().id;
    const shared = (await a.post('/api/bills', { name: 'Internet', amountCents: 10000, dueDay: 15, startMonth: M, shared: true })).json().id;
    const listB = (await b.get(`/api/bills?month=${M}`)).json();
    expect(listB.items.map((i: any) => i.name)).toEqual(['Internet']);
    expect(listB.totals.totalCents).toBe(10000);
    expect((await b.post(`/api/bills/${priv}/months/${M}/pay`)).statusCode).toBe(404);
    expect((await b.post(`/api/bills/${shared}/months/${M}/pay`)).statusCode).toBe(200);
    // só o dono muda o compartilhamento
    const v = (await b.get(`/api/bills?month=${M}`)).json().items[0].version;
    expect((await b.patch(`/api/bills/${shared}`, { shared: false, version: v })).statusCode).toBe(403);
    // histórico: o item individual não aparece para o outro
    const actB = (await b.get('/api/activity')).json().items;
    expect(actB.some((i: any) => i.data?.name === 'Academia')).toBe(false);
  });

  it('mudar o valor vale para os meses ainda não pagos; valor só deste mês também', async () => {
    const { a } = await createCouple(ctx);
    const cur = spMonth();
    const id = (await a.post('/api/bills', { name: 'Água', amountCents: 5000, dueDay: 20, startMonth: cur })).json().id;
    await a.get(`/api/bills?month=${cur}`);
    await a.patch(`/api/bills/${id}`, { amountCents: 6000, version: 1 });
    let item = (await a.get(`/api/bills?month=${cur}`)).json().items[0];
    expect(item.month.amountCents).toBe(6000);
    await a.patch(`/api/bills/${id}/months/${cur}`, { amountCents: 7350, version: item.month.version });
    item = (await a.get(`/api/bills?month=${cur}`)).json().items[0];
    expect(item.month.amountCents).toBe(7350);
    expect((await a.get(`/api/bills?month=${addMonths(cur, 1)}`)).json().items[0].month.amountCents).toBe(6000);
    // versão antiga: avisa que mudou em outro aparelho
    expect((await a.patch(`/api/bills/${id}`, { amountCents: 1, version: 1 })).statusCode).toBe(409);
  });

  it('excluir: sai deste mês (mesmo paga), dos próximos e do painel; meses anteriores ficam; restaurar traz de volta', async () => {
    const { a } = await createCouple(ctx);
    const cur = spMonth();
    const prev = addMonths(cur, -1);
    const id = (await a.post('/api/bills', { name: 'Streaming', amountCents: 3990, dueDay: 1, startMonth: prev })).json().id;
    await a.post(`/api/bills/${id}/months/${prev}/pay`);
    await a.post(`/api/bills/${id}/months/${cur}/pay`);
    await a.get(`/api/bills?month=${addMonths(cur, 1)}`);
    await a.del(`/api/bills/${id}`);
    const now = (await a.get(`/api/bills?month=${cur}`)).json();
    expect(now.items).toHaveLength(0);
    expect(now.totals.totalCents).toBe(0);
    expect(now.archived).toHaveLength(1);
    expect((await a.get(`/api/dashboard?month=${cur}`)).json().outCents).toBe(0);
    expect((await a.get(`/api/bills?month=${addMonths(cur, 1)}`)).json().items).toHaveLength(0);
    expect((await a.get(`/api/bills?month=${prev}`)).json().items).toHaveLength(1);
    await a.post(`/api/bills/${id}/restore`);
    expect((await a.get(`/api/bills?month=${cur}`)).json().items).toHaveLength(1);
  });

  it('corrigir o valor de conta já paga atualiza o mês atual (valor e valor pago)', async () => {
    const { a } = await createCouple(ctx);
    const cur = spMonth();
    const id = (await a.post('/api/bills', { name: 'Spotify', amountCents: 1700, dueDay: 20, startMonth: cur })).json().id;
    await a.post(`/api/bills/${id}/months/${cur}/pay`);
    await a.patch(`/api/bills/${id}`, { amountCents: 1400, version: 1 });
    const r = (await a.get(`/api/bills?month=${cur}`)).json();
    expect(r.items[0].month).toMatchObject({ amountCents: 1400, paidAmountCents: 1400, status: 'paga' });
    expect(r.totals).toMatchObject({ totalCents: 1400, paidCents: 1400 });
  });

  it('valida os campos', async () => {
    const { a } = await createCouple(ctx);
    expect((await a.post('/api/bills', { name: '', amountCents: 100, dueDay: 5 })).statusCode).toBe(400);
    expect((await a.post('/api/bills', { name: 'X', amountCents: 10.5, dueDay: 5 })).statusCode).toBe(400);
    expect((await a.post('/api/bills', { name: 'X', amountCents: 100, dueDay: 32 })).statusCode).toBe(400);
    expect((await a.get('/api/bills?month=2026-13')).statusCode).toBe(400);
  });
});

describe('comprovantes', () => {
  it('anexa foto ao mês da conta, abre e remove; o outro não abre comprovante de conta individual', async () => {
    const { a, b } = await createCouple(ctx);
    const id = (await a.post('/api/bills', { name: 'Luz', amountCents: 100, dueDay: 10, startMonth: M })).json().id;
    const bmId = (await a.get(`/api/bills?month=${M}`)).json().items[0].month.id;
    const up = await a.post('/api/attachments', { kind: 'bill_month', refId: bmId, name: 'comprovante.png', dataBase64: PNG });
    expect(up.statusCode).toBe(201);
    const fileId = up.json().id;
    expect((await a.get(`/api/bills?month=${M}`)).json().items[0].month.attachments).toHaveLength(1);
    expect((await a.get(`/api/attachments/${fileId}/file`)).statusCode).toBe(200);
    expect((await b.get(`/api/attachments/${fileId}/file`)).statusCode).toBe(404);
    expect((await b.post('/api/attachments', { kind: 'bill_month', refId: bmId, dataBase64: PNG })).statusCode).toBe(404);
    expect((await a.post('/api/attachments', { kind: 'bill_month', refId: bmId, dataBase64: Buffer.from('<script>').toString('base64') })).statusCode).toBe(400);
    await a.del(`/api/attachments/${fileId}`);
    expect((await a.get(`/api/bills?month=${M}`)).json().items[0].month.attachments).toHaveLength(0);
    void id;
  });
});

describe('aviso de conta paga', () => {
  it('conta do casal paga por um: o outro recebe aviso; conta individual não avisa', async () => {
    const { a, b } = await createCouple(ctx);
    await a.post('/api/push/subscribe', SUB('ana'));
    await b.post('/api/push/subscribe', SUB('bia'));
    const id = (await a.post('/api/bills', { name: 'Luz', amountCents: 12000, dueDay: 10, shared: true, startMonth: M })).json().id;
    await b.post(`/api/bills/${id}/months/${M}/pay`, {});
    await new Promise((r) => setTimeout(r, 200));
    expect(pushes()).toHaveLength(1);
    expect(pushes()[0].endpoint).toContain('ana');
    expect(pushes()[0].msg.title).toBe('Luz foi paga');
    const ind = (await a.post('/api/bills', { name: 'Academia', amountCents: 9000, dueDay: 10, startMonth: M })).json().id;
    await a.post(`/api/bills/${ind}/months/${M}/pay`, {});
    await new Promise((r) => setTimeout(r, 200));
    expect(pushes()).toHaveLength(1);
  });
});

describe('aviso de meta', () => {
  it('quadradinho marcado em meta do casal avisa o outro', async () => {
    const { a, b } = await createCouple(ctx);
    await a.post('/api/push/subscribe', SUB('ana'));
    await b.post('/api/push/subscribe', SUB('bia'));
    const id = (await a.post('/api/goals', { name: 'Viagem', targetCents: 100000, squares: 10 })).json().id;
    await a.post(`/api/goals/${id}/marks`, { index: 0 });
    await new Promise((r) => setTimeout(r, 200));
    expect(pushes()).toHaveLength(1);
    expect(pushes()[0].endpoint).toContain('bia');
    expect(pushes()[0].msg.body).toContain('10%');
  });
});

describe('avisos de vencimento e lembretes', () => {
  it('avisa X dias antes, no dia e atrasada; cada aviso uma vez só; conta paga não avisa', async () => {
    const { a, b } = await createCouple(ctx);
    await a.post('/api/push/subscribe', SUB('ana'));
    await b.post('/api/push/subscribe', SUB('bia'));
    const luz = (await a.post('/api/bills', { name: 'Luz', amountCents: 12050, dueDay: 22, startMonth: M, remindDaysBefore: 2 })).json().id;
    await a.post('/api/bills', { name: 'Internet', amountCents: 9990, dueDay: 22, startMonth: M, shared: true, remindDaysBefore: 2 });
    const at = (d: string, h = 10) => new Date(`${d}T${String(h + 3).padStart(2, '0')}:00:00Z`); // hora de São Paulo

    expect(await runNotifications(ctx.db, ctx.app.deps.pusher, at('2026-12-19'))).toHaveLength(0); // 3 dias antes: ainda não
    expect(await runNotifications(ctx.db, ctx.app.deps.pusher, at('2026-12-20', 7))).toHaveLength(0); // antes das 9h
    const antes = await runNotifications(ctx.db, ctx.app.deps.pusher, at('2026-12-20'));
    expect(antes).toHaveLength(3); // Luz para a Ana; Internet (do casal) para as duas
    expect(pushes().find((p) => p.endpoint.endsWith('ana') && p.msg.title === 'Luz vence em 2 dias')?.msg).toMatchObject({
      body: expect.stringContaining('R$'),
      url: `/contas?mes=${M}&conta=${luz}`,
    });
    expect(pushes().some((p) => p.endpoint.endsWith('bia') && p.msg.title.startsWith('Luz'))).toBe(false);
    expect(await runNotifications(ctx.db, ctx.app.deps.pusher, at('2026-12-21'))).toHaveLength(0); // já avisou "antes"

    await a.post(`/api/bills/${luz}/months/${M}/pay`);
    const hoje = await runNotifications(ctx.db, ctx.app.deps.pusher, at('2026-12-22'));
    expect(hoje).toHaveLength(2); // só a Internet (Luz foi paga)
    expect(pushes().at(-1)!.msg.title).toBe('Internet vence hoje');
    const atrasada = await runNotifications(ctx.db, ctx.app.deps.pusher, at('2026-12-23'));
    expect(atrasada).toHaveLength(2);
    expect(pushes().at(-1)!.msg.title).toBe('Internet está atrasada');
    expect(await runNotifications(ctx.db, ctx.app.deps.pusher, at('2026-12-24'))).toHaveLength(0);
  });

  it('lembretes programados chegam nos dias e hora escolhidos, uma vez por dia', async () => {
    const { a, b } = await createCouple(ctx);
    await a.post('/api/push/subscribe', SUB('ana'));
    await b.post('/api/push/subscribe', SUB('bia'));
    const r = await a.post('/api/reminders', { title: 'Guardar dinheiro', message: 'Separe a parte da meta.', days: [20, 5, 5], hour: 9, shared: true });
    expect(r.statusCode).toBe(201);
    expect(r.json().days).toEqual([5, 20]);
    const at = (d: string, h: number) => new Date(`${d}T${String(h + 3).padStart(2, '0')}:00:00Z`);
    expect(await runNotifications(ctx.db, ctx.app.deps.pusher, at('2026-12-05', 8))).toHaveLength(0);
    expect(await runNotifications(ctx.db, ctx.app.deps.pusher, at('2026-12-05', 9))).toHaveLength(2);
    expect(await runNotifications(ctx.db, ctx.app.deps.pusher, at('2026-12-05', 15))).toHaveLength(0);
    expect(await runNotifications(ctx.db, ctx.app.deps.pusher, at('2026-12-06', 9))).toHaveLength(0);
    expect(pushes().at(-1)!.msg).toMatchObject({ title: 'Guardar dinheiro', body: 'Separe a parte da meta.' });

    // dia 31 em mês de 30 dias cai no último dia
    await a.patch(`/api/reminders/${r.json().id}`, { days: [31], version: 1 });
    expect(await runNotifications(ctx.db, ctx.app.deps.pusher, at('2027-04-30', 10))).toHaveLength(2);

    // desligado não avisa; o outro não apaga lembrete que não é dele
    await a.patch(`/api/reminders/${r.json().id}`, { active: false, version: 2 });
    expect(await runNotifications(ctx.db, ctx.app.deps.pusher, at('2027-05-31', 10))).toHaveLength(0);
    expect((await b.del(`/api/reminders/${r.json().id}`)).statusCode).toBe(403);
    expect((await a.del(`/api/reminders/${r.json().id}`)).statusCode).toBe(200);
  });
});
