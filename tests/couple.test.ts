import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { setup, reset, browser, createCouple, PESSOA1, type Ctx } from './helpers';
import { coupleInvites } from '../server/db/schema';

let ctx: Ctx;
beforeAll(async () => (ctx = await setup()));
afterAll(async () => {
  await ctx.app.close();
  await ctx.client.end();
});
beforeEach(() => reset(ctx));

describe('convite do casal', () => {
  it('a segunda pessoa entra pelo link e as duas se veem', async () => {
    const { a, b, userA, userB } = await createCouple(ctx);
    expect(userB.coupleId).toBe(userA.coupleId);
    expect(userB.color).toBe('#3b82f6');
    expect(userA.color).toBe('#a855f7');
    expect((await a.get('/api/auth/me')).json().partner.displayName).toBe('Bia');
    expect((await b.get('/api/auth/me')).json().partner.displayName).toBe('Ana');
    // o parceiro não recebe o e-mail do outro
    expect((await a.get('/api/auth/me')).json().partner).not.toHaveProperty('email');
  });

  it('link mostra só o primeiro nome de quem convidou', async () => {
    const a = browser(ctx);
    await a.post('/api/auth/register', { ...PESSOA1, displayName: 'Ana Maria', setupCode: 'codigo-teste' });
    const { code } = (await a.post('/api/couple/invites')).json();
    const info = (await browser(ctx).get(`/api/invites/${code}`)).json();
    expect(info).toMatchObject({ valid: true, inviterName: 'Ana' });
    expect(JSON.stringify(info)).not.toMatch(/example\.com/);
  });

  it('convite é de uso único, expira e um novo cancela o anterior', async () => {
    const a = browser(ctx);
    await a.post('/api/auth/register', { ...PESSOA1, setupCode: 'codigo-teste' });
    const first = (await a.post('/api/couple/invites')).json().code;
    const second = (await a.post('/api/couple/invites')).json().code;
    expect((await browser(ctx).get(`/api/invites/${first}`)).json().valid).toBe(false);
    expect((await browser(ctx).get(`/api/invites/${second}`)).json().valid).toBe(true);
    await ctx.db.update(coupleInvites).set({ expiresAt: new Date(Date.now() - 1000) });
    expect((await browser(ctx).get(`/api/invites/${second}`)).json().valid).toBe(false);
  });

  it('casal completo não aceita terceira pessoa', async () => {
    const { a } = await createCouple(ctx);
    const r = await a.post('/api/couple/invites');
    expect(r.statusCode).toBe(409);
  });

  it('ninguém de fora vê a foto ou o histórico do casal', async () => {
    const { a, userA } = await createCouple(ctx);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    await a.put('/api/profile/avatar', { image: png.toString('base64') });
    const anon = browser(ctx);
    expect((await anon.get(`/api/users/${userA.id}/avatar`)).statusCode).toBe(401);
    expect((await anon.get('/api/activity')).statusCode).toBe(401);
  });

  it('registra no histórico quem entrou', async () => {
    const { a, userB } = await createCouple(ctx);
    const items = (await a.get('/api/activity')).json().items;
    expect(items.some((i: any) => i.action === 'couple.joined' && i.userId === userB.id)).toBe(true);
  });
});

describe('isolamento entre casais', () => {
  it('pessoa de outro casal não vê a foto', async () => {
    const { a, userA } = await createCouple(ctx);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    await a.put('/api/profile/avatar', { image: png.toString('base64') });
    // cria um terceiro usuário num casal separado direto no banco (simula conta demo)
    const { couples, users } = await import('../server/db/schema');
    const { hashPassword } = await import('../server/auth/password');
    const [c] = await ctx.db.insert(couples).values({ isDemo: true }).returning();
    await ctx.db.insert(users).values({
      email: 'demo@example.com',
      passwordHash: await hashPassword('senha-demo-123'),
      displayName: 'Demo',
      coupleId: c.id,
      isDemo: true,
    });
    const intruso = browser(ctx);
    await intruso.post('/api/auth/login', { email: 'demo@example.com', password: 'senha-demo-123' });
    expect((await intruso.get(`/api/users/${userA.id}/avatar`)).statusCode).toBe(404);
    expect((await intruso.get('/api/auth/me')).json().partner).toBeNull();
    const act = (await intruso.get('/api/activity')).json().items;
    expect(act).toHaveLength(0);
    void eq;
  });
});
