import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { pushSubscriptions } from '../db/schema';
import { requireUser } from '../auth/sessions';
import { AppError } from '../errors';
import { pushToUser } from '../lib/push';

/** Notificações no celular: ligar, desligar e mandar um teste. */
export async function pushRoutes(app: FastifyInstance) {
  const { db, pusher } = app.deps;

  app.get('/api/push/status', async (req) => {
    const user = requireUser(req);
    const subs = await db.select({ endpoint: pushSubscriptions.endpoint }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, user.id));
    return { publicKey: app.deps.vapidPublicKey, devices: subs.length, endpoints: subs.map((s) => s.endpoint) };
  });

  const sub = z.object({
    endpoint: z.url().max(1000).refine((u) => u.startsWith('https://'), 'Endereço inválido.'),
    keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
  });

  app.post('/api/push/subscribe', async (req) => {
    const user = requireUser(req);
    const body = sub.parse(req.body);
    const ua = String(req.headers['user-agent'] ?? '').slice(0, 300);
    await db
      .insert(pushSubscriptions)
      .values({ userId: user.id, endpoint: body.endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth, userAgent: ua })
      .onConflictDoUpdate({
        target: pushSubscriptions.endpoint,
        set: { userId: user.id, p256dh: body.keys.p256dh, auth: body.keys.auth, userAgent: ua },
      });
    return { ok: true };
  });

  app.post('/api/push/unsubscribe', async (req) => {
    const user = requireUser(req);
    const body = z.object({ endpoint: z.string().max(1000) }).parse(req.body);
    await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, user.id), eq(pushSubscriptions.endpoint, body.endpoint)));
    return { ok: true };
  });

  app.post('/api/push/test', { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req) => {
    const user = requireUser(req);
    const n = await pushToUser(
      db,
      pusher,
      user.id,
      { title: 'Cofrinho a Dois 💜', body: 'Pronto! As notificações estão chegando neste aparelho.', url: '/perfil', tag: 'teste' },
      (e) => req.log.error(e, 'falha ao enviar notificação de teste'),
    );
    if (n === 0) throw new AppError(409, 'no_device', 'Não consegui entregar. Ative as notificações neste aparelho primeiro.');
    return { ok: true, devices: n };
  });
}
