import type { Env } from '../env';
import type { Db } from '../db/client';
import type { Storage } from '../lib/storage';
import type { Mailer } from '../lib/email';
import { spParts } from '../lib/time';
import { runDailyBackup } from './backup';

/** Confere a cada 10 minutos; depois da hora marcada (São Paulo), faz o backup do dia se ainda não houver. */
export function startBackupScheduler(o: { env: Env; db: Db; storage: Storage; backups: Storage; mailer: Mailer; log: any }) {
  let running = false;
  const tick = async () => {
    if (running) return;
    if (spParts().hour < o.env.BACKUP_HOUR) return;
    running = true;
    try {
      await runDailyBackup({ databaseUrl: o.env.DATABASE_URL, db: o.db, storage: o.storage, backups: o.backups, mailer: o.mailer, log: o.log });
    } catch (e) {
      o.log.error(e, 'erro no agendador de backup');
    } finally {
      running = false;
    }
  };
  const t = setInterval(tick, 10 * 60 * 1000);
  setTimeout(tick, 60 * 1000);
  return () => clearInterval(t);
}
