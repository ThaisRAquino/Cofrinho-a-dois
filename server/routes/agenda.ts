import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, between, eq, gte, inArray, isNull, lte, or } from 'drizzle-orm';
import type { Db } from '../db/client';
import { eventDays, events, shoppingItems, shoppingTrips, users } from '../db/schema';
import { requireUser, type SessionUser } from '../auth/sessions';
import { actorOf } from '../auth/apiKeys';
import { badRequest, conflict, forbidden, notFound } from '../errors';
import { patchOf } from '../lib/items';
import { comQuem, fieldError, normFor, quem, sameText } from '../lib/assistantInput';
import { logActivity } from '../lib/activity';
import { desfazerMoedas, ganharMoedas, moverMoedas, reagir } from '../lib/moedas';
import { DATE_RE, addDays, addMonths, dayDiff, dueDateIn, spToday } from '../lib/time';
import { peekMonths, statusOf, visibleBills } from './bills';
import { weekdayOf } from './chores';
import { chargesBetween, visibleSubscriptions } from './subscriptions';

export const CATEGORIAS_AGENDA = ['casa', 'compras', 'saude', 'pet', 'trabalho', 'lazer', 'financeiro', 'outro'] as const;

const date = z.string().refine((d) => DATE_RE.test(d) && addDays(d, 0) === d, 'Data inválida.');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora inválida.');
const texto = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Até ${max} letras.`)
    .nullable()
    .transform((s) => s || null)
    .default(null);

const base = z.object({
  title: z.string().trim().min(1, 'Escreva o compromisso.').max(80, 'Até 80 letras.'),
  date,
  startTime: time.nullable().default(null),
  endTime: time.nullable().default(null),
  forId: z.uuid().nullable().default(null),
  private: z.boolean().default(false),
  category: z.enum(CATEGORIAS_AGENDA).default('outro'),
  place: texto(80),
  notes: texto(300),
  repeat: z.enum(['nao', 'semana', 'mes', 'dias']).default('nao'),
  weekdays: z
    .array(z.number().int().min(0).max(6))
    .max(7)
    .transform((d) => [...new Set(d)].sort((a, b) => a - b))
    .default([]),
  until: date.nullable().default(null),
  remind: z.union([z.literal(15), z.literal(60), z.literal(1440)], { error: 'Lembrete: 15 minutos, 1 hora ou 1 dia antes.' }).nullable().default(60),
});

type Event = typeof events.$inferSelect;
type Rule = Pick<Event, 'date' | 'repeat' | 'weekdays' | 'until'>;

/** O compromisso cai neste dia, pela regra? (sem contar dias pulados) */
export function occursOn(e: Rule, d: string) {
  if (d < e.date || (e.until && d > e.until)) return false;
  if (e.repeat === 'nao') return d === e.date;
  if (e.repeat === 'semana') return weekdayOf(d) === weekdayOf(e.date);
  if (e.repeat === 'mes') return d === dueDateIn(d.slice(0, 7), Number(e.date.slice(8, 10))); // dia 31 cai no último dia
  return (e.weekdays ?? '').split(',').includes(String(weekdayOf(d)));
}

/** Compromissos que a pessoa pode ver, dia a dia, no período. */
export async function agendaBetween(db: Db, user: Pick<SessionUser, 'id' | 'coupleId'>, from: string, to: string) {
  const list = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.coupleId, user.coupleId),
        isNull(events.deletedAt),
        lte(events.date, to),
        or(and(eq(events.repeat, 'nao'), gte(events.date, from)), and(inArray(events.repeat, ['semana', 'mes', 'dias']), or(isNull(events.until), gte(events.until, from)))),
        or(eq(events.private, false), eq(events.ownerId, user.id)),
      ),
    );
  if (list.length === 0) return [];
  const marks = await db
    .select()
    .from(eventDays)
    .where(and(inArray(eventDays.eventId, list.map((e) => e.id)), between(eventDays.date, from, to)));
  const byKey = new Map(marks.map((m) => [`${m.eventId}|${m.date}`, m]));
  const out: ReturnType<typeof view>[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    for (const e of list) {
      const m = byKey.get(`${e.id}|${d}`);
      if (!occursOn(e, d) || m?.skipped) continue;
      out.push(view(e, d, m));
    }
  }
  // Por dia; dentro do dia, o que não tem hora vem primeiro.
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? '') || a.title.localeCompare(b.title));
}

function view(e: Event, d: string, m?: typeof eventDays.$inferSelect) {
  return {
    id: e.id,
    date: d,
    title: e.title,
    startTime: e.startTime,
    endTime: e.endTime,
    forId: e.forId,
    ownerId: e.ownerId,
    private: e.private,
    category: e.category,
    place: e.place,
    notes: e.notes,
    repeat: e.repeat,
    weekdays: e.weekdays ? e.weekdays.split(',').map(Number) : [],
    until: e.until,
    remind: e.remind,
    done: m?.doneBy && m.doneAt ? { by: m.doneBy, at: m.doneAt } : null,
    version: e.version,
  };
}

/** Confere as combinações e deixa a regra no formato do banco. */
function normalize(b: z.output<typeof base>, user: SessionUser) {
  if (b.endTime && !b.startTime) throw badRequest('Escolha a hora de início.');
  if (b.endTime && b.startTime && b.endTime <= b.startTime) throw badRequest('A hora do fim precisa ser depois do início.');
  if (b.private && b.forId !== user.id) throw badRequest('Só um compromisso seu pode ficar escondido.');
  let first = b.date;
  let weekdays: string | null = null;
  if (b.repeat === 'dias') {
    if (!b.weekdays.length) throw badRequest('Escolha pelo menos um dia da semana.');
    weekdays = b.weekdays.join(',');
    while (!b.weekdays.includes(weekdayOf(first))) first = addDays(first, 1); // começa no primeiro dia escolhido
  }
  const until = b.repeat === 'nao' ? null : b.until;
  if (until && until < first) throw badRequest('A repetição precisa terminar depois do começo.');
  return { ...b, date: first, weekdays, until };
}

const scope = z.enum(['dia', 'proximos']).default('proximos');

/** Compromisso que a pessoa pode ver (o que é "só eu vejo" não existe para o outro). */
export async function loadEvent(db: Db, user: SessionUser, id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound('Compromisso não encontrado.');
  const [e] = await db.select().from(events).where(and(eq(events.id, id), eq(events.coupleId, user.coupleId), isNull(events.deletedAt)));
  if (!e || (e.private && e.ownerId !== user.id)) throw notFound('Compromisso não encontrado.');
  return e;
}

/** O registro daquele dia, se houver; recusa um dia em que o compromisso não cai. */
export async function eventDay(db: Db, e: Event, d: string) {
  const [m] = await db.select().from(eventDays).where(and(eq(eventDays.eventId, e.id), eq(eventDays.date, d)));
  if (!occursOn(e, d) || m?.skipped) throw conflict('stale', 'Esse compromisso mudou de dia. Atualize a tela.');
  return m;
}

/** Marca como feito. Se já estava, devolve quem fez primeiro. */
export async function markDone(db: Db, user: SessionUser, e: Event, day: string) {
  const m = await eventDay(db, e, day);
  if (m?.doneBy) return { done: { by: m.doneBy, at: m.doneAt }, already: true };
  const [d] = await db.insert(eventDays).values({ eventId: e.id, date: day, doneBy: user.id, doneAt: new Date() }).onConflictDoNothing().returning();
  if (d) return { done: { by: d.doneBy, at: d.doneAt }, already: false, moedas: await ganharMoedas(db, user, 'coinEvent', `compromisso:${e.id}:${day}`) };
  const now = await eventDay(db, e, day);
  return { done: { by: now!.doneBy, at: now!.doneAt }, already: true };
}

/** Lista e compra concluída acompanham o dia quando o compromisso muda. */
async function moveShopping(tx: Pick<Db, 'update'>, from: { id: string; day: string; after?: boolean }, to: { id: string; day?: string }) {
  for (const t of [shoppingItems, shoppingTrips]) {
    await tx
      .update(t)
      .set({ eventId: to.id, ...(to.day && { eventDate: to.day }) })
      .where(and(eq(t.eventId, from.id), from.after ? gte(t.eventDate, from.day) : eq(t.eventDate, from.day)));
  }
}

/** Compromisso que se repete: o assistente precisa dizer qual dia e se muda só ele ou os próximos, nunca adivinhar. */
function askWhich(e: Event, body: unknown, changing: boolean) {
  if (e.repeat === 'nao') return;
  const b = (body ?? {}) as { day?: unknown; scope?: unknown };
  if (!b.day) throw fieldError('day', 'esse compromisso se repete. Diga o dia (AAAA-MM-DD).');
  if (changing && !b.scope) throw fieldError('scope', 'esse compromisso se repete. Pergunte se muda só esse dia ("dia") ou esse e os próximos ("proximos").');
}

export async function agendaRoutes(app: FastifyInstance) {
  const { db, hub } = app.deps;
  const changed = (u: SessionUser) => hub.publish(u.coupleId, { type: 'agenda.changed', by: u.id });
  const log = (req: Parameters<typeof actorOf>[0], u: SessionUser, action: string, e: Event) =>
    logActivity(db, u.coupleId, actorOf(req), action, 'event', e.id, { name: e.title }, e.private ? e.ownerId : null);

  /** Para o assistente, diz também de quem é e quem fez, sem nomes. */
  const out = (req: Parameters<typeof actorOf>[0], u: SessionUser, v: ReturnType<typeof view>) => (req.apiKeyId ? { ...v, owner: quem(u, v.forId), done: comQuem(u, v.done) } : v);

  const load = (user: SessionUser, id: string) => loadEvent(db, user, id);
  const dayOf = (e: Event, d: string) => eventDay(db, e, d);
  async function checkFor(user: SessionUser, id: string | null) {
    if (!id || id === user.id) return;
    const [p] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, id), eq(users.coupleId, user.coupleId)));
    if (!p) throw badRequest('Escolha de quem é o compromisso.');
  }

  const period = (query: unknown) => {
    const q = z.object({ from: date, to: date }).parse(query);
    const size = dayDiff(q.from, q.to);
    if (size < 0 || size > 61) throw badRequest('Período inválido (até 62 dias).');
    return q;
  };

  app.get('/api/agenda', async (req) => {
    const user = requireUser(req);
    const q = period(req.query);
    return { today: spToday(), items: (await agendaBetween(db, user, q.from, q.to)).map((v) => out(req, user, v)) };
  });

  /** Contas no dia do vencimento e assinaturas no dia da cobrança. São as mesmas de Finanças, só mostradas aqui. */
  app.get('/api/agenda/finance', async (req) => {
    const user = requireUser(req);
    const q = period(req.query);
    const today = spToday();
    const list = await visibleBills(db, user);
    const items = [];
    // Um vencimento mudado à mão pode cair no mês vizinho.
    for (let m = addMonths(q.from.slice(0, 7), -1); m <= addMonths(q.to.slice(0, 7), 1); m = addMonths(m, 1)) {
      for (const r of await peekMonths(db, list, m)) {
        if (r.dueDate < q.from || r.dueDate > q.to) continue;
        const b = list.find((x) => x.id === r.billId)!;
        items.push({ kind: 'conta' as const, id: b.id, month: m, date: r.dueDate, name: b.name, amountCents: r.paidAt ? (r.paidAmountCents ?? r.amountCents) : r.amountCents, status: statusOf(r, today), ownerId: b.ownerId, shared: b.shared });
      }
    }
    const { subs, overrides } = await visibleSubscriptions(db, user);
    for (const c of chargesBetween(subs, overrides, q.from, q.to)) {
      items.push({ kind: 'assinatura' as const, id: c.sub.id, month: c.month, date: c.date, name: c.sub.name, amountCents: c.amountCents, status: null, ownerId: c.sub.ownerId, shared: c.sub.shared });
    }
    return { items: items.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name)) };
  });

  app.post('/api/agenda', async (req, reply) => {
    const user = requireUser(req);
    // O assistente recebe erro em campo que não existe, em vez de criar um compromisso incompleto.
    const v = normalize(req.apiKeyId ? base.strict().parse(await normFor(db, user, req.body, 'forId', 'eu')) : base.parse(req.body), user);
    await checkFor(user, v.forId);
    if (req.apiKeyId) {
      const day = await db.select().from(events).where(and(eq(events.coupleId, user.coupleId), eq(events.date, v.date), isNull(events.deletedAt), or(eq(events.private, false), eq(events.ownerId, user.id))));
      const same = day.find((e) => sameText(e.title, v.title) && e.startTime === v.startTime && e.forId === v.forId && e.repeat === v.repeat && e.weekdays === v.weekdays);
      if (same) {
        const [d] = await agendaBetween(db, user, same.date, same.date).then((l) => l.filter((x) => x.id === same.id));
        return { ...out(req, user, d ?? view(same, same.date)), jaExistia: true };
      }
    }
    const [e] = await db.insert(events).values({ ...v, coupleId: user.coupleId, ownerId: user.id }).returning();
    await log(req, user, 'event.created', e);
    changed(user);
    return reply.code(201).send(req.apiKeyId ? { ...out(req, user, view(e, e.date)), jaExistia: false } : view(e, e.date));
  });

  /** "day" é o dia que a pessoa abriu. Em compromisso que se repete, "scope" diz se muda só ele ou os próximos também. */
  app.patch<{ Params: { id: string } }>('/api/agenda/:id', async (req) => {
    const user = requireUser(req);
    const e = await load(user, req.params.id);
    const form = patchOf(base).extend({ day: date.optional(), scope, version: z.number().int() });
    if (req.apiKeyId) askWhich(e, req.body, true);
    const b = req.apiKeyId ? form.strict().parse(await normFor(db, user, req.body, 'forId')) : form.parse(req.body);
    const { day = e.date, scope: sc, version, ...fields } = b;
    const mark = await dayOf(e, day);
    if (fields.private !== undefined && fields.private !== e.private && e.ownerId !== user.id) throw forbidden('Só quem criou pode mudar quem vê.');
    const given = Object.fromEntries(Object.entries(fields).filter(([, x]) => x !== undefined)) as Partial<z.output<typeof base>>;
    const before = { title: e.title, startTime: e.startTime, endTime: e.endTime, forId: e.forId, private: e.private, category: e.category as (typeof CATEGORIAS_AGENDA)[number], place: e.place, notes: e.notes, remind: e.remind as 15 | 60 | 1440 | null };
    const rule = { repeat: e.repeat as 'nao' | 'semana' | 'mes' | 'dias', weekdays: e.weekdays ? e.weekdays.split(',').map(Number) : [], until: e.until };
    const repeats = e.repeat !== 'nao';
    const only = repeats && sc === 'dia';
    const v = normalize({ ...before, date: day, ...rule, ...given, ...(only && { repeat: 'nao' as const, weekdays: [], until: null }) }, user);
    if (v.private && v.forId !== e.ownerId) throw badRequest('Para passar o compromisso, desligue "só eu vejo".');
    await checkFor(user, v.forId);

    const sameRule = v.date === day && v.repeat === e.repeat && v.weekdays === e.weekdays && v.until === e.until;
    const u = await db.transaction(async (tx) => {
      // Trava pela versão: dois celulares editando ao mesmo tempo, vale o primeiro.
      const bump = { version: version + 1, updatedAt: new Date() };
      const claim = async (set: Partial<typeof events.$inferInsert>) => {
        const [r] = await tx
          .update(events)
          .set({ ...set, ...bump })
          .where(and(eq(events.id, e.id), eq(events.version, version), isNull(events.deletedAt)))
          .returning();
        if (!r) throw conflict('stale', 'Esse compromisso foi alterado em outro aparelho. Abra de novo para ver como ficou.');
        return r;
      };
      const copy = async () => (await tx.insert(events).values({ ...v, coupleId: e.coupleId, ownerId: e.ownerId }).returning())[0];
      /** Mudou o dia: o "feito" vai junto. */
      const moveMark = async (id: string) => {
        if (v.date === day) return;
        await moveShopping(tx, { id, day }, { id, day: v.date });
        if (!mark) return;
        const [there] = await tx.select().from(eventDays).where(and(eq(eventDays.eventId, id), eq(eventDays.date, v.date)));
        if (there) return;
        await tx.update(eventDays).set({ date: v.date }).where(and(eq(eventDays.eventId, id), eq(eventDays.date, day)));
        await moverMoedas(tx, `compromisso:${id}:${day}`, `compromisso:${id}:${v.date}`);
      };
      if (only) {
        await claim({});
        await tx.insert(eventDays).values({ eventId: e.id, date: day, skipped: true }).onConflictDoUpdate({ target: [eventDays.eventId, eventDays.date], set: { skipped: true, doneBy: null, doneAt: null } });
        const n = await copy();
        await moveShopping(tx, { id: e.id, day }, { id: n.id, day: n.date });
        if (mark?.doneBy) {
          await tx.insert(eventDays).values({ eventId: n.id, date: n.date, doneBy: mark.doneBy, doneAt: mark.doneAt });
          await moverMoedas(tx, `compromisso:${e.id}:${day}`, `compromisso:${n.id}:${n.date}`);
        }
        return n;
      }
      // O que já passou fica como era: a série antiga termina na véspera e uma nova começa neste dia.
      // (No dia 31 que caiu no 28, separar perderia o "dia 31"; aí a mudança vale na própria série.)
      const clipped = sameRule && e.repeat === 'mes' && day.slice(8) !== e.date.slice(8);
      if (repeats && day !== e.date && !clipped) {
        await claim({ until: addDays(day, -1), ...(v.private && { private: true }) }); // esconder vale também para o que passou
        const n = await copy();
        // Dias já feitos ou mudados sozinhos continuam assim na série nova.
        const levados = await tx.update(eventDays).set({ eventId: n.id }).where(and(eq(eventDays.eventId, e.id), gte(eventDays.date, day))).returning();
        for (const l of levados) if (l.doneBy) await moverMoedas(tx, `compromisso:${e.id}:${l.date}`, `compromisso:${n.id}:${l.date}`);
        await moveShopping(tx, { id: e.id, day, after: true }, { id: n.id });
        await moveMark(n.id);
        return n;
      }
      // Regra igual: "date" continua sendo o primeiro dia da série.
      const r = await claim({ ...v, ...(sameRule && { date: e.date }) });
      await moveMark(r.id);
      return r;
    });
    await log(req, user, 'event.updated', u);
    changed(user);
    return out(req, user, view(u, sameRule ? day : u.date));
  });

  app.delete<{ Params: { id: string } }>('/api/agenda/:id', async (req) => {
    const user = requireUser(req);
    const e = await load(user, req.params.id);
    const q = z.object({ day: date.optional(), scope }).parse(req.query);
    const day = q.day ?? e.date;
    await dayOf(e, day);
    if (e.repeat !== 'nao' && q.scope === 'dia') {
      await db.insert(eventDays).values({ eventId: e.id, date: day, skipped: true }).onConflictDoUpdate({ target: [eventDays.eventId, eventDays.date], set: { skipped: true } });
    } else {
      await db
        .update(events)
        .set({ ...(day > e.date ? { until: addDays(day, -1) } : { deletedAt: new Date() }), version: e.version + 1, updatedAt: new Date() })
        .where(eq(events.id, e.id));
    }
    // O que faltava comprar volta para a lista da casa; se era "só eu vejo", some junto para não revelar.
    const onlyDay = e.repeat !== 'nao' && q.scope === 'dia';
    await db
      .update(shoppingItems)
      .set(e.private ? { deletedAt: new Date() } : { eventId: null, eventDate: null })
      .where(and(eq(shoppingItems.eventId, e.id), isNull(shoppingItems.tripId), onlyDay ? eq(shoppingItems.eventDate, day) : gte(shoppingItems.eventDate, day)));
    await log(req, user, 'event.deleted', e);
    changed(user);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/agenda/:id/done', async (req) => {
    const user = requireUser(req);
    const e = await load(user, req.params.id);
    if (req.apiKeyId) askWhich(e, req.body, false);
    const { day = e.date } = z.object({ day: date.optional() }).parse(req.body ?? {});
    const r = await markDone(db, user, e, day);
    if (!r.already) {
      await log(req, user, 'event.done', e);
      changed(user);
      if (!e.private) reagir(hub, user, 'compromisso');
    }
    return r;
  });

  app.delete<{ Params: { id: string } }>('/api/agenda/:id/done', async (req) => {
    const user = requireUser(req);
    const e = await load(user, req.params.id);
    const { day = e.date } = z.object({ day: date.optional() }).parse(req.query);
    const m = await dayOf(e, day);
    if (!m?.doneBy) return { ok: true };
    if (m.doneBy !== user.id) throw forbidden('Só quem marcou como feito pode desfazer.');
    await db.delete(eventDays).where(and(eq(eventDays.eventId, e.id), eq(eventDays.date, day)));
    await desfazerMoedas(db, `compromisso:${e.id}:${day}`);
    await log(req, user, 'event.undone', e);
    changed(user);
    return { ok: true };
  });
}
