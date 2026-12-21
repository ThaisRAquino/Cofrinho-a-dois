import type { FastifyInstance } from 'fastify';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { chibiItems, choreDone, chores, coins, couples, eventDays, events, shoppingTrips, users } from '../db/schema';
import { requireUser } from '../auth/sessions';
import { AppError, badRequest, notFound } from '../errors';
import { ITEM, LOJINHA, LUGARES, PRESENTES } from '../lib/lojinha';
import { saldoMoedas } from '../lib/moedas';
import { spToday } from '../lib/time';
import { sniffImage } from './profile';

const MAX_PACOTE = 4 * 1024 * 1024;
const num = z.number().finite().min(-4000).max(4000);
const ponto = z.array(num).length(2);
const imagem = z
  .string()
  .max(3 * 1024 * 1024)
  .regex(/^[A-Za-z0-9+/]+=*$/)
  .refine((s) => sniffImage(Buffer.from(s.slice(0, 64), 'base64')) === 'image/webp');
const parte = z.object({ x: num, y: num, w: num, h: num, u: num, v: num, uw: num, uh: num });
const PARTES = ['hairBack', 'head', 'body', 'armUp', 'armDown', 'eyesClosed', 'eyesHappy', 'mouthOpen', 'mouthWorry'] as const;
/** Só entra o que o motor de animação conhece; qualquer outra coisa no arquivo é descartada. */
const pacote = z.object({
  format: z.literal('cofrinho-chibi'),
  v: z.literal(1),
  chars: z
    .array(
      z.object({
        rig: z.object({
          armS: ponto, upRot: ponto, shoulder: ponto, shoulderR: ponto, shoulderDown: ponto, neck: ponto, headTop: ponto, face: ponto,
          eyes: z.array(ponto).length(2), lens: num, eyeDist: num, tilt: num, chest: ponto, hip: ponto, feet: ponto, chin: ponto, mouth: ponto,
          brow: z.array(ponto).length(2), bbox: z.array(num).length(4), ref: z.array(z.number().min(0.01).max(1)).length(3),
          barra: z.array(num).length(4).optional(), punhoUp: z.array(num).length(5).optional(), punhoDown: z.array(num).length(5).optional(), emblema: z.array(num).length(4).optional(),
        }),
        parts: z.partialRecord(z.enum(PARTES), parte).refine((p) => p.head && p.body && p.armUp && p.armDown),
        size: ponto,
        atlas: imagem,
        mask: imagem,
      }),
    )
    .min(1)
    .max(2),
});

/** Impressão digital do arquivo oficial. Os desenhos em si nunca entram no repositório. */
export const OFICIAL = { sha256: 'd23daff4f1329102f7b76eae520e6894c880af6536185ffa484dc97cee0d9165' };

const mesDe = (d: string) => d.slice(0, 7);

