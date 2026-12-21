import type { Db } from '../db/client';
import { users } from '../db/schema';
import { escapeHtml, layout, sendOnce, type Mailer } from '../lib/email';
import { brl } from '../lib/money';
import { pushOnce, type Pusher } from '../lib/push';
import { addDays, spParts, spToday } from '../lib/time';
import { agendaBetween } from '../routes/agenda';
import { peekMonths, visibleBills } from '../routes/bills';
import { isQuiet } from './settings';

type User = typeof users.$inferSelect;
type Item = Awaited<ReturnType<typeof agendaBetween>>[number];
export interface MailDeps {
  mailer: Mailer;
  appUrl: string;
}

const ALL_DAY_HOUR = '09:00'; // compromisso sem hora: o lembrete chega às 9h
const EMOJI: Record<string, string> = { casa: '🏠', compras: '🛒', saude: '🩺', pet: '🐶', trabalho: '💼', lazer: '🎬', financeiro: '💰', outro: '📌' };

/** "14:00" vira "14h", "14:30" vira "14h30". */
const curta = (t: string) => `${Number(t.slice(0, 2))}h${t.slice(3) === '00' ? '' : t.slice(3)}`;
/** Minutos corridos no relógio de São Paulo; só serve para comparar dois horários de lá. */
const minutes = (day: string, time: string) => Date.parse(`${day}T${time}:00Z`) / 60000;

/**
 * Momento do lembrete. Se cair no silêncio da pessoa, adianta para uma hora antes de o silêncio começar:
 * melhor saber na véspera do que perder o compromisso.
 */
export function remindAt(i: Pick<Item, 'date' | 'startTime' | 'remind'>, u: Pick<User, 'quietFrom' | 'quietTo'>) {
  if (i.remind === null) return null;
  const at = i.startTime ? minutes(i.date, i.startTime) - i.remind : minutes(i.remind >= 1440 ? addDays(i.date, -1) : i.date, ALL_DAY_HOUR);
  const hour = Math.floor((((at % 1440) + 1440) % 1440) / 60);
  if (!isQuiet(u, hour)) return at;
  const midnight = at - (((at % 1440) + 1440) % 1440);
  const start = midnight + u.quietFrom * 60 - (hour < u.quietFrom ? 1440 : 0);
  return start - 60;
}

function when(i: Item, today: string, nowMin: number) {
  const day = i.date === today ? 'Hoje' : i.date === addDays(today, 1) ? 'Amanhã' : `Dia ${i.date.slice(8, 10)}/${i.date.slice(5, 7)}`;
  if (!i.startTime) return day;
  const left = minutes(i.date, i.startTime) - nowMin;
  if (left <= 90) return left >= 50 ? 'Daqui a 1 hora' : `Daqui a ${Math.max(1, Math.round(left))} min`;
  return `${day} às ${curta(i.startTime)}`;
}

/** Lembrete antes do compromisso, para quem é dele ("nós" avisa os dois). Concluído não avisa. */
export async function eventNotifications(db: Db, pusher: Pusher, now = new Date(), log?: (e: unknown) => void) {
  const p = spParts(now);
  const today = spToday(now);
  const nowMin = minutes(today, `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`);
  const sent: string[] = [];
  for (const u of await db.select().from(users)) {
    if (isQuiet(u, p.hour)) continue;
    for (const i of await agendaBetween(db, u, today, addDays(today, 2))) {
      if (i.done || (i.forId && i.forId !== u.id)) continue;
      const at = remindAt(i, u);
      const end = i.startTime ? minutes(i.date, i.startTime) : minutes(i.date, '23:59');
      if (at === null || nowMin < at || nowMin >= end) continue;
      const title = `${EMOJI[i.category] ?? '📌'} ${i.title}`;
      const body = [when(i, today, nowMin), i.startTime && end - nowMin <= 90 ? `às ${curta(i.startTime)}` : null, i.place].filter(Boolean).join(' · ');
      const res = await pushOnce(
        db,
        pusher,
        // Mudou o dia ou a hora: avisa de novo.
        { userId: u.id, kind: 'event.soon', ref: `${i.id}:${i.date}:${i.startTime ?? '-'}`, msg: { title, body, url: '/agenda', tag: `compromisso-${i.id}`, ttlHours: Math.max(1, Math.ceil((end - nowMin) / 60)) } },
        log,
      );
      if (res === 'sent') sent.push(`event:${i.id}:${i.date}:${u.id}`);
    }
  }
  return sent;
}

