import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { emailLog } from '../db/schema';

export interface Mail {
  to: string;
  toName?: string;
  subject: string;
  html: string;
  text: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/** Brevo pela API HTTPS (o Railway Hobby bloqueia SMTP). */
export function brevoMailer(apiKey: string, from: string, fromName: string): Mailer {
  return {
    async send(mail) {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: { email: from, name: fromName },
          to: [{ email: mail.to, name: mail.toName }],
          subject: mail.subject,
          htmlContent: mail.html,
          textContent: mail.text,
        }),
      });
      if (!res.ok) throw new Error(`Brevo respondeu ${res.status}: ${(await res.text()).slice(0, 200)}`);
    },
  };
}

/** Em desenvolvimento e testes: guarda na memória e mostra no log. */
export function memoryMailer(log = true): Mailer & { sent: Mail[] } {
  const sent: Mail[] = [];
  return {
    sent,
    async send(mail) {
      sent.push(mail);
      if (log) console.log(`[e-mail] para ${mail.to}: ${mail.subject}\n${mail.text}\n`);
    },
  };
}

/**
 * Envia no máximo uma vez por (destinatário, tipo, referência).
 * O registro é criado ANTES do envio; se já existe e foi enviado, não envia de novo.
 * Retorna 'sent' | 'duplicate' | 'failed'.
 */
export async function sendOnce(
  db: Db,
  mailer: Mailer,
  opts: { userId?: string | null; kind: string; ref: string; mail: Mail; maxAttempts?: number },
): Promise<'sent' | 'duplicate' | 'failed'> {
  const maxAttempts = opts.maxAttempts ?? 3;
  await db
    .insert(emailLog)
    .values({ userId: opts.userId ?? null, toEmail: opts.mail.to.toLowerCase(), kind: opts.kind, ref: opts.ref })
    .onConflictDoNothing();

  // "Pega" o registro de forma atômica: só um processo consegue passar para tentativa N+1.
  const claimed = await db
    .update(emailLog)
    .set({ attempts: sql`${emailLog.attempts} + 1`, status: 'pending' })
    .where(
      and(
        eq(emailLog.toEmail, opts.mail.to.toLowerCase()),
        eq(emailLog.kind, opts.kind),
        eq(emailLog.ref, opts.ref),
        sql`${emailLog.status} <> 'sent'`,
        sql`${emailLog.attempts} < ${maxAttempts}`,
        // evita dois envios simultâneos: tentativa anterior "pending" recente bloqueia
        sql`(${emailLog.status} = 'failed' OR ${emailLog.attempts} = 0)`,
      ),
    )
    .returning({ id: emailLog.id });
  if (claimed.length === 0) return 'duplicate';
  const id = claimed[0].id;
  try {
    await mailer.send(opts.mail);
    await db.update(emailLog).set({ status: 'sent', sentAt: new Date(), lastError: null }).where(eq(emailLog.id, id));
    return 'sent';
  } catch (e: any) {
    await db
      .update(emailLog)
      .set({ status: 'failed', lastError: String(e?.message ?? e).slice(0, 500) })
      .where(eq(emailLog.id, id));
    return 'failed';
  }
}

export function layout(title: string, bodyHtml: string): string {
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f5f0ff;font-family:Arial,Helvetica,sans-serif;color:#2e1065">
<div style="max-width:520px;margin:0 auto;padding:24px">
<div style="background:#fff;border-radius:16px;padding:24px;border:1px solid #e9d5ff">
<h1 style="font-size:20px;margin:0 0 16px;color:#6b21a8">${title}</h1>
${bodyHtml}
</div>
<p style="font-size:12px;color:#7c3aed;text-align:center;margin-top:16px">Cofrinho a Dois 💜</p>
</div></body></html>`;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