/** Chibizinhos: desenho, roupinhas, moedinhas, lojinha e contagem do mês. */
export async function chibiRoutes(app: FastifyInstance) {
  const { db, storage, hub } = app.deps;
  const changed = (u: { id: string; coupleId: string }) => hub.publish(u.coupleId, { type: 'chibi.changed', by: u.id });

  /** Quantas coisas cada um fez em cada mês. O compromisso "só eu vejo" fica de fora, para não dar pista. */
  async function meses(coupleId: string) {
    const [t, c, k] = await Promise.all([
      db
        .select({ by: choreDone.doneBy, mes: sql<string>`left(${choreDone.date}, 7)`, n: sql<number>`count(*)::int` })
        .from(choreDone)
        .innerJoin(chores, eq(chores.id, choreDone.choreId))
        .where(eq(chores.coupleId, coupleId))
        .groupBy(choreDone.doneBy, sql`left(${choreDone.date}, 7)`),
      db
        .select({ by: eventDays.doneBy, mes: sql<string>`left(${eventDays.date}, 7)`, n: sql<number>`count(*)::int` })
        .from(eventDays)
        .innerJoin(events, eq(events.id, eventDays.eventId))
        .where(and(eq(events.coupleId, coupleId), eq(events.private, false), isNotNull(eventDays.doneBy)))
        .groupBy(eventDays.doneBy, sql`left(${eventDays.date}, 7)`),
      db
        .select({ by: shoppingTrips.closedBy, mes: sql<string>`left(${shoppingTrips.date}, 7)`, n: sql<number>`count(*)::int` })
        .from(shoppingTrips)
        .where(and(eq(shoppingTrips.coupleId, coupleId), isNull(shoppingTrips.eventId)))
        .groupBy(shoppingTrips.closedBy, sql`left(${shoppingTrips.date}, 7)`),
    ]);
    const m = new Map<string, Record<string, number>>();
    for (const r of [...t, ...c, ...k]) {
      if (!r.by) continue;
      const linha = m.get(r.mes) ?? {};
      linha[r.by] = (linha[r.by] ?? 0) + r.n;
      m.set(r.mes, linha);
    }
    return m;
  }

  app.get('/api/chibi', async (req) => {
    const user = requireUser(req);
    const [[casal], gente, meus, saldo, porMes] = await Promise.all([
      db.select().from(couples).where(eq(couples.id, user.coupleId)),
      db.select({ id: users.id, look: users.chibiLook }).from(users).where(eq(users.coupleId, user.coupleId)),
      db.select({ id: chibiItems.itemId }).from(chibiItems).where(eq(chibiItems.userId, user.id)),
      saldoMoedas(db, user.id),
      meses(user.coupleId),
    ]);
    const mes = mesDe(spToday());
    return {
      pacote: casal.chibiKey ? `/api/chibi/pacote?v=${encodeURIComponent(casal.chibiKey.split('/').pop()!)}` : null,
      primeiro: casal.chibiFirst,
      looks: Object.fromEntries(gente.map((g) => [g.id, g.look])),
      animar: user.chibiMotion,
      moedas: Math.max(0, saldo),
      meus: [...PRESENTES, ...meus.map((m) => m.id)],
      valores: { diaria: casal.coinDaily, semanal: casal.coinWeekly, compromisso: casal.coinEvent },
      loja: LOJINHA,
      mes: { mes, feitos: porMes.get(mes) ?? {} },
      historico: [...porMes].filter(([m]) => m < mes).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12).map(([m, feitos]) => ({ mes: m, feitos })),
    };
  });

  /** Os desenhos. Só o casal recebe; ficam guardados no aparelho até trocar. */
  app.get('/api/chibi/pacote', async (req, reply) => {
    const user = requireUser(req);
    const [casal] = await db.select({ key: couples.chibiKey }).from(couples).where(eq(couples.id, user.coupleId));
    const buf = casal?.key ? await storage.get(casal.key) : null;
    if (!buf) throw notFound('Sem chibizinhos ainda.');
    return reply.header('Cache-Control', 'private, max-age=31536000, immutable').type('application/json').send(buf);
  });

  app.put('/api/chibi/pacote', { bodyLimit: MAX_PACOTE + 1024 }, async (req) => {
    const user = requireUser(req);
    const p = pacote.safeParse((req.body as { pacote?: unknown } | null)?.pacote);
    if (!p.success) throw badRequest('Esse arquivo não é o dos chibizinhos. Escolha o arquivo chibizinhos.json.');
    const buf = Buffer.from(JSON.stringify(p.data));
    if (buf.length > MAX_PACOTE) throw new AppError(413, 'too_large', 'Esse arquivo ficou grande demais (máximo 4 MB).');
    const key = `chibis/${user.coupleId}/${randomUUID()}.json`;
    await storage.put(key, buf, 'application/json');
    const [antes] = await db.select({ key: couples.chibiKey, first: couples.chibiFirst }).from(couples).where(eq(couples.id, user.coupleId));
    await db.update(couples).set({ chibiKey: key, chibiFirst: antes?.first ?? user.id }).where(eq(couples.id, user.coupleId));
    if (antes?.key) await storage.delete(antes.key).catch(() => {});
    changed(user);
    return { ok: true };
  });

  /**
   * Entrega dos desenhos oficiais por quem publica o app, para ninguém precisar escolher arquivo.
   * Não pede login porque só aceita exatamente aquele arquivo, e só para casal que ainda não tem desenho.
   */
  app.post('/api/chibi/oficial', { bodyLimit: MAX_PACOTE + 1024, config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } }, async (req) => {
    const arquivo = (req.body as { arquivo?: unknown } | null)?.arquivo;
    if (typeof arquivo !== 'string' || createHash('sha256').update(arquivo).digest('hex') !== OFICIAL.sha256) throw notFound('Não encontrado.');
    const buf = Buffer.from(JSON.stringify(pacote.parse(JSON.parse(arquivo))));
    let feitos = 0;
    for (const c of await db.select({ id: couples.id }).from(couples).where(isNull(couples.chibiKey))) {
      // A primeira conta criada fica com o primeiro desenho; em Ajustes dá para inverter.
      const [dona] = await db.select({ id: users.id }).from(users).where(eq(users.coupleId, c.id)).orderBy(asc(users.createdAt)).limit(1);
      if (!dona) continue;
      const key = `chibis/${c.id}/${randomUUID()}.json`;
      await storage.put(key, buf, 'application/json');
      const [ok] = await db.update(couples).set({ chibiKey: key, chibiFirst: dona.id }).where(and(eq(couples.id, c.id), isNull(couples.chibiKey))).returning({ id: couples.id });
      if (!ok) await storage.delete(key).catch(() => {}); // alguém enviou pelo app no mesmo instante: vale o dele
      else {
        feitos++;
        changed({ id: dona.id, coupleId: c.id });
      }
    }
    return { ok: true, feitos };
  });

  /** Os dois desenhos vieram trocados: inverte quem é quem. */
  app.post('/api/chibi/trocar', async (req) => {
    const user = requireUser(req);
    const [outro] = await db.select({ id: users.id }).from(users).where(and(eq(users.coupleId, user.coupleId), sql`${users.id} <> ${user.id}`));
    if (!outro) throw badRequest('Dá para trocar quando os dois estiverem no Cofrinho.');
    const [c] = await db.select({ first: couples.chibiFirst }).from(couples).where(eq(couples.id, user.coupleId));
    await db.update(couples).set({ chibiFirst: c?.first === user.id ? outro.id : user.id }).where(eq(couples.id, user.coupleId));
    changed(user);
    return { ok: true };
  });

  /** Vestir: cada lugar recebe um item que já é da pessoa, ou fica vazio. */
  app.put('/api/chibi/look', async (req) => {
    const user = requireUser(req);
    const b = z.object({ look: z.partialRecord(z.enum(LUGARES), z.string().max(40)) }).parse(req.body);
    const ids = Object.values(b.look).filter((v): v is string => !!v && !PRESENTES.includes(v));
    for (const [lugar, id] of Object.entries(b.look)) if (id && ITEM.get(id)?.lugar !== lugar) throw badRequest('Esse item não vai nesse lugar.');
    if (ids.length) {
      const tem = await db.select({ id: chibiItems.itemId }).from(chibiItems).where(and(eq(chibiItems.userId, user.id), inArray(chibiItems.itemId, ids)));
      if (tem.length !== new Set(ids).size) throw badRequest('Esse item ainda está na lojinha.');
    }
    const look = Object.fromEntries(Object.entries(b.look).filter(([, v]) => v)) as Record<string, string>;
    await db.update(users).set({ chibiLook: look }).where(eq(users.id, user.id));
    changed(user);
    return { look };
  });

  app.post('/api/chibi/comprar', async (req) => {
    const user = requireUser(req);
    const { item: id } = z.object({ item: z.string().max(40) }).parse(req.body);
    const item = ITEM.get(id);
    if (!item || item.presente) throw notFound('Esse item não está à venda na lojinha.');
    const saldo = await db.transaction(async (tx) => {
      // Uma compra por vez para cada pessoa: dois toques juntos não gastam em dobro nem deixam o saldo negativo.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, user.id)).for('update');
      const [ja] = await tx.select().from(chibiItems).where(and(eq(chibiItems.userId, user.id), eq(chibiItems.itemId, id)));
      const tem = await saldoMoedas(tx, user.id);
      if (ja) return tem;
      if (tem < item.preco) throw badRequest(`Faltam ${item.preco - Math.max(0, tem)} moedinhas para esse item.`);
      await tx.insert(chibiItems).values({ userId: user.id, itemId: id, price: item.preco });
      await tx.insert(coins).values({ userId: user.id, amount: -item.preco, ref: `loja:${user.id}:${id}` });
      return tem - item.preco;
    });
    changed(user);
    return { ok: true, moedas: saldo };
  });

  app.put('/api/chibi/ajustes', async (req) => {
    const user = requireUser(req);
    const valor = z.number().int().min(0, 'De 0 a 100.').max(100, 'De 0 a 100.');
    const b = z.object({ animar: z.boolean().optional(), valores: z.object({ diaria: valor, semanal: valor, compromisso: valor }).optional() }).parse(req.body);
    if (b.animar !== undefined) await db.update(users).set({ chibiMotion: b.animar }).where(eq(users.id, user.id));
    if (b.valores) await db.update(couples).set({ coinDaily: b.valores.diaria, coinWeekly: b.valores.semanal, coinEvent: b.valores.compromisso }).where(eq(couples.id, user.coupleId));
    changed(user);
    return { ok: true };
  });
}
