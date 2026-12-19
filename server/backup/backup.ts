import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { backups as backupsTable, users } from '../db/schema';
import type { Storage } from '../lib/storage';
import { sendOnce, layout, type Mailer } from '../lib/email';
import { spToday } from '../lib/time';
import { dumpDatabase, verifyDump } from './pg';
import { SHARED_BACKUP_PREFIX } from '../storages';

export interface BackupDeps {
  databaseUrl: string;
  db: Db;
  storage: Storage; // arquivos do app
  backups: Storage; // bucket de backup
  mailer: Mailer;
  log?: { info: (...a: any[]) => void; error: (...a: any[]) => void };
}

export const DAILY_KEEP = 30;
export const MONTHLY_KEEP = 12;

/** Quais backups do banco apagar: mantém os últimos 30 dias e o do dia 1º de cada um dos últimos 12 meses. */
export function backupsToDelete(keys: string[], today: string): string[] {
  const dayOf = (k: string) => k.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? null;
  const t = Date.parse(today + 'T00:00:00Z');
  const ageDays = (d: string) => Math.round((t - Date.parse(d + 'T00:00:00Z')) / 86400000);
  return keys.filter((k) => {
    const d = dayOf(k);
    if (!d) return false;
    const age = ageDays(d);
    if (age < DAILY_KEEP) return false;
    if (d.endsWith('-01') && age <= MONTHLY_KEEP * 31) return false;
    return true;
  });
}

/** Copia para o bucket de backup os arquivos que ainda não estão lá. Nunca apaga do backup. */
export async function syncFiles(storage: Storage, backups: Storage): Promise<number> {
  const [src, dst] = await Promise.all([storage.list(''), backups.list('files/')]);
  const have = new Set(dst.map((k) => k.slice('files/'.length)));
  let copied = 0;
  for (const key of src) {
    if (key.startsWith(SHARED_BACKUP_PREFIX)) continue; // o próprio backup, quando fica no mesmo bucket
    if (have.has(key)) continue;
    const buf = await storage.get(key);
    if (!buf) continue;
    await backups.put(`files/${key}`, buf, 'application/octet-stream');
    copied++;
  }
  return copied;
}

/**
 * Faz o backup do dia (no fuso de São Paulo). Só um por dia: se já existe um "ok" para hoje, não faz de novo.
 * Retorna o status final.
 */
export async function runDailyBackup(deps: BackupDeps, now = new Date(), opts: { force?: boolean } = {}) {
  const { db, backups } = deps;
  const day = spToday(now);
  const [existing] = await db.select().from(backupsTable).where(eq(backupsTable.day, day));
  if (existing && !opts.force) {
    const stale = existing.status === 'running' && Date.now() - existing.createdAt.getTime() > 2 * 3600_000;
    if (existing.status === 'ok' || (existing.status === 'running' && !stale)) return { status: 'skipped' as const, day };
  }
  let id: string;
  if (existing) {
    const [row] = await db
      .update(backupsTable)
      .set({ status: 'running', error: null, createdAt: new Date(), finishedAt: null })
      .where(eq(backupsTable.id, existing.id))
      .returning();
    id = row.id;
  } else {
    const ins = await db.insert(backupsTable).values({ day }).onConflictDoNothing().returning();
    if (ins.length === 0) return { status: 'skipped' as const, day };
    id = ins[0].id;
  }

  try {
    const dump = await dumpDatabase(deps.databaseUrl);
    const dbKey = `db/${day}.dump`;
    await backups.put(dbKey, dump, 'application/octet-stream');
    const stored = await backups.get(dbKey);
    if (!stored || stored.length !== dump.length) throw new Error('o arquivo salvo no bucket não confere com o original');
    const check = await verifyDump(stored);
    if (!check.ok) throw new Error(`backup ilegível: ${check.error}`);
    const filesCopied = await syncFiles(deps.storage, backups);

    const old = backupsToDelete(await backups.list('db/'), day);
    for (const k of old) await backups.delete(k);

    await db
      .update(backupsTable)
      .set({ status: 'ok', dbKey, dbBytes: dump.length, filesCopied, verifiedAt: new Date(), finishedAt: new Date() })
      .where(eq(backupsTable.id, id));
    deps.log?.info({ day, bytes: dump.length, filesCopied, removed: old.length }, 'backup ok');
    return { status: 'ok' as const, day, dbKey, bytes: dump.length, filesCopied, tables: check.tables };
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 1000);
    await db.update(backupsTable).set({ status: 'failed', error: msg, finishedAt: new Date() }).where(eq(backupsTable.id, id));
    deps.log?.error({ day, err: msg }, 'backup falhou');
    await notifyFailure(deps, day, msg);
    return { status: 'failed' as const, day, error: msg };
  }
}

async function notifyFailure(deps: BackupDeps, day: string, msg: string) {
  const people = await deps.db.select().from(users).where(and(eq(users.isDemo, false), sql`true`));
  for (const u of people) {
    await sendOnce(deps.db, deps.mailer, {
      userId: u.id,
      kind: 'backup.failed',
      ref: day,
      mail: {
        to: u.email,
        toName: u.displayName,
        subject: 'Atenção: o backup de hoje do Cofrinho falhou',
        text: `O backup automático de ${day} falhou. Os dados continuam salvos no banco; o sistema tenta de novo. Detalhe técnico: ${msg}`,
        html: layout(
          'O backup de hoje falhou',
          `<p>O backup automático de <b>${day}</b> não deu certo. Seus dados continuam salvos no banco, e o sistema vai tentar de novo.</p><p style="font-size:12px;color:#6b7280">Detalhe técnico: ${msg.replace(/</g, '&lt;')}</p>`,
        ),
      },
    }).catch(() => {});
  }
}
