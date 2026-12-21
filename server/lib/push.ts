import { generateVAPIDKeys, sendNotification } from 'web-push';
import { and, eq, ne } from 'drizzle-orm';
import type { Db } from '../db/client';
import { appSettings, notificationLog, pushSubscriptions, users } from '../db/schema';
import { isQuiet } from '../notify/settings';
import { sendOnce, layout, escapeHtml, type Mailer } from './email';

export interface PushMessage {
  title: string;
  body: string;
  /** Página que abre ao tocar na notificação. */
  url?: string;
  /** Notificações com a mesma tag se substituem no celular (não empilham). */
  tag?: string;
  /** Por quantas horas ainda faz sentido entregar, se o celular estiver desligado (padrão: 24). */
  ttlHours?: number;
  /** Aparece sem som nem vibração. */
  silent?: boolean;
}

export interface PushSubscriptionData {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Quem entrega a notificação. Em produção: Web Push padrão. Nos testes: guarda na memória. */
export interface Pusher {
  send(sub: PushSubscriptionData, msg: PushMessage): Promise<'ok' | 'gone'>;
}

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

/**
 * As chaves das notificações são criadas uma vez pelo próprio sistema e guardadas no banco
 * (assim não precisa configurar nada no Railway). A chave privada nunca sai do servidor.
 */
export async function ensureVapidKeys(db: Db): Promise<VapidKeys> {
  const read = async () => {
    const rows = await db.select().from(appSettings).where(eq(appSettings.key, 'vapid'));
    return rows[0] ? (JSON.parse(rows[0].value) as VapidKeys) : null;
  };
  const existing = await read();
  if (existing) return existing;
  const keys = generateVAPIDKeys();
  await db.insert(appSettings).values({ key: 'vapid', value: JSON.stringify(keys) }).onConflictDoNothing();
  return (await read())!;
}

export function webPusher(keys: VapidKeys, subject: string): Pusher {
  return {
    async send(sub, msg) {
      try {
        await sendNotification(sub, JSON.stringify(msg), {
          vapidDetails: { subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
          TTL: (msg.ttlHours ?? 24) * 3600,
          urgency: 'high',
        });
        return 'ok';
      } catch (e: any) {
        // 404/410: o celular cancelou a permissão ou o app foi desinstalado.
        if (e?.statusCode === 404 || e?.statusCode === 410) return 'gone';
        throw e;
      }
    },
  };
}

export function memoryPusher(): Pusher & { sent: { endpoint: string; msg: PushMessage }[] } {
  const sent: { endpoint: string; msg: PushMessage }[] = [];
  return {
    sent,
    async send(sub, msg) {
      if (sub.endpoint.includes('gone')) return 'gone';
      sent.push({ endpoint: sub.endpoint, msg });
      return 'ok';
    },
  };
}

/** Manda para todos os aparelhos da pessoa. Retorna em quantos chegou. */
export async function pushToUser(db: Db, pusher: Pusher, userId: string, msg: PushMessage, log?: (e: unknown) => void) {
  const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  let delivered = 0;
  for (const s of subs) {
    try {
      const r = await pusher.send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, msg);
      if (r === 'gone') await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
      else {
        delivered++;
        await db.update(pushSubscriptions).set({ lastOkAt: new Date() }).where(eq(pushSubscriptions.id, s.id));
      }
    } catch (e) {
      log?.(e);
    }
  }
  return delivered;
}

/** Envia um aviso uma única vez por (pessoa, tipo, referência). Usado pelos lembretes de vencimento. */
export async function pushOnce(
  db: Db,
  pusher: Pusher,
  opts: { userId: string; kind: string; ref: string; msg: PushMessage },
  log?: (e: unknown) => void,
): Promise<'sent' | 'duplicate' | 'no-device'> {
  const claimed = await db
    .insert(notificationLog)
    .values({ userId: opts.userId, kind: opts.kind, ref: opts.ref })
    .onConflictDoNothing()
    .returning({ id: notificationLog.id });
  if (claimed.length === 0) return 'duplicate';
  const delivered = await pushToUser(db, pusher, opts.userId, opts.msg, log);
  await db
    .update(notificationLog)
    .set({ delivered })
    .where(and(eq(notificationLog.id, claimed[0].id)));
  return delivered > 0 ? 'sent' : 'no-device';
}

/**
 * Aviso de segurança: chega no celular E por e-mail (cada um uma vez só).
 * Avisos do dia a dia (vencimentos) vão só pelo celular.
 */
export async function securityAlert(
  deps: { db: Db; pusher: Pusher; mailer: Mailer; appUrl: string; log?: (e: unknown) => void },
  userId: string,
  kind: string,
  ref: string,
  title: string,
  body: string,
) {
  const [user] = await deps.db.select().from(users).where(eq(users.id, userId));
  if (!user || user.isDemo) return;
  await pushOnce(deps.db, deps.pusher, { userId, kind, ref, msg: { title, body, url: '/perfil', tag: kind } }, deps.log).catch(
    deps.log,
  );
  await sendOnce(deps.db, deps.mailer, {
    userId,
    kind,
    ref,
    mail: {
      to: user.email,
      toName: user.displayName,
      subject: `Cofrinho a Dois: ${title}`,
      text: `${body}\n\nSe não foi você, troque sua senha em ${deps.appUrl}/perfil e desconecte os aparelhos que não reconhece.`,
      html: layout(
        escapeHtml(title),
        `<p>${escapeHtml(body)}</p><p style="font-size:14px">Se não foi você, <a href="${deps.appUrl}/perfil">troque sua senha</a> e desconecte os aparelhos que não reconhece.</p>`,
      ),
    },
  }).catch(deps.log);
}

/**
 * Avisa a outra pessoa do casal (nunca quem fez) sobre algo de um item compartilhado,
 * ex.: "Luz foi paga". Uma vez por referência. Não bloqueia a resposta.
 */
export function notifyPartner(
  db: Db,
  pusher: Pusher,
  actor: { id: string; coupleId: string; displayName: string },
  kind: string,
  ref: string,
  msg: PushMessage,
  log?: (e: unknown) => void,
) {
  void (async () => {
    const others = await db
      .select()
      .from(users)
      .where(and(eq(users.coupleId, actor.coupleId), ne(users.id, actor.id)));
    // No horário de silêncio da outra pessoa, aparece sem tocar.
    for (const o of others) await pushOnce(db, pusher, { userId: o.id, kind, ref, msg: isQuiet(o) ? { ...msg, silent: true } : msg }, log);
  })().catch(log ?? (() => {}));
}
