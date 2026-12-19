import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { setup, reset, createCouple, browser, PESSOA1, type Ctx } from './helpers';
import { pushOnce } from '../server/lib/push';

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

const SUB = { endpoint: 'https://push.example.com/aparelho-1', keys: { p256dh: 'BPa1chave-publica-de-teste', auth: 'auth-segredo-1' } };
const wait = () => new Promise((r) => setTimeout(r, 150));
const pushes = () => (ctx.app.deps.pusher as any).sent as { endpoint: string; msg: any }[];

describe('tema por pessoa', () => {
  it('cada pessoa escolhe o seu e não vai para o histórico do casal', async () => {
    const { a, b, userA } = await createCouple(ctx);
    const r = await a.patch('/api/profile', { theme: 'escuro', version: userA.version });
    expect(r.json().user.theme).toBe('escuro');
    expect((await b.get('/api/auth/me')).json().user.theme).toBe('sistema');
    const act = (await a.get('/api/activity')).json().items.map((i: any) => i.action);
    expect(act).not.toContain('profile.updated');
    expect((await a.patch('/api/profile', { theme: 'roxo', version: 2 })).statusCode).toBe(400);
  });
});

describe('notificações no celular', () => {
  it('liga, manda teste e desliga', async () => {
    const { a } = await createCouple(ctx);
    expect((await a.get('/api/push/status')).json().devices).toBe(0);
    expect((await a.post('/api/push/test')).statusCode).toBe(409);
    expect((await a.post('/api/push/subscribe', SUB)).statusCode).toBe(200);
    expect((await a.post('/api/push/test')).statusCode).toBe(200);
    expect(pushes().at(-1)).toMatchObject({ endpoint: SUB.endpoint, msg: { tag: 'teste' } });
    await a.post('/api/push/unsubscribe', { endpoint: SUB.endpoint });
    expect((await a.get('/api/push/status')).json().devices).toBe(0);
  });

  it('não aceita endereço que não seja https', async () => {
    const { a } = await createCouple(ctx);
    expect((await a.post('/api/push/subscribe', { ...SUB, endpoint: 'http://x.com/a' })).statusCode).toBe(400);
  });

  it('o mesmo aviso nunca chega duas vezes', async () => {
    const { a, userA } = await createCouple(ctx);
    await a.post('/api/push/subscribe', SUB);
    const msg = { title: 'Conta vence amanhã', body: 'Luz: R$ 120,00' };
    const r1 = await pushOnce(ctx.db, ctx.app.deps.pusher, { userId: userA.id, kind: 'bill.due', ref: 'conta-1:2026-12-20', msg });
    const r2 = await pushOnce(ctx.db, ctx.app.deps.pusher, { userId: userA.id, kind: 'bill.due', ref: 'conta-1:2026-12-20', msg });
    expect([r1, r2]).toEqual(['sent', 'duplicate']);
    expect(pushes().filter((p) => p.msg.title === msg.title)).toHaveLength(1);
  });

  it('aparelho que desinstalou o app é removido sozinho', async () => {
    const { a, userA } = await createCouple(ctx);
    await a.post('/api/push/subscribe', { ...SUB, endpoint: 'https://push.example.com/gone' });
    await pushOnce(ctx.db, ctx.app.deps.pusher, { userId: userA.id, kind: 'x', ref: '1', msg: { title: 't', body: 'b' } });
    expect((await a.get('/api/push/status')).json().devices).toBe(0);
  });
});

describe('avisos de segurança', () => {
  it('novo acesso e troca de senha avisam no celular E por e-mail', async () => {
    const { a } = await createCouple(ctx);
    await a.post('/api/push/subscribe', SUB);
    ctx.mailer.sent.length = 0;
    const outro = browser(ctx);
    await outro.post('/api/auth/login', { email: PESSOA1.email, password: PESSOA1.password });
    await wait();
    expect(pushes().some((p) => p.msg.title === 'Novo acesso à sua conta')).toBe(true);
    expect(ctx.mailer.sent.some((m) => m.to === PESSOA1.email && /Novo acesso/.test(m.subject))).toBe(true);

    await a.post('/api/auth/change-password', { current: PESSOA1.password, password: 'nova-senha-forte-1' });
    await wait();
    expect(pushes().some((p) => p.msg.title === 'Sua senha foi trocada')).toBe(true);
    expect(ctx.mailer.sent.some((m) => /senha foi trocada/.test(m.subject))).toBe(true);
  });
});

