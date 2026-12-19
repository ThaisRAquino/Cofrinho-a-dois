import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { users } from '../db/schema';
import { requireUser } from '../auth/sessions';
import { AppError, badRequest, conflict, notFound } from '../errors';
import { logActivity } from '../lib/activity';
import { publicUser, selfUser } from '../lib/view';
import { TERMS_VERSION } from '../lib/terms';

export const AVATAR_MAX_BYTES = 1.5 * 1024 * 1024;

/** Descobre o tipo da imagem pelos primeiros bytes (não confia na extensão). */
export function sniffImage(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

const COLOR = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida.');

export async function profileRoutes(app: FastifyInstance) {
  const { db, storage, hub } = app.deps;

  /** Aceite dos Termos de uso e da Política de privacidade (registrado com data). */
  app.post('/api/profile/accept-terms', async (req) => {
    const user = requireUser(req);
    const body = z.object({ version: z.literal(TERMS_VERSION, { error: 'Versão dos termos desatualizada. Recarregue a página.' }) }).parse(req.body);
    const [updated] = await db
      .update(users)
      .set({ termsVersion: body.version, termsAcceptedAt: new Date() })
      .where(eq(users.id, user.id))
      .returning();
    await logActivity(db, user.coupleId, { userId: user.id, kind: 'user' }, 'terms.accepted', 'user', user.id, { version: body.version });
    return { user: selfUser(updated) };
  });

  app.patch('/api/profile', async (req) => {
    const user = requireUser(req);
    const body = z
      .object({
        displayName: z.string().trim().min(1, 'Informe seu nome.').max(40, 'Nome com até 40 letras.').optional(),
        color: COLOR.optional(),
        theme: z.enum(['claro', 'escuro', 'sistema']).optional(),
        version: z.number().int(),
      })
      .parse(req.body);
    const [updated] = await db
      .update(users)
      .set({
        ...(body.displayName !== undefined && { displayName: body.displayName }),
        ...(body.color !== undefined && { color: body.color.toLowerCase() }),
        ...(body.theme !== undefined && { theme: body.theme }),
        version: body.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(users.id, user.id), eq(users.version, body.version)))
      .returning();
    if (!updated) {
      const [current] = await db.select().from(users).where(eq(users.id, user.id));
      throw conflict('stale', 'Seu perfil foi alterado em outro aparelho. Atualizamos a tela com o mais recente.', {
        current: selfUser(current),
      });
    }
    const onlyTheme = body.displayName === undefined && body.color === undefined;
    if (onlyTheme) return { user: selfUser(updated) }; // tema é preferência pessoal: não vai para o histórico do casal
    await logActivity(db, user.coupleId, { userId: user.id, kind: 'user' }, 'profile.updated', 'user', user.id, {
      displayName: body.displayName,
      color: body.color,
    });
    hub.publish(user.coupleId, { type: 'profile.updated', by: user.id, data: publicUser(updated) });
    return { user: selfUser(updated) };
  });

  // Foto já recortada no celular (quadrada, ~512px). Vai em base64 para simplificar.
  app.put('/api/profile/avatar', { bodyLimit: 3 * 1024 * 1024 }, async (req) => {
    const user = requireUser(req);
    const body = z.object({ image: z.string().min(10) }).parse(req.body);
    const b64 = body.image.replace(/^data:[^;]+;base64,/, '');
    const buf = Buffer.from(b64, 'base64');
    if (buf.length > AVATAR_MAX_BYTES) {
      throw new AppError(413, 'too_large', 'Essa foto ficou grande demais (máximo 1,5 MB depois do recorte).');
    }
    const type = sniffImage(buf);
    if (!type) throw badRequest('Esse arquivo não parece uma foto. Use JPG, PNG ou WEBP.');
    const ext = type.split('/')[1];
    const key = `avatars/${user.id}/${randomUUID()}.${ext}`;
    await storage.put(key, buf, type);
    const old = user.avatarKey;
    const [updated] = await db
      .update(users)
      .set({ avatarKey: key, version: user.version + 1, updatedAt: new Date() })
      .where(eq(users.id, user.id))
      .returning();
    // A foto antiga só é apagada depois que a nova foi salva (o backup guarda a cópia).
    if (old) await storage.delete(old).catch(() => {});
    await logActivity(db, user.coupleId, { userId: user.id, kind: 'user' }, 'profile.avatar', 'user', user.id);
    hub.publish(user.coupleId, { type: 'profile.updated', by: user.id, data: publicUser(updated) });
    return { user: selfUser(updated) };
  });

  app.delete('/api/profile/avatar', async (req) => {
    const user = requireUser(req);
    if (!user.avatarKey) return { user: selfUser(user) };
    const [updated] = await db
      .update(users)
      .set({ avatarKey: null, version: user.version + 1, updatedAt: new Date() })
      .where(eq(users.id, user.id))
      .returning();
    await storage.delete(user.avatarKey).catch(() => {});
    hub.publish(user.coupleId, { type: 'profile.updated', by: user.id, data: publicUser(updated) });
    return { user: selfUser(updated) };
  });

  // Só quem é do mesmo casal vê a foto.
  app.get<{ Params: { id: string } }>('/api/users/:id/avatar', async (req, reply) => {
    const me = requireUser(req);
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) throw notFound();
    const [u] = await db.select().from(users).where(and(eq(users.id, id.data), eq(users.coupleId, me.coupleId)));
    if (!u?.avatarKey) throw notFound('Sem foto.');
    const url = await storage.signedUrl(u.avatarKey, 600);
    reply.header('Cache-Control', 'private, max-age=600');
    if (url) return reply.redirect(url, 302);
    const buf = await storage.get(u.avatarKey);
    if (!buf) throw notFound('Sem foto.');
    return reply.type(sniffImage(buf) ?? 'application/octet-stream').send(buf);
  });
}
