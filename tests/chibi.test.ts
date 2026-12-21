import { createHash } from 'node:crypto';
import { OFICIAL } from '../server/routes/chibi';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { browser, setup, reset, createCouple, type Ctx } from './helpers';
import { addDays, spToday } from '../server/lib/time';
import { LOJINHA, PRESENTES } from '../server/lib/lojinha';
import { acessorio, FUNDOS, MOLDURAS } from '../web/src/chibi/itens';
import { climaDoDia } from '../web/src/chibi/Palquinho';
import { reacaoDe, reacaoDoPar } from '../web/src/chibi/Reacoes';

let ctx: Ctx;
beforeAll(async () => (ctx = await setup()));
afterAll(async () => {
  await ctx.app.close();
  await ctx.client.end();
});
beforeEach(() => reset(ctx));

type Cliente = Awaited<ReturnType<typeof createCouple>>['a'];
const ver = async (c: Cliente) => (await c.get('/api/chibi')).json();
const moedas = async (c: Cliente) => (await ver(c)).moedas as number;
const hoje = spToday();
const tarefa = async (c: Cliente, extra: object = {}) => (await c.post('/api/chores', { title: 'Lavar a louça', kind: 'diaria', ...extra })).json().id as string;
const evento = async (c: Cliente, extra: object = {}) => (await c.post('/api/agenda', { title: 'Consulta', date: hoje, category: 'saude', ...extra })).json();
/** Dá moedas direto no banco, para testar a lojinha. */
async function rico(userId: string, amount: number) {
  const { coins } = await import('../server/db/schema');
  await ctx.db.insert(coins).values({ userId, amount, ref: `teste:${userId}:${Math.random()}` });
}

const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(40)]).toString('base64');
const p2 = [1, 2];
const boneco = {
  rig: { armS: p2, upRot: p2, shoulder: p2, shoulderR: p2, shoulderDown: p2, neck: p2, headTop: p2, face: p2, eyes: [p2, p2], lens: 1, eyeDist: 1, tilt: 1, chest: p2, hip: p2, feet: p2, chin: p2, mouth: p2, brow: [p2, p2], bbox: [0, 0, 1, 1], ref: [0.5, 0.5, 0.5] },
  parts: Object.fromEntries(['head', 'body', 'armUp', 'armDown'].map((k) => [k, { x: 0, y: 0, w: 1, h: 1, u: 0, v: 0, uw: 1, uh: 1 }])),
  size: [10, 10],
  atlas: WEBP,
  mask: WEBP,
};
const pacote = { format: 'cofrinho-chibi', v: 1, chars: [boneco, boneco] };

