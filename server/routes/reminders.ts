import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, eq, or } from 'drizzle-orm';
import { reminders } from '../db/schema';
import { requireUser, type SessionUser } from '../auth/sessions';
import { conflict, notFound } from '../errors';
import { assertOwner, assertVisible, patchOf } from '../lib/items';

const input = z.object({
  title: z.string().trim().min(1, 'Escreva o lembrete.').max(80, 'Até 80 letras.'),
  message: z.string().trim().max(200).nullable().optional(),
  days: z
    .array(z.number().int().min(1).max(31))
    .min(1, 'Escolha pelo menos um dia.')
    .max(31)
    .transform((d) => [...new Set(d)].sort((a, b) => a - b)),
  hour: z.number().int().min(6, 'Entre 6h e 22h.').max(22, 'Entre 6h e 22h.').default(9),
  shared: z.boolean().default(false),
  active: z.boolean().default(true),
});

const view = (r: typeof reminders.$inferSelect) => ({
  id: r.id,
  title: r.title,
  message: r.message,
  days: r.days.split(',').map(Number),
  hour: r.hour,
  shared: r.shared,
  active: r.active,
  ownerId: r.ownerId,
  version: r.version,
});

/** Lembretes programados: todo mês, nos dias escolhidos, chega uma notificação no celular. */
export async function reminderRoutes(app: FastifyInstance) {
  const { db, hub } = app.deps;
  const changed = (u: SessionUser) => hub.publish(u.coupleId, { type: 'reminders.changed', by: u.id });

  async function load(user: SessionUser, id: string) {
    if (!z.uuid().safeParse(id).success) throw notFound('Lembrete não encontrado.');
    const [r] = await db.select().from(reminders).where(eq(reminders.id, id));
    return assertVisible(r, user, 'Lembrete') as typeof reminders.$inferSelect;
  }

  app.get('/api/reminders', async (req) => {
    const user = requireUser(req);
    const rows = await db
      .select()
      .from(reminders)
      .where(and(eq(reminders.coupleId, user.coupleId), or(eq(reminders.ownerId, user.id), eq(reminders.shared, true))))
      .orderBy(reminders.createdAt);
    return { items: rows.map(view) };
  });

  app.post('/api/reminders', async (req, reply) => {
    const user = requireUser(req);
    const b = input.parse(req.body);
    const [r] = await db
      .insert(reminders)
      .values({ coupleId: user.coupleId, ownerId: user.id, title: b.title, message: b.message ?? null, days: b.days.join(','), hour: b.hour, shared: b.shared, active: b.active })
      .returning();
    changed(user);
    return reply.code(201).send(view(r));
  });

  app.patch<{ Params: { id: string } }>('/api/reminders/:id', async (req) => {
    const user = requireUser(req);
    const r = await load(user, req.params.id);
    const b = patchOf(input).extend({ version: z.number().int() }).parse(req.body);
    if (b.shared !== undefined && b.shared !== r.shared) assertOwner(r, user);
    const [u] = await db
      .update(reminders)
      .set({
        ...(b.title !== undefined && { title: b.title }),
        ...(b.message !== undefined && { message: b.message }),
        ...(b.days !== undefined && { days: b.days.join(',') }),
        ...(b.hour !== undefined && { hour: b.hour }),
        ...(b.shared !== undefined && { shared: b.shared }),
        ...(b.active !== undefined && { active: b.active }),
        version: b.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(reminders.id, r.id), eq(reminders.version, b.version)))
      .returning();
    if (!u) throw conflict('stale', 'Esse lembrete foi alterado em outro aparelho.');
    changed(user);
    return view(u);
  });

  app.delete<{ Params: { id: string } }>('/api/reminders/:id', async (req) => {
    const user = requireUser(req);
    const r = await load(user, req.params.id);
    assertOwner(r, user);
    await db.delete(reminders).where(eq(reminders.id, r.id));
    changed(user);
    return { ok: true };
  });
}
