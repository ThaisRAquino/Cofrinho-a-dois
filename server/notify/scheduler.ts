import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { bills, cards, purchases, reminders, users } from '../db/schema';
import { invoicesFor } from '../routes/cards';
import { isLinked } from '../lib/links';
import { pushOnce, type Pusher } from '../lib/push';
import { addMonths, dayDiff, lastDayOfMonth, spMonth, spParts, spToday } from '../lib/time';
import { brl } from '../lib/money';
import { ensureMonths } from '../routes/bills';

export const BILL_HOUR = 9; // avisos de vencimento a partir das 9h (São Paulo)

async function recipients(db: Db, coupleId: string, ownerId: string, shared: boolean) {
  if (!shared) return [ownerId];
  const rows = await db.select({ id: users.id }).from(users).where(eq(users.coupleId, coupleId));
  return rows.map((r) => r.id);
}

const fmtDia = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/**
 * Roda a cada poucos minutos. Cada aviso tem uma referência única (conta+mês+etapa, lembrete+dia),
 * então nunca chega duas vezes, mesmo se o servidor reiniciar ou rodar duas vezes.
 */
export async function runNotifications(db: Db, pusher: Pusher, now = new Date(), log?: (e: unknown) => void) {
  const p = spParts(now);
  const today = spToday(now);
  const sent: string[] = [];

  // 1) Lembretes programados
  const isLastDay = p.day === lastDayOfMonth(today.slice(0, 7));
  const rems = await db.select().from(reminders).where(eq(reminders.active, true));
  for (const r of rems) {
    const days = r.days.split(',').map(Number);
    const hit = days.includes(p.day) || (isLastDay && days.some((d) => d > p.day)); // dia 31 em mês de 30 dias → último dia
    if (!hit || p.hour < r.hour) continue;
    for (const uid of await recipients(db, r.coupleId, r.ownerId, r.shared)) {
      const res = await pushOnce(db, pusher, { userId: uid, kind: 'reminder', ref: `${r.id}:${today}`, msg: { title: r.title, body: r.message || 'Lembrete do Cofrinho a Dois.', url: '/lembretes', tag: `lembrete-${r.id}` } }, log);
      if (res === 'sent') sent.push(`reminder:${r.id}:${uid}`);
    }
  }

  // 2) Contas perto do vencimento, no dia e atrasadas
  if (p.hour >= BILL_HOUR) {
    const all = await db.select().from(bills).where(isNull(bills.archivedAt));
    for (const m of [spMonth(now), addMonths(spMonth(now), 1), addMonths(spMonth(now), -1)]) {
      const rows = await ensureMonths(db, all, m);
      for (const bm of rows) {
        if (bm.paidAt) continue;
        const b = all.find((x) => x.id === bm.billId)!;
        const left = dayDiff(today, bm.dueDate);
        let stage: string | null = null;
        let title = '';
        if (left > 0 && left <= b.remindDaysBefore) {
          stage = 'antes';
          title = left === 1 ? `${b.name} vence amanhã` : `${b.name} vence em ${left} dias`;
        } else if (left === 0) {
          stage = 'hoje';
          title = `${b.name} vence hoje`;
        } else if (left < 0 && left >= -3) {
          stage = 'atrasada';
          title = `${b.name} está atrasada`;
        }
        if (!stage) continue;
        const body = `${brl(bm.amountCents)} · vencimento ${fmtDia(bm.dueDate)}. Toque para ver e marcar como paga.`;
        for (const uid of await recipients(db, b.coupleId, b.ownerId, b.shared)) {
          const res = await pushOnce(
            db,
            pusher,
            { userId: uid, kind: 'bill.due', ref: `${bm.id}:${stage}`, msg: { title, body, url: `/contas?mes=${bm.month}&conta=${b.id}`, tag: `conta-${bm.id}` } },
            log,
          );
          if (res === 'sent') sent.push(`bill:${bm.id}:${stage}:${uid}`);
        }
      }
    }

    // 3) Faturas dos cartões (soma das parcelas do mês), mesmas etapas das contas
    const allCards = await db.select().from(cards).where(isNull(cards.archivedAt));
    const allPurchases = allCards.length ? await db.select().from(purchases).where(isNull(purchases.deletedAt)) : [];
    for (const m of [spMonth(now), addMonths(spMonth(now), 1), addMonths(spMonth(now), -1)]) {
      const invs = await invoicesFor(db, allCards, allPurchases, m);
      for (const inv of invs) {
        if (inv.paidAt || inv.totalCents <= 0) continue;
        const c = allCards.find((x) => x.id === inv.cardId)!;
        // Ligado a uma conta fixa: o aviso já vem pela conta (não avisa duas vezes).
        if (all.some((b) => isLinked(b, c))) continue;
        const left = dayDiff(today, inv.dueDate);
        const name = `Fatura ${c.name}`;
        let stage: string | null = null;
        let title = '';
        if (left > 0 && left <= c.remindDaysBefore) {
          stage = 'antes';
          title = left === 1 ? `${name} vence amanhã` : `${name} vence em ${left} dias`;
        } else if (left === 0) {
          stage = 'hoje';
          title = `${name} vence hoje`;
        } else if (left < 0 && left >= -3) {
          stage = 'atrasada';
          title = `${name} está atrasada`;
        }
        if (!stage) continue;
        const body = `${brl(inv.totalCents)} · vencimento ${fmtDia(inv.dueDate)}. Toque para ver a fatura.`;
        for (const uid of await recipients(db, c.coupleId, c.ownerId, c.shared)) {
          const res = await pushOnce(
            db,
            pusher,
            { userId: uid, kind: 'invoice.due', ref: `${c.id}:${m}:${stage}`, msg: { title, body, url: `/parcelas?mes=${m}&cartao=${c.id}`, tag: `fatura-${c.id}-${m}` } },
            log,
          );
          if (res === 'sent') sent.push(`invoice:${c.id}:${m}:${stage}:${uid}`);
        }
      }
    }
  }
  return sent;
}

export function startNotificationScheduler(o: { db: Db; pusher: Pusher; log: any }) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runNotifications(o.db, o.pusher, new Date(), (e) => o.log.error(e, 'falha ao enviar aviso'));
    } catch (e) {
      o.log.error(e, 'erro no agendador de avisos');
    } finally {
      running = false;
    }
  };
  const t = setInterval(tick, 5 * 60 * 1000);
  setTimeout(tick, 30 * 1000);
  return () => clearInterval(t);
}