describe('moedinhas', () => {
  it('tarefa rende para quem fez, uma vez só; desmarcar devolve', async () => {
    const { a, b } = await createCouple(ctx);
    const t = await tarefa(a);
    const s = await tarefa(a, { kind: 'semanal', weekdays: [0, 1, 2, 3, 4, 5, 6] });
    expect((await b.post(`/api/chores/${t}/done/${hoje}`)).json()).toMatchObject({ already: false, moedas: 5 });
    expect((await b.post(`/api/chores/${t}/done/${hoje}`)).json().already).toBe(true);
    expect((await a.post(`/api/chores/${s}/done/${hoje}`)).json().moedas).toBe(15);
    expect([await moedas(a), await moedas(b)]).toEqual([15, 5]);
    await b.del(`/api/chores/${t}/done/${hoje}`);
    expect(await moedas(b)).toBe(0);
    await a.post(`/api/chores/${t}/done/${hoje}`);
    expect(await moedas(a)).toBe(20);
  });

  it('valores editáveis valem só dali em diante', async () => {
    const { a, b } = await createCouple(ctx);
    const t = await tarefa(a);
    await a.post(`/api/chores/${t}/done/${hoje}`);
    expect((await b.put('/api/chibi/ajustes', { valores: { diaria: 8, semanal: 0, compromisso: 20 } })).statusCode).toBe(200);
    expect((await b.put('/api/chibi/ajustes', { valores: { diaria: 500, semanal: 0, compromisso: 20 } })).statusCode).toBe(400);
    expect(await moedas(a)).toBe(5);
    const s = await tarefa(a, { kind: 'semanal', weekdays: [0, 1, 2, 3, 4, 5, 6] });
    expect((await a.post(`/api/chores/${s}/done/${hoje}`)).json().moedas).toBe(0);
    expect((await a.post(`/api/agenda/${(await evento(a)).id}/done`, {})).json().moedas).toBe(20);
    expect(await moedas(a)).toBe(25);
  });

  it('compromisso que muda de série leva as moedinhas: desmarcar depois devolve certo', async () => {
    const { a } = await createCouple(ctx);
    const e = await evento(a, { repeat: 'semana' });
    await a.post(`/api/agenda/${e.id}/done`, { day: hoje });
    expect(await moedas(a)).toBe(10);
    // muda só este dia: vira outro compromisso, com o "feito" junto
    const n = (await a.patch(`/api/agenda/${e.id}`, { title: 'Consulta remarcada', scope: 'dia', day: hoje, version: e.version })).json();
    expect(n.id).not.toBe(e.id);
    expect(await moedas(a)).toBe(10);
    expect((await a.del(`/api/agenda/${n.id}/done?day=${hoje}`)).statusCode).toBe(200);
    expect(await moedas(a)).toBe(0);
  });

  it('compra da lista rende uma vez; compra de um compromisso não rende em dobro', async () => {
    const { a } = await createCouple(ctx);
    const item = async (extra: object = {}) => {
      const id = (await a.post('/api/shopping', { name: `Item ${Math.random()}`, ...extra })).json().id;
      await a.patch(`/api/shopping/${id}`, { bought: true });
    };
    await item();
    expect((await a.post('/api/shopping/finish', {})).json().moedas).toBe(10);
    const e = await evento(a, { category: 'compras' });
    await a.post(`/api/agenda/${e.id}/done`, {});
    await item({ eventId: e.id, day: hoje });
    expect((await a.post('/api/shopping/finish', { eventId: e.id, day: hoje })).json().moedas).toBe(0);
    expect(await moedas(a)).toBe(20);
  });
});

describe('lojinha e guarda-roupa', () => {
  it('compra com saldo, sem gastar em dobro, e veste só o que é seu', async () => {
    const { a, b, userA, userB } = await createCouple(ctx);
    expect((await a.post('/api/chibi/comprar', { item: 'laco' })).json().error.message).toContain('Faltam 60 moedinhas');
    await rico(userA.id, 100);
    expect((await a.put('/api/chibi/look', { look: { cabeca: 'laco' } })).statusCode).toBe(400);
    const juntos = await Promise.all([a.post('/api/chibi/comprar', { item: 'laco' }), a.post('/api/chibi/comprar', { item: 'laco' })]);
    expect(juntos.map((r) => r.statusCode)).toEqual([200, 200]);
    expect(await moedas(a)).toBe(40);
    // dois itens ao mesmo tempo com saldo para um só
    const dois = await Promise.all([a.post('/api/chibi/comprar', { item: 'roupa-rosa' }), a.post('/api/chibi/comprar', { item: 'roupa-azul' })]);
    expect(dois.map((r) => r.statusCode).sort()).toEqual([200, 400]);
    expect(await moedas(a)).toBe(0);
    expect((await a.put('/api/chibi/look', { look: { rosto: 'laco' } })).statusCode).toBe(400);
    expect((await a.put('/api/chibi/look', { look: { cabeca: 'laco' } })).statusCode).toBe(200);
    expect((await b.put('/api/chibi/look', { look: { cabeca: 'laco' } })).statusCode).toBe(400);
    const deB = await ver(b);
    expect(deB.looks).toEqual({ [userA.id]: { cabeca: 'laco' }, [userB.id]: {} });
    expect([deB.moedas, deB.meus]).toEqual([0, PRESENTES]); // o saldo do outro não aparece
  });

  it('a roupinha de Natal é presente: dá para vestir sem comprar, e não fica à venda', async () => {
    const { b } = await createCouple(ctx);
    const look = { cabeca: 'gorro-natal', roupa: 'roupa-natal', baixo: 'baixo-natal' };
    expect((await b.put('/api/chibi/look', { look })).json()).toEqual({ look });
    expect((await b.post('/api/chibi/comprar', { item: 'gorro-natal' })).statusCode).toBe(404);
    expect((await b.put('/api/chibi/look', { look: { ...look, rosto: 'oculos-coracao' } })).statusCode).toBe(400);
  });

  it('todo item da lojinha tem aparência no app', () => {
    for (const i of LOJINHA) expect(i.lugar === 'fundo' ? FUNDOS[i.id] : i.lugar === 'moldura' ? MOLDURAS[i.id] : acessorio(i.id), i.id).toBeTruthy();
    expect(new Set(LOJINHA.map((i) => i.id)).size).toBe(LOJINHA.length);
  });
});

