import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { setup, reset, browser, createCouple, PESSOA1, type Ctx } from './helpers';
import { sessions } from '../server/db/schema';

let ctx: Ctx;
beforeAll(async () => (ctx = await setup()));
afterAll(async () => {
  await ctx.app.close();
  await ctx.client.end();
});
beforeEach(() => reset(ctx));

describe('primeira conta', () => {
  it('exige o código de criação', async () => {
    const a = browser(ctx);
    expect((await a.get('/api/setup-status')).json()).toEqual({ needsSetup: true });
    const sem = await a.post('/api/auth/register', PESSOA1);
    expect(sem.statusCode).toBe(403);
    const errado = await a.post('/api/auth/register', { ...PESSOA1, setupCode: 'nao' });
    expect(errado.statusCode).toBe(403);
    const ok = await a.post('/api/auth/register', { ...PESSOA1, setupCode: 'codigo-teste' });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().user.email).toBe(PESSOA1.email);
    expect(ok.json().user).not.toHaveProperty('passwordHash');
    expect(a.cookie).toMatch(/^cofrinho_sid=/);
  });

  it('depois da primeira conta, cadastro só por convite', async () => {
    await browser(ctx).post('/api/auth/register', { ...PESSOA1, setupCode: 'codigo-teste' });
    const r = await browser(ctx).post('/api/auth/register', {
      email: 'estranho@example.com',
      password: 'senha-forte-999',
      displayName: 'X',
      acceptTerms: true,
      setupCode: 'codigo-teste',
    });
    expect(r.statusCode).toBe(403);
    expect(r.json().error.message).toMatch(/convite/);
  });

  it('senha curta mostra mensagem clara', async () => {
    const r = await browser(ctx).post('/api/auth/register', { ...PESSOA1, password: 'curta', setupCode: 'codigo-teste' });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.message).toMatch(/10 caracteres/);
  });
});

describe('login e sessão', () => {
  it('entra, vê o próprio perfil e sai', async () => {
    await browser(ctx).post('/api/auth/register', { ...PESSOA1, setupCode: 'codigo-teste' });
    const a = browser(ctx);
    const bad = await a.post('/api/auth/login', { email: PESSOA1.email, password: 'errada-errada' });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.message).toBe('E-mail ou senha incorretos.');
    const ok = await a.post('/api/auth/login', { email: 'PESSOA1@example.com', password: PESSOA1.password });
    expect(ok.statusCode).toBe(200);
    const me = await a.get('/api/auth/me');
    expect(me.json().user.displayName).toBe('Ana');
    await a.post('/api/auth/logout');
    expect((await a.get('/api/auth/me')).statusCode).toBe(401);
  });

  it('bloqueia depois de 5 senhas erradas', async () => {
    await browser(ctx).post('/api/auth/register', { ...PESSOA1, setupCode: 'codigo-teste' });
    const a = browser(ctx);
    for (let i = 0; i < 5; i++) await a.post('/api/auth/login', { email: PESSOA1.email, password: 'errada-errada' });
    const r = await a.post('/api/auth/login', { email: PESSOA1.email, password: PESSOA1.password });
    expect(r.statusCode).toBe(429);
    expect(r.json().error.message).toMatch(/Tente de novo em/);
  });

  it('sessão dura 30 dias e é renovada com o uso', async () => {
    const a = browser(ctx);
    const reg = await a.post('/api/auth/register', { ...PESSOA1, setupCode: 'codigo-teste' });
    const userId = reg.json().user.id;
    const [s] = await ctx.db.select().from(sessions).where(eq(sessions.userId, userId));
    const days = (s.expiresAt.getTime() - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(29.9);
    // simula último uso há 2 dias, validade quase acabando
    await ctx.db
      .update(sessions)
      .set({ lastSeenAt: new Date(Date.now() - 2 * 86400000), expiresAt: new Date(Date.now() + 86400000) })
      .where(eq(sessions.id, s.id));
    expect((await a.get('/api/auth/me')).statusCode).toBe(200);
    const [s2] = await ctx.db.select().from(sessions).where(eq(sessions.id, s.id));
    expect((s2.expiresAt.getTime() - Date.now()) / 86400000).toBeGreaterThan(29.9);
  });

  it('sessão expirada pede login de novo', async () => {
    const a = browser(ctx);
    const reg = await a.post('/api/auth/register', { ...PESSOA1, setupCode: 'codigo-teste' });
    await ctx.db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.userId, reg.json().user.id));
    expect((await a.get('/api/auth/me')).statusCode).toBe(401);
  });

  it('pedido vindo de outro site é bloqueado', async () => {
    const a = browser(ctx);
    await a.post('/api/auth/register', { ...PESSOA1, setupCode: 'codigo-teste' });
    const r = await a.patch('/api/profile', { displayName: 'Hack', version: 1 }, { origin: 'https://site-malicioso.com' });
    expect(r.statusCode).toBe(403);
  });
});

describe('recuperação de senha', () => {
  it('manda link, troca a senha, derruba as outras sessões e o link vale uma vez', async () => {
    const outra = browser(ctx);
    await outra.post('/api/auth/register', { ...PESSOA1, setupCode: 'codigo-teste' });
    const a = browser(ctx);
    const r = await a.post('/api/auth/forgot', { email: PESSOA1.email });
    expect(r.statusCode).toBe(200);
    expect(ctx.mailer.sent).toHaveLength(1);
    const token = ctx.mailer.sent[0].text.match(/token=([\w-]+)/)![1];
    const ok = await a.post('/api/auth/reset', { token, password: 'nova-senha-789' });
    expect(ok.statusCode).toBe(200);
    expect((await outra.get('/api/auth/me')).statusCode).toBe(401);
    const de_novo = await a.post('/api/auth/reset', { token, password: 'mais-uma-senha-0' });
    expect(de_novo.statusCode).toBe(400);
    const login = await browser(ctx).post('/api/auth/login', { email: PESSOA1.email, password: 'nova-senha-789' });
    expect(login.statusCode).toBe(200);
  });

  it('não revela se o e-mail existe', async () => {
    const r = await browser(ctx).post('/api/auth/forgot', { email: 'ninguem@example.com' });
    expect(r.statusCode).toBe(200);
    expect(ctx.mailer.sent).toHaveLength(0);
  });
});

describe('aparelhos conectados', () => {
  it('lista e desconecta outro aparelho', async () => {
    const { a } = await createCouple(ctx);
    const celular2 = browser(ctx);
    await celular2.post('/api/auth/login', { email: PESSOA1.email, password: PESSOA1.password });
    const list = (await a.get('/api/auth/sessions')).json().sessions;
    expect(list).toHaveLength(2);
    const other = list.find((s: any) => !s.current);
    await a.del(`/api/auth/sessions/${other.id}`);
    expect((await celular2.get('/api/auth/me')).statusCode).toBe(401);
    expect((await a.get('/api/auth/me')).statusCode).toBe(200);
  });
});
