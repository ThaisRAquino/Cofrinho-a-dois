import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { bills, cards, choreDone, chores, purchases, reminders, subscriptionMonths, subscriptions, users } from '../db/schema';
import { chargesBetween } from '../routes/subscriptions';
import { invoicesFor } from '../routes/cards';
import { isLinked } from '../lib/links';
import { pushOnce as pushNow, type Pusher } from '../lib/push';
import { addDays, addMonths, dayDiff, lastDayOfMonth, spMonth, spParts, spToday } from '../lib/time';
import { brl } from '../lib/money';
import { parcelIn } from '../lib/finance';
import { fallsOn, parseHours } from '../routes/chores';
import { ensureMonths } from '../routes/bills';
import { eventNotifications, morningNotifications, type MailDeps } from './agenda';
import { isQuiet } from './settings';

export const BILL_HOUR = 9; // avisos de vencimento a partir das 9h (São Paulo)

async function recipients(db: Db, coupleId: string, ownerId: string, shared: boolean) {
  if (!shared) return [ownerId];
  const rows = await db.select({ id: users.id }).from(users).where(eq(users.coupleId, coupleId));
  return rows.map((r) => r.id);
}

const fmtDia = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** "Lavar a louça, Tirar o lixo e mais 2" */
function listar(items: { emoji: string; title: string }[]) {
  const nomes = items.map((c) => `${c.emoji} ${c.title}`);
  if (nomes.length > 4) return `${nomes.slice(0, 3).join(', ')} e mais ${nomes.length - 3}`;
  return nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}` : nomes[0];
}

/**
 * Tarefas de hoje: nos horários que cada pessoa escolheu, um aviso só com o que ainda falta para ela
 * (as dela e as dos dois). Tarefa feita sai do próximo aviso; tudo feito, não avisa mais.
 */
async function choreNotifications(db: Db, pusher: Pusher, now: Date, log?: (e: unknown) => void) {
  const { hour } = spParts(now);
  const today = spToday(now);
  const people = (await db.select().from(users)).filter((u) => parseHours(u.choreNotifyHours).includes(hour) && !isQuiet(u, hour));
  if (people.length === 0) return [];
  const due = (await db.select().from(chores).where(and(isNull(chores.deletedAt), isNull(chores.pausedAt)))).filter((c) => fallsOn(c, today));
  if (due.length === 0) return [];
  const done = new Set((await db.select({ id: choreDone.choreId }).from(choreDone).where(eq(choreDone.date, today))).map((d) => d.id));
  const sent: string[] = [];
  for (const u of people) {
    const left = due
      .filter((c) => c.coupleId === u.coupleId && !done.has(c.id) && (!c.assigneeId || c.assigneeId === u.id))
      .sort((a, b) => Number(a.kind === 'diaria') - Number(b.kind === 'diaria')); // a tarefa do dia vem primeiro
    if (left.length === 0) continue;
    const n = left.length === 1 ? '1 tarefa' : `${left.length} tarefas`;
    const title = hour < 12 ? `Hoje tem ${n} para você 💜` : `Ainda ${left.length === 1 ? 'falta' : 'faltam'} ${n} hoje`;
    const res = await pushNow(
      db,
      pusher,
      { userId: u.id, kind: 'chores.today', ref: `${today}:${hour}`, msg: { title, body: `${listar(left)}. Toque para marcar como feita.`, url: '/agenda', tag: 'tarefas-hoje', ttlHours: 3 } },
      log,
    );
    if (res === 'sent') sent.push(`chores:${today}:${hour}:${u.id}`);
  }
  return sent;
}

/**
 * Roda a cada poucos minutos. Cada aviso tem uma referência única (conta+mês+etapa, lembrete+dia),
 * então nunca chega duas vezes, mesmo se o servidor reiniciar ou rodar duas vezes.
 */
export async function runNotifications(db: Db, pusher: Pusher, now = new Date(), log?: (e: unknown) => void, mail: MailDeps | null = null) {
  const p = spParts(now);
  const today = spToday(now);
  const sent: string[] = [];
  // No silêncio da pessoa o aviso não sai nem fica marcado: vai na primeira hora livre do dia.
  const quiet = new Set((await db.select().from(users)).filter((u) => isQuiet(u, p.hour)).map((u) => u.id));
  const pushOnce: typeof pushNow = async (d, ps, o, l) => (quiet.has(o.userId) ? 'duplicate' : pushNow(d, ps, o, l));

  // 1) Lembretes programados
  const isLastDay = p.day === lastDayOfMonth(today.slice(0, 7));
  const rems = await db.select().from(reminders).where(eq(reminders.active, true));
  for (const r of rems) {
    const days = r.days.split(',').map(Number);
    const hit = days.includes(p.day) || (isLastDay && days.some((d) => d > p.day)); // dia 31 em mês de 30 dias → último dia
    if (!hit || p.hour < r.hour) continue;
    for (const uid of await recipients(db, r.coupleId, r.ownerId, r.shared)) {
      // Hora marcada pela própria pessoa: sai na hora, mesmo no silêncio.
      const res = await pushNow(
        db,
        pusher,
        { userId: uid, kind: 'reminder', ref: `${r.id}:${today}`, msg: { title: r.title, body: r.message || 'Lembrete do Cofrinho a Dois.', url: '/lembretes', tag: `lembrete-${r.id}` } },
        log,
      );
      if (res === 'sent') sent.push(`reminder:${r.id}:${uid}`);
    }
  }

  // Tarefas da casa que faltam hoje
  sent.push(...(await choreNotifications(db, pusher, now, log)));
  sent.push(...(await morningNotifications(db, pusher, now, mail, log)));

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
          const res = await pushOnce(db, pusher, { userId: uid, kind: 'bill.due', ref: `${bm.id}:${stage}`, msg: { title, body, url: `/contas?mes=${bm.month}&conta=${b.id}`, tag: `conta-${bm.id}` } }, log);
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
        // Cartão: o vencimento vem pela conta da fatura em Contas. Carnê/boleto ligado também (não avisa duas vezes).
        if (c.kind === 'cartao' || c.kind === 'terceiro') continue;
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
          const res = await pushOnce(db, pusher, { userId: uid, kind: 'invoice.due', ref: `${c.id}:${m}:${stage}`, msg: { title, body, url: `/parcelas?mes=${m}&cartao=${c.id}`, tag: `fatura-${c.id}-${m}` } }, log);
          if (res === 'sent') sent.push(`invoice:${c.id}:${m}:${stage}:${uid}`);
        }
      }
    }

    // 5) Assinaturas: aviso gentil antes da cobrança
    const allSubs = await db.select().from(subscriptions).where(eq(subscriptions.status, 'ativa'));
    const subOv = allSubs.length ? await db.select().from(subscriptionMonths).where(inArray(subscriptionMonths.subscriptionId, allSubs.map((x) => x.id))) : [];
    for (const sc of chargesBetween(allSubs, subOv, today, addDays(today, 15))) {
      const left = dayDiff(today, sc.date);
      if (left <= 0 || left > sc.sub.remindDaysBefore) continue;
      const cardName = sc.sub.cardId ? allCards.find((c) => c.id === sc.sub.cardId)?.name : null;
      const title = left === 1 ? `${sc.sub.name} cobra amanhã` : `${sc.sub.name} cobra em ${left} dias`;
      const body = `${brl(sc.amountCents)}${cardName ? ` no cartão ${cardName}` : ''}. Se vier diferente, ajuste o valor deste mês em Gastos > Assinaturas.`;
      for (const uid of await recipients(db, sc.sub.coupleId, sc.sub.ownerId, sc.sub.shared)) {
        const res = await pushOnce(db, pusher, { userId: uid, kind: 'subscription.charge', ref: `${sc.sub.id}:${sc.month}`, msg: { title, body, url: '/assinaturas', tag: `assinatura-${sc.sub.id}` } }, log);
        if (res === 'sent') sent.push(`subscription:${sc.sub.id}:${sc.month}:${uid}`);
      }
    }

    // 4) Fechamento do cartão: avisa antes de fechar para atualizar o valor da conta do cartão em Contas.
    for (const c of allCards) {
      if (!c.notifyClosing || (c.kind !== 'cartao' && c.kind !== 'terceiro')) continue;
      // Próximo fechamento: este mês ou, se já passou, o do mês que vem.
      let m = spMonth(now);
      let closing = `${m}-${String(Math.min(c.closingDay, lastDayOfMonth(m))).padStart(2, '0')}`;
      if (dayDiff(today, closing) < 0) {
        m = addMonths(m, 1);
        closing = `${m}-${String(Math.min(c.closingDay, lastDayOfMonth(m))).padStart(2, '0')}`;
      }
      const left = dayDiff(today, closing);
      let stage: string | null = null;
      let title = '';
      if (left > 0 && left <= c.remindDaysBefore) {
        stage = 'antes';
        title = left === 1 ? `${c.name} fecha amanhã` : `${c.name} fecha em ${left} dias`;
      } else if (left === 0) {
        stage = 'hoje';
        title = `${c.name} fecha hoje`;
      }
      if (!stage) continue;
      const parcelas = allPurchases
        .filter((x) => x.cardId === c.id)
        .map((x) => parcelIn(x, m))
        .reduce((s, x) => s + (x?.amountCents ?? 0), 0);
      const linked = all.find((b) => !b.archivedAt && isLinked(b, c));
      const body = `Confira o valor da fatura no app do banco e atualize ${linked ? `a conta "${linked.name}"` : 'a conta do cartão'} em Contas.${parcelas ? ` Parcelas lançadas aqui: ${brl(parcelas)}.` : ''}`;
      const url = linked ? `/contas?conta=${linked.id}` : '/contas';
      for (const uid of await recipients(db, c.coupleId, c.ownerId, c.shared)) {
        const res = await pushOnce(db, pusher, { userId: uid, kind: 'card.closing', ref: `${c.id}:${closing}:${stage}`, msg: { title, body, url, tag: `fechamento-${c.id}` } }, log);
        if (res === 'sent') sent.push(`closing:${c.id}:${closing}:${stage}:${uid}`);
      }
    }
  }
  return sent;
}

export function startNotificationScheduler(o: { db: Db; pusher: Pusher; mail: MailDeps | null; log: any }) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runNotifications(o.db, o.pusher, new Date(), (e) => o.log.error(e, 'falha ao enviar aviso'), o.mail);
    } catch (e) {
      o.log.error(e, 'erro no agendador de avisos');
    } finally {
      running = false;
    }
  };
  const t = setInterval(tick, 5 * 60 * 1000);
  setTimeout(tick, 30 * 1000);
  // Lembrete de compromisso é na hora certa: confere a cada minuto.
  let busy = false;
  const soon = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await eventNotifications(o.db, o.pusher, new Date(), (e) => o.log.error(e, 'falha ao enviar lembrete'));
    } catch (e) {
      o.log.error(e, 'erro nos lembretes da agenda');
    } finally {
      busy = false;
    }
  }, 60 * 1000);
  return () => {
    clearInterval(t);
    clearInterval(soon);
  };
}
