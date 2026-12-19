import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, eq, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { attachments } from '../db/schema';
import type { Db } from '../db/client';
import { requireUser, type SessionUser } from '../auth/sessions';
import { badRequest, notFound } from '../errors';
import { logActivity } from '../lib/activity';
import { onlyFor, type Owned } from '../lib/items';

export const ATTACHMENT_MAX_BYTES = 6 * 1024 * 1024;

/** Tipo real do arquivo pelos primeiros bytes (não confia no nome nem no que o navegador diz). */
export function sniffFile(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf' | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.length > 5 && buf.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf';
  return null;
}

/** Cada tipo de anexo diz a quem pertence (para conferir quem pode ver). */
export type AttachmentOwnerResolver = (db: Db, user: SessionUser, refId: string) => Promise<Owned | null>;
const resolvers = new Map<string, AttachmentOwnerResolver>();
export function registerAttachmentKind(kind: string, resolve: AttachmentOwnerResolver) {
  resolvers.set(kind, resolve);
}

export async function attachmentRoutes(app: FastifyInstance) {
  const { db, storage, hub } = app.deps;

  async function owner(user: SessionUser, kind: string, refId: string) {
    const r = resolvers.get(kind);
    if (!r || !z.uuid().safeParse(refId).success) throw notFound('Item não encontrado.');
    const o = await r(db, user, refId);
    if (!o) throw notFound('Item não encontrado.');
    return o;
  }

  app.post('/api/attachments', { bodyLimit: 9 * 1024 * 1024 }, async (req, reply) => {
    const user = requireUser(req);
    const body = z
      .object({
        kind: z.string().max(20),
        refId: z.string().max(40),
        name: z.string().trim().max(120).optional(),
        dataBase64: z.string().min(10),
      })
      .parse(req.body);
    const item = await owner(user, body.kind, body.refId);
    const buf = Buffer.from(body.dataBase64.replace(/^data:[^,]+,/, ''), 'base64');
    if (buf.length > ATTACHMENT_MAX_BYTES) throw badRequest('Arquivo grande demais (máximo 6 MB).');
    const type = sniffFile(buf);
    if (!type) throw badRequest('Envie uma foto (JPG, PNG, WEBP) ou um PDF.');
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' }[type];
    const key = `anexos/${user.coupleId}/${body.kind}/${randomUUID()}.${ext}`;
    await storage.put(key, buf, type);
    const [a] = await db
      .insert(attachments)
      .values({ coupleId: user.coupleId, uploadedBy: user.id, kind: body.kind, refId: body.refId, storageKey: key, contentType: type, size: buf.length, name: body.name ?? null })
      .returning();
    await logActivity(db, user.coupleId, { userId: user.id, kind: 'user' }, 'attachment.added', body.kind, body.refId, { name: body.name }, onlyFor(item));
    hub.publish(user.coupleId, { type: `${body.kind === 'bill_month' ? 'bills' : body.kind + 's'}.changed`, by: user.id });
    return reply.code(201).send({ id: a.id, contentType: a.contentType, size: a.size });
  });

  async function load(user: SessionUser, id: string) {
    if (!z.uuid().safeParse(id).success) throw notFound('Arquivo não encontrado.');
    const [a] = await db
      .select()
      .from(attachments)
      .where(and(eq(attachments.id, id), eq(attachments.coupleId, user.coupleId), isNull(attachments.deletedAt)));
    if (!a) throw notFound('Arquivo não encontrado.');
    await owner(user, a.kind, a.refId); // confere se a pessoa pode ver o item do anexo
    return a;
  }

  /** Abre o arquivo por um link temporário (10 min). */
  app.get<{ Params: { id: string } }>('/api/attachments/:id/file', async (req, reply) => {
    const user = requireUser(req);
    const a = await load(user, req.params.id);
    reply.header('Cache-Control', 'private, max-age=300');
    const url = await storage.signedUrl(a.storageKey, 600);
    if (url) return reply.redirect(url, 302);
    const buf = await storage.get(a.storageKey);
    if (!buf) throw notFound('Arquivo não encontrado.');
    return reply.type(a.contentType).send(buf);
  });

  /** Tira o anexo da lista (o arquivo continua no backup). */
  app.delete<{ Params: { id: string } }>('/api/attachments/:id', async (req) => {
    const user = requireUser(req);
    const a = await load(user, req.params.id);
    await db.update(attachments).set({ deletedAt: new Date() }).where(eq(attachments.id, a.id));
    hub.publish(user.coupleId, { type: `${a.kind === 'bill_month' ? 'bills' : a.kind + 's'}.changed`, by: user.id });
    return { ok: true };
  });
}