/** Compromissos de hoje e contas que vencem hoje ou amanhã. Nada para contar = não manda. */
export async function morningSummary(db: Db, u: User, today: string) {
  const events = (await agendaBetween(db, u, today, today)).filter((i) => !i.done && (!i.forId || i.forId === u.id));
  const tomorrow = addDays(today, 1);
  const list = await visibleBills(db, u);
  const bills = [];
  for (const m of new Set([today.slice(0, 7), tomorrow.slice(0, 7)])) {
    for (const r of await peekMonths(db, list, m)) {
      if (!r.paidAt && (r.dueDate === today || r.dueDate === tomorrow)) bills.push({ name: list.find((b) => b.id === r.billId)!.name, amountCents: r.amountCents, dueDate: r.dueDate });
    }
  }
  if (!events.length && !bills.length) return null;
  bills.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return {
    events: events.map((i) => `${i.startTime ? curta(i.startTime) : 'Dia todo'}: ${i.title}${i.place ? ` (${i.place})` : ''}`),
    bills: bills.map((b) => `${b.name}, ${brl(b.amountCents)}, vence ${b.dueDate === today ? 'hoje' : 'amanhã'}`),
  };
}

export async function morningNotifications(db: Db, pusher: Pusher, now: Date, mail: MailDeps | null, log?: (e: unknown) => void) {
  const { hour } = spParts(now);
  const today = spToday(now);
  const sent: string[] = [];
  for (const u of await db.select().from(users)) {
    // Até 2 horas depois ainda vale, se o servidor estava reiniciando na hora.
    if (u.morningHour === null || hour < u.morningHour || hour > u.morningHour + 2 || u.isDemo) continue;
    const s = await morningSummary(db, u, today);
    if (!s) continue;
    if (u.morningBy !== 'email' && !isQuiet(u, hour)) {
      const body = [...s.events, ...s.bills.map((b) => `💰 ${b}`)].join('\n');
      const res = await pushOnce(db, pusher, { userId: u.id, kind: 'morning', ref: today, msg: { title: `Bom dia, ${u.displayName}! 💜`, body, url: '/agenda', tag: 'resumo-da-manha', ttlHours: 6 } }, log);
      if (res === 'sent') sent.push(`morning:${today}:${u.id}`);
    }
    if (u.morningBy !== 'celular' && mail) {
      const parts: [string, string[]][] = [
        ['Compromissos de hoje', s.events],
        ['Contas vencendo', s.bills],
      ];
      const full = parts.filter(([, l]) => l.length);
      const res = await sendOnce(db, mail.mailer, {
        userId: u.id,
        kind: 'morning',
        ref: today,
        mail: {
          to: u.email,
          toName: u.displayName,
          subject: 'Cofrinho a Dois: o seu dia',
          text: `Bom dia, ${u.displayName}!\n\n${full.map(([t, l]) => `${t}\n${l.map((x) => `- ${x}`).join('\n')}`).join('\n\n')}\n\nAbrir a agenda: ${mail.appUrl}/agenda\nPara mudar ou desligar: Perfil > Notificações > Escolher avisos e horários.`,
          html: layout(
            `Bom dia, ${escapeHtml(u.displayName)}!`,
            `${full.map(([t, l]) => `<p style="margin:16px 0 4px"><b>${t}</b></p><ul style="margin:0;padding-left:20px">${l.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>`).join('')}<p style="margin-top:20px"><a href="${mail.appUrl}/agenda">Abrir a agenda</a></p><p style="font-size:12px">Para mudar ou desligar: Perfil &gt; Notificações &gt; Escolher avisos e horários.</p>`,
          ),
        },
      });
      if (res === 'sent') sent.push(`morning-email:${today}:${u.id}`);
    }
  }
  return sent;
}
