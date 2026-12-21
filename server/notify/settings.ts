import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import type { Env } from '../env';
import { users } from '../db/schema';
import { requireUser } from '../auth/sessions';
import { badRequest } from '../errors';
import { spParts } from '../lib/time';
import { parseHours } from '../routes/chores';

type Quiet = { quietFrom: number; quietTo: number };

/** Está no horário de silêncio da pessoa? Início igual ao fim = sem silêncio. */
export function isQuiet(u: Quiet, hour = spParts().hour) {
  if (u.quietFrom === u.quietTo) return false;
  return u.quietFrom < u.quietTo ? hour >= u.quietFrom && hour < u.quietTo : hour >= u.quietFrom || hour < u.quietTo;
}

/** Sem a chave do Brevo em produção, o e-mail só aparece no log: não dá para oferecer. */
export const emailReady = (env: Env) => env.NODE_ENV !== 'production' || !!(env.BREVO_API_KEY && env.EMAIL_FROM);

const hour = z.number().int().min(0).max(23);
const input = z.object({
  choreHours: z
    .array(hour)
    .max(6, 'No máximo 6 avisos por dia.')
    .transform((h) => [...new Set(h)].sort((a, b) => a - b)),
  quietFrom: hour,
  quietTo: hour,
  morningHour: z.number().int().min(5, 'Entre 5h e 11h.').max(11, 'Entre 5h e 11h.').nullable(),
  morningBy: z.enum(['celular', 'email', 'ambos']),
});

/** Avisos: cada pessoa escolhe os seus. */
export async function notifySettingsRoutes(app: FastifyInstance) {
  const { db, env } = app.deps;
  const view = (u: Quiet & { choreNotifyHours: string; morningHour: number | null; morningBy: string }) => ({
    choreHours: parseHours(u.choreNotifyHours),
    quietFrom: u.quietFrom,
    quietTo: u.quietTo,
    morningHour: u.morningHour,
    morningBy: u.morningBy,
    emailReady: emailReady(env),
  });

  app.get('/api/notify/settings', async (req) => view(requireUser(req)));

  app.put('/api/notify/settings', async (req) => {
    const user = requireUser(req);
    const b = input.parse(req.body);
    if (b.choreHours.some((h) => isQuiet(b, h))) throw badRequest('Tem aviso de tarefa dentro do horário de silêncio.');
    if (b.morningHour !== null) {
      if (b.morningBy !== 'email' && isQuiet(b, b.morningHour)) throw badRequest('O resumo da manhã está dentro do horário de silêncio.');
      if (b.morningBy !== 'celular' && !emailReady(env)) throw badRequest('O envio de e-mail ainda não está ligado no sistema.');
    }
    const [u] = await db
      .update(users)
      .set({ choreNotifyHours: b.choreHours.join(','), quietFrom: b.quietFrom, quietTo: b.quietTo, morningHour: b.morningHour, morningBy: b.morningBy })
      .where(eq(users.id, user.id))
      .returning();
    return view(u);
  });
}
