import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, between, desc, eq, isNull } from 'drizzle-orm';
import { choreDone, chores, users } from '../db/schema';
import { requireUser, type SessionUser } from '../auth/sessions';
import { actorOf } from '../auth/apiKeys';
import { badRequest, conflict, forbidden, notFound } from '../errors';
import { patchOf } from '../lib/items';
import { comQuem, normFor, quem, sameText } from '../lib/assistantInput';
import { logActivity } from '../lib/activity';
import { desfazerMoedas, ganharMoedas, reagir } from '../lib/moedas';
import { DATE_RE, addDays, dayDiff, spToday } from '../lib/time';

const TODOS_OS_DIAS = '0,1,2,3,4,5,6';
/** Dá para ticar com atraso (até um mês) ou adiantar uma tarefa da semana. */
const MAX_ATRASO = 31;
const MAX_ADIANTAR = 6;

const base = z.object({
  title: z.string().trim().min(1, 'Escreva a tarefa.').max(60, 'Até 60 letras.'),
  emoji: z.string().trim().min(1).max(16).default('🧹'),
  kind: z.enum(['diaria', 'semanal']),
  weekdays: z
    .array(z.number().int().min(0).max(6))
    .max(7)
    .transform((d) => [...new Set(d)].sort((a, b) => a - b))
    .default([]),
  assigneeId: z.uuid().nullable().default(null),
});

type Chore = typeof chores.$inferSelect;
type Done = typeof choreDone.$inferSelect;

export const weekdayOf = (date: string) => new Date(date + 'T00:00:00Z').getUTCDay();

function rule(kind: 'diaria' | 'semanal', weekdays: number[]) {
  if (kind === 'diaria') return TODOS_OS_DIAS;
  if (!weekdays.length) throw badRequest('Escolha pelo menos um dia da semana.');
  return weekdays.join(',');
}

/** A tarefa cai neste dia, pela regra atual? */
export function fallsOn(c: Pick<Chore, 'weekdays' | 'since' | 'pausedAt' | 'deletedAt'>, date: string) {
  return !c.deletedAt && !c.pausedAt && date >= c.since && c.weekdays.split(',').includes(String(weekdayOf(date)));
}

const view = (c: Chore) => ({
  id: c.id,
  title: c.title,
  emoji: c.emoji,
  kind: c.kind,
  weekdays: c.weekdays.split(',').map(Number),
  assigneeId: c.assigneeId,
  paused: !!c.pausedAt,
  version: c.version,
});

/** Avisos só de dia: das 22h às 7h ninguém é incomodado. */
const notifyInput = z.object({
  hours: z
    .array(z.number().int().min(7, 'Entre 7h e 21h.').max(21, 'Entre 7h e 21h.'))
    .max(6, 'No máximo 6 avisos por dia.')
    .transform((h) => [...new Set(h)].sort((a, b) => a - b)),
});
export const parseHours = (s: string) => (s ? s.split(',').map(Number) : []);

const doneView = (d: Done) => ({ by: d.doneBy, at: d.doneAt });