describe('contagem do mês', () => {
  it('separa os meses, junta tarefa, compromisso e compra, e não entrega o que é "só eu vejo"', async () => {
    const { a, b, userA, userB } = await createCouple(ctx);
    const t = await tarefa(a);
    await a.post(`/api/chores/${t}/done/${hoje}`);
    await b.post(`/api/agenda/${(await evento(b)).id}/done`, {});
    await a.post(`/api/agenda/${(await evento(a, { private: true, forId: userA.id })).id}/done`, {});
    const { choreDone } = await import('../server/db/schema');
    const passado = addDays(hoje.slice(0, 8) + '01', -3);
    await ctx.db.insert(choreDone).values({ choreId: t, date: passado, title: 'x', emoji: 'x', doneBy: userB.id });
    const d = await ver(b);
    expect(d.mes).toEqual({ mes: hoje.slice(0, 7), feitos: { [userA.id]: 1, [userB.id]: 1 } });
    expect(d.historico).toEqual([{ mes: passado.slice(0, 7), feitos: { [userB.id]: 1 } }]);
  });
});

describe('desenhos', () => {
  it('só o casal recebe; arquivo errado é recusado; trocar inverte quem é quem', async () => {
    const { a, b, userA, userB } = await createCouple(ctx);
    expect(await ver(a)).toMatchObject({ pacote: null, animar: true });
    expect((await a.get('/api/chibi/pacote')).statusCode).toBe(404);
    for (const ruim of [{}, { ...pacote, format: 'x' }, { ...pacote, chars: [{ ...boneco, atlas: Buffer.from('<script>alert(1)</script>').toString('base64') }] }]) expect((await a.put('/api/chibi/pacote', { pacote: ruim })).statusCode).toBe(400);
    expect((await a.put('/api/chibi/pacote', { pacote: { ...pacote, extra: 'fica de fora' } })).statusCode).toBe(200);
    const d = await ver(b);
    expect(d.primeiro).toBe(userA.id);
    const r = await b.get(d.pacote);
    expect(r.json().chars).toHaveLength(2);
    expect(r.json()).not.toHaveProperty('extra');
    expect(r.headers['cache-control']).toContain('private');
    await b.post('/api/chibi/trocar');
    expect((await ver(a)).primeiro).toBe(userB.id);
    // trocar o arquivo apaga o antigo do armazenamento
    await b.put('/api/chibi/pacote', { pacote });
    expect(await ctx.storage.list('chibis/')).toHaveLength(1);
    expect((await ver(a)).primeiro).toBe(userB.id);
  });

  it('desenhos oficiais entram sem login só com o arquivo exato, e nunca por cima do que já existe', async () => {
    const { a, b, userA } = await createCouple(ctx);
    const arquivo = JSON.stringify(pacote);
    const fora = browser(ctx);
    const antes = OFICIAL.sha256;
    expect((await fora.post('/api/chibi/oficial', { arquivo })).statusCode).toBe(404);
    OFICIAL.sha256 = createHash('sha256').update(arquivo).digest('hex');
    try {
      expect((await fora.post('/api/chibi/oficial', { arquivo: arquivo + ' ' })).statusCode).toBe(404);
      expect((await fora.post('/api/chibi/oficial', { arquivo })).json()).toEqual({ ok: true, feitos: 1 });
      const d = await ver(b);
      expect(d.primeiro).toBe(userA.id);
      expect((await b.get(d.pacote)).statusCode).toBe(200);
      expect((await fora.get(d.pacote)).statusCode).toBe(401); // só o casal vê
      expect((await fora.post('/api/chibi/oficial', { arquivo })).json()).toEqual({ ok: true, feitos: 0 });
      expect((await ver(a)).pacote).toBe(d.pacote);
    } finally {
      OFICIAL.sha256 = antes;
    }
  });
});