describe('bloqueio do app (digital ou senha)', () => {
  const parado = () => ctx.db.execute(sql`update sessions set active_at = now() - interval '10 minutes'`);

  it('depois de alguns minutos parado, os dados ficam bloqueados até confirmar a senha', async () => {
    const { a } = await createCouple(ctx);
    expect((await a.get('/api/auth/me')).statusCode).toBe(200);
    await parado();
    const me = await a.get('/api/auth/me');
    expect(me.statusCode).toBe(423);
    expect((await a.get('/api/activity')).statusCode).toBe(423);
    const info = (await a.get('/api/auth/lock/info')).json();
    expect(info).toMatchObject({ locked: true, hasBiometric: false, user: { displayName: 'Ana' } });
    expect(JSON.stringify(info)).not.toContain('@');
    expect((await a.post('/api/auth/lock/password', { password: 'errada-123' })).statusCode).toBe(400);
    expect((await a.post('/api/auth/lock/password', { password: PESSOA1.password })).statusCode).toBe(200);
    expect((await a.get('/api/auth/me')).statusCode).toBe(200);
  });

  it('ao abrir o app de novo, bloqueia na hora', async () => {
    const { a } = await createCouple(ctx);
    await a.post('/api/auth/lock');
    expect((await a.get('/api/auth/me')).statusCode).toBe(423);
  });

  it('5 senhas erradas no bloqueio desconectam o aparelho', async () => {
    const { a } = await createCouple(ctx);
    await parado();
    for (let i = 0; i < 4; i++) expect((await a.post('/api/auth/lock/password', { password: 'errada-' + i })).statusCode).toBe(400);
    expect((await a.post('/api/auth/lock/password', { password: 'errada-5' })).statusCode).toBe(401);
    expect((await a.post('/api/auth/lock/password', { password: PESSOA1.password })).statusCode).toBe(401);
  });

  it('pedir para cadastrar digital exige o app desbloqueado', async () => {
    const { a } = await createCouple(ctx);
    const ok = await a.post('/api/auth/biometric/register/options');
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ rp: { name: 'Cofrinho a Dois', id: 'localhost' }, authenticatorSelection: { userVerification: 'required', residentKey: 'discouraged' } });
    await parado();
    expect((await a.post('/api/auth/biometric/register/options')).statusCode).toBe(423);
    // sem digital cadastrada, não dá para desbloquear por digital
    expect((await a.post('/api/auth/lock/biometric/options')).statusCode).toBe(404);
    expect((await a.post('/api/auth/lock/biometric/verify', { id: 'falsa', response: {} })).statusCode).toBe(400);
  });
});

describe('termos de uso (LGPD)', () => {
  it('cadastro exige aceitar os termos e guarda a versão', async () => {
    const a = browser(ctx);
    const sem = await a.post('/api/auth/register', { ...PESSOA1, acceptTerms: false, setupCode: 'codigo-teste' });
    expect(sem.statusCode).toBe(400);
    expect(sem.json().error.message).toMatch(/Termos/);
    const ok = await a.post('/api/auth/register', { ...PESSOA1, setupCode: 'codigo-teste' });
    expect(ok.json().user.termsVersion).toBe(1);
  });

  it('quem ainda não aceitou consegue aceitar pelo app', async () => {
    const { a } = await createCouple(ctx);
    await ctx.db.execute(sql`update users set terms_version = 0`);
    expect((await a.get('/api/auth/me')).json().user.termsVersion).toBe(0);
    expect((await a.post('/api/profile/accept-terms', { version: 1 })).json().user.termsVersion).toBe(1);
  });
});