/** Afazeres da casa: tarefas de todo dia e da semana, com responsável e registro de quem fez. */
export async function choreRoutes(app: FastifyInstance) {
  const { db, hub } = app.deps;
  const changed = (u: SessionUser) => hub.publish(u.coupleId, { type: 'chores.changed', by: u.id });

  async function load(user: SessionUser, id: string) {
    if (!z.uuid().safeParse(id).success) throw notFound('Tarefa não encontrada.');
    const [c] = await db.select().from(chores).where(and(eq(chores.id, id), eq(chores.coupleId, user.coupleId), isNull(chores.deletedAt)));
    if (!c) throw notFound('Tarefa não encontrada.');
    return c;
  }

  async function checkAssignee(user: SessionUser, id: string | null | undefined) {
    if (!id || id === user.id) return;
    const [p] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, id), eq(users.coupleId, user.coupleId)));
    if (!p) throw badRequest('Escolha quem é o responsável.');
  }

  app.get('/api/chores', async (req) => {
    const user = requireUser(req);
    const rows = await db
      .select()
      .from(chores)
      .where(and(eq(chores.coupleId, user.coupleId), isNull(chores.deletedAt)))
      .orderBy(chores.createdAt);
    // Última vez de cada uma: ajuda a revezar.
    const last = await db
      .selectDistinctOn([choreDone.choreId])
      .from(choreDone)
      .innerJoin(chores, eq(chores.id, choreDone.choreId))
      .where(and(eq(chores.coupleId, user.coupleId), isNull(chores.deletedAt)))
      .orderBy(choreDone.choreId, desc(choreDone.date));
    const lastBy = new Map(last.map((r) => [r.chore_done.choreId, r.chore_done]));
    return {
      items: rows.map((c) => {
        const l = lastBy.get(c.id);
        const last = l ? { date: l.date, ...doneView(l) } : null;
        return req.apiKeyId ? { ...view(c), owner: quem(user, c.assigneeId), last: comQuem(user, last) } : { ...view(c), last };
      }),
    };
  });

  /** O que cai em cada dia do período: o que já foi feito (sempre) e o que falta (pela regra atual). */
  app.get('/api/chores/days', async (req) => {
    const user = requireUser(req);
    const day = z.string().regex(DATE_RE, 'Data inválida.');
    const q = z.object({ from: day, to: day }).parse(req.query);
    const size = dayDiff(q.from, q.to);
    if (!(size >= 0 && size <= 41)) throw badRequest('Período inválido.');
    const [all, done] = await Promise.all([
      db.select().from(chores).where(eq(chores.coupleId, user.coupleId)).orderBy(chores.createdAt),
      db
        .select({ d: choreDone })
        .from(choreDone)
        .innerJoin(chores, eq(chores.id, choreDone.choreId))
        .where(and(eq(chores.coupleId, user.coupleId), between(choreDone.date, q.from, q.to))),
    ]);
    const byKey = new Map(done.map(({ d }) => [`${d.choreId}|${d.date}`, d]));
    const days = Array.from({ length: size + 1 }, (_, i) => {
      const date = addDays(q.from, i);
      const items = all.flatMap((c) => {
        const d = byKey.get(`${c.id}|${date}`);
        if (!d && !fallsOn(c, date)) return [];
        return [
          {
            choreId: c.id,
            title: d?.title ?? c.title,
            emoji: d?.emoji ?? c.emoji,
            kind: c.kind,
            assigneeId: c.assigneeId,
            deleted: !!c.deletedAt,
            done: d ? (req.apiKeyId ? comQuem(user, doneView(d)) : doneView(d)) : null,
            ...(req.apiKeyId && { owner: quem(user, c.assigneeId) }),
          },
        ];
      });
      return { date, items };
    });
    return { today: spToday(), days };
  });

  /** Horários dos avisos das tarefas: cada pessoa escolhe os seus. */
  app.get('/api/chores/notify', async (req) => {
    const user = requireUser(req);
    return { hours: parseHours(user.choreNotifyHours) };
  });

  app.put('/api/chores/notify', async (req) => {
    const user = requireUser(req);
    const { hours } = notifyInput.parse(req.body);
    await db.update(users).set({ choreNotifyHours: hours.join(',') }).where(eq(users.id, user.id));
    return { hours };
  });

  app.get<{ Params: { id: string } }>('/api/chores/:id/history', async (req) => {
    const user = requireUser(req);
    const c = await load(user, req.params.id);
    const rows = await db.select().from(choreDone).where(eq(choreDone.choreId, c.id)).orderBy(desc(choreDone.date)).limit(30);
    return { items: rows.map((d) => ({ date: d.date, title: d.title, ...doneView(d) })) };
  });

  app.post('/api/chores', async (req, reply) => {
    const user = requireUser(req);
    const b = req.apiKeyId ? base.strict().parse(await normFor(db, user, req.body, 'assigneeId')) : base.parse(req.body);
    await checkAssignee(user, b.assigneeId);
    if (req.apiKeyId) {
      const all = await db.select().from(chores).where(and(eq(chores.coupleId, user.coupleId), isNull(chores.deletedAt)));
      const same = all.find((c) => sameText(c.title, b.title) && c.kind === b.kind);
      if (same) return { ...view(same), owner: quem(user, same.assigneeId), jaExistia: true };
    }
    const [c] = await db
      .insert(chores)
      .values({ coupleId: user.coupleId, createdBy: user.id, title: b.title, emoji: b.emoji, kind: b.kind, weekdays: rule(b.kind, b.weekdays), assigneeId: b.assigneeId, since: spToday() })
      .returning();
    await logActivity(db, user.coupleId, actorOf(req), 'chore.created', 'chore', c.id, { name: c.title });
    changed(user);
    return reply.code(201).send(req.apiKeyId ? { ...view(c), owner: quem(user, c.assigneeId), jaExistia: false } : view(c));
  });

  app.patch<{ Params: { id: string } }>('/api/chores/:id', async (req) => {
    const user = requireUser(req);
    const c = await load(user, req.params.id);
    const form = patchOf(base).extend({ paused: z.boolean().optional(), version: z.number().int() });
    const b = req.apiKeyId ? form.strict().parse(await normFor(db, user, req.body, 'assigneeId')) : form.parse(req.body);
    await checkAssignee(user, b.assigneeId);
    const kind = (b.kind ?? c.kind) as 'diaria' | 'semanal';
    // Virou semanal: precisa escolher os dias (senão herdaria "todos os dias" da diária).
    const days = b.weekdays ?? (kind === c.kind ? c.weekdays.split(',').map(Number) : []);
    const weekdays = rule(kind, days);
    const resumed = b.paused === false && !!c.pausedAt;
    const [u] = await db
      .update(chores)
      .set({
        ...(b.title !== undefined && { title: b.title }),
        ...(b.emoji !== undefined && { emoji: b.emoji }),
        ...(b.assigneeId !== undefined && { assigneeId: b.assigneeId }),
        ...(b.paused !== undefined && { pausedAt: b.paused ? (c.pausedAt ?? new Date()) : null }),
        ...((resumed || weekdays !== c.weekdays) && { since: spToday() }),
        kind,
        weekdays,
        version: b.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(chores.id, c.id), eq(chores.version, b.version), isNull(chores.deletedAt)))
      .returning();
    if (!u) throw conflict('stale', 'Essa tarefa foi alterada em outro aparelho. Abra de novo para ver como ficou.');
    const action = b.paused === undefined || b.paused === !!c.pausedAt ? 'chore.updated' : b.paused ? 'chore.paused' : 'chore.resumed';
    await logActivity(db, user.coupleId, actorOf(req), action, 'chore', c.id, { name: u.title });
    changed(user);
    return req.apiKeyId ? { ...view(u), owner: quem(user, u.assigneeId) } : view(u);
  });

  /** Apaga a tarefa das listas. O que já foi feito continua guardado. */
  app.delete<{ Params: { id: string } }>('/api/chores/:id', async (req) => {
    const user = requireUser(req);
    const c = await load(user, req.params.id);
    await db.update(chores).set({ deletedAt: new Date(), updatedAt: new Date() }).where(eq(chores.id, c.id));
    await logActivity(db, user.coupleId, actorOf(req), 'chore.deleted', 'chore', c.id, { name: c.title });
    changed(user);
    return { ok: true };
  });

  function parseDate(date: string) {
    if (!DATE_RE.test(date) || addDays(date, 0) !== date) throw badRequest('Data inválida.');
    return date;
  }

  /** "Eu fiz": registra quem fez e quando. Se os dois ticarem juntos, vale o primeiro. */
  app.post<{ Params: { id: string; date: string } }>('/api/chores/:id/done/:date', async (req) => {
    const user = requireUser(req);
    const date = parseDate(req.params.date);
    const c = await load(user, req.params.id);
    const [existing] = await db.select().from(choreDone).where(and(eq(choreDone.choreId, c.id), eq(choreDone.date, date)));
    if (existing) return { done: doneView(existing), already: true };
    const late = dayDiff(date, spToday());
    if (late > MAX_ATRASO) throw badRequest('Esse dia já passou faz tempo.');
    if (late < 0 && (c.kind === 'diaria' || -late > MAX_ADIANTAR)) throw badRequest('Esse dia ainda não chegou.');
    if (!fallsOn(c, date)) throw badRequest('Essa tarefa não cai nesse dia. Atualize a tela.');
    const [d] = await db.insert(choreDone).values({ choreId: c.id, date, title: c.title, emoji: c.emoji, doneBy: user.id }).onConflictDoNothing().returning();
    if (!d) {
      const [first] = await db.select().from(choreDone).where(and(eq(choreDone.choreId, c.id), eq(choreDone.date, date)));
      if (!first) throw conflict('stale', 'Essa tarefa mudou agora há pouco. Tente de novo.');
      return { done: doneView(first), already: true };
    }
    await logActivity(db, user.coupleId, actorOf(req), 'chore.done', 'chore', c.id, { name: c.title, date });
    const moedas = await ganharMoedas(db, user, c.kind === 'diaria' ? 'coinDaily' : 'coinWeekly', `tarefa:${c.id}:${date}`);
    changed(user);
    reagir(hub, user, 'tarefa');
    return { done: doneView(d), already: false, moedas };
  });

  /** Ticou sem querer: só quem ticou desfaz. */
  app.delete<{ Params: { id: string; date: string } }>('/api/chores/:id/done/:date', async (req) => {
    const user = requireUser(req);
    const date = parseDate(req.params.date);
    const c = await load(user, req.params.id);
    const [d] = await db.select().from(choreDone).where(and(eq(choreDone.choreId, c.id), eq(choreDone.date, date)));
    if (!d) return { ok: true };
    if (d.doneBy !== user.id) throw forbidden('Só quem marcou como feito pode desfazer.');
    await db.delete(choreDone).where(eq(choreDone.id, d.id));
    await desfazerMoedas(db, `tarefa:${c.id}:${date}`);
    await logActivity(db, user.coupleId, actorOf(req), 'chore.undone', 'chore', c.id, { name: d.title, date });
    changed(user);
    return { ok: true };
  });
}