describe('reações', () => {
  it('cada ação do app tem a sua, e repetir ou desfazer não comemora', () => {
    expect(reacaoDe('POST', '/api/chores/1/done/2026-01-01', { already: false, moedas: 5 })).toMatchObject({ acao: 'moedas', moedas: 5 });
    expect(reacaoDe('POST', '/api/chores/1/done/2026-01-01', { already: true })).toBeNull();
    expect(reacaoDe('DELETE', '/api/chores/1/done/2026-01-01', {})).toBeNull();
    expect(reacaoDe('POST', '/api/bills/1/months/2026-01/pay', { ok: true })).toMatchObject({ acao: 'festa', texto: 'Conta paga! 🎉' });
    expect(reacaoDe('POST', '/api/bills/1/months/2026-01/unpay', { ok: true })).toBeNull();
    expect(reacaoDe('POST', '/api/goals/1/marks', { ok: true })).toMatchObject({ quem: 'dois', acao: 'juntos' });
    expect(reacaoDe('POST', '/api/expenses', { id: '1' })).toMatchObject({ acao: 'anotar' });
    expect(reacaoDe('POST', '/api/incomes', { id: '1' })).toMatchObject({ acao: 'anotar' });
    expect(reacaoDe('POST', '/api/agenda', { id: '1' })).toBeNull();
    expect(reacaoDoPar('conta', 'Bruno')?.texto).toContain('Bruno pagou');
    expect(reacaoDoPar('outra', 'Bruno')).toBeNull();
  });

  it('avisa o outro celular só do que os dois veem', async () => {
    const { a, userA } = await createCouple(ctx);
    const vistos: string[] = [];
    const publica = ctx.hub.publish.bind(ctx.hub);
    ctx.hub.publish = (c, e) => {
      if (e.type === 'chibi.acao') vistos.push((e.data as { acao: string }).acao);
      publica(c, e);
    };
    try {
      await a.post(`/api/agenda/${(await evento(a, { private: true, forId: userA.id })).id}/done`, {});
      await a.post('/api/expenses', { description: 'Presente', amountCents: 1000, paymentMethod: 'pix', shared: false });
      expect(vistos).toEqual([]);
      await a.post('/api/expenses', { description: 'Pão', amountCents: 1000, paymentMethod: 'pix', shared: true });
      await a.post(`/api/chores/${await tarefa(a)}/done/${hoje}`);
      expect(vistos).toEqual(['anotar', 'tarefa']);
    } finally {
      ctx.hub.publish = publica;
    }
  });

  it('o Início mostra como está o dia', () => {
    const nada = { vencendo: null, tarefas: false, compromissos: false, contaPerto: false };
    expect(climaDoDia(nada).acao).toBe('descanso');
    expect(climaDoDia({ ...nada, vencendo: 'hoje' }).acao).toBe('preocupado');
    expect(climaDoDia({ ...nada, tarefas: true, compromissos: true }).texto).toContain('tarefinha da casa e compromisso');
  });
});
