import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setup, reset, createCouple, type Ctx } from './helpers';
import { sniffImage } from '../server/routes/profile';

let ctx: Ctx;
beforeAll(async () => (ctx = await setup()));
afterAll(async () => {
  await ctx.app.close();
  await ctx.client.end();
});
beforeEach(() => reset(ctx));

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('perfil', () => {
  it('muda nome e cor e avisa o outro celular em tempo real', async () => {
    const { a, userA } = await createCouple(ctx);
    const events: any[] = [];
    const orig = ctx.hub.publish.bind(ctx.hub);
    ctx.hub.publish = (c, e) => {
      events.push(e);
      orig(c, e);
    };
    const r = await a.patch('/api/profile', { displayName: 'Aninha', color: '#EC4899', version: userA.version });
    expect(r.statusCode).toBe(200);
    expect(r.json().user).toMatchObject({ displayName: 'Aninha', color: '#ec4899' });
    expect(events.at(-1)).toMatchObject({ type: 'profile.updated', data: { displayName: 'Aninha' } });
  });

  it('edição em dois aparelhos ao mesmo tempo: a segunda recebe aviso e o valor atual', async () => {
    const { a, userA } = await createCouple(ctx);
    await a.patch('/api/profile', { displayName: 'Primeiro', version: userA.version });
    const r = await a.patch('/api/profile', { displayName: 'Segundo', version: userA.version });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.details.current.displayName).toBe('Primeiro');
  });

  it('foto: aceita imagem, recusa arquivo que não é imagem e arquivo grande', async () => {
    const { a, b, userA } = await createCouple(ctx);
    const ok = await a.put('/api/profile/avatar', { image: `data:image/png;base64,${PNG}` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user.avatarUrl).toMatch(`/api/users/${userA.id}/avatar`);
    const foto = await b.get(`/api/users/${userA.id}/avatar`);
    expect(foto.statusCode).toBe(200);
    expect(foto.headers['content-type']).toBe('image/png');

    const txt = await a.put('/api/profile/avatar', { image: Buffer.from('não sou imagem').toString('base64') });
    expect(txt.statusCode).toBe(400);
    expect(txt.json().error.message).toMatch(/não parece uma foto/);

    const big = Buffer.alloc(2 * 1024 * 1024, 0);
    big[0] = 0xff;
    big[1] = 0xd8;
    big[2] = 0xff;
    const grande = await a.put('/api/profile/avatar', { image: big.toString('base64') });
    expect(grande.statusCode).toBe(413);
    expect(grande.json().error.message).toMatch(/grande demais/);
  });

  it('trocar a foto apaga a antiga do armazenamento', async () => {
    const { a, userA } = await createCouple(ctx);
    await a.put('/api/profile/avatar', { image: PNG });
    await a.put('/api/profile/avatar', { image: PNG });
    const files = await ctx.storage.list(`avatars/${userA.id}/`);
    expect(files).toHaveLength(1);
  });

  it('reconhece o tipo pela assinatura do arquivo', () => {
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImage(Buffer.from(PNG, 'base64'))).toBe('image/png');
    expect(sniffImage(Buffer.from('RIFF0000WEBPVP8 '))).toBe('image/webp');
    expect(sniffImage(Buffer.from('%PDF-1.4'))).toBeNull();
  });
});

describe('pedido repetido (idempotência)', () => {
  it('o mesmo pedido enviado duas vezes é executado uma vez só', async () => {
    const { a, userA } = await createCouple(ctx);
    const h = { 'idempotency-key': 'pedido-123' };
    const r1 = await a.patch('/api/profile', { displayName: 'Uma vez', version: userA.version }, h);
    const r2 = await a.patch('/api/profile', { displayName: 'Uma vez', version: userA.version }, h);
    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(r2.headers['idempotent-replay']).toBe('true');
    expect(r2.json()).toEqual(r1.json());
    const me = (await a.get('/api/auth/me')).json().user;
    expect(me.version).toBe(userA.version + 1);
  });
});
