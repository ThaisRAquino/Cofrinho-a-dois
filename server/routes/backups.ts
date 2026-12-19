import { missingBackupVars } from '../storages';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq } from 'drizzle-orm';
import { activityLog, backups as backupsTable } from '../db/schema';
import { requireUser } from '../auth/sessions';
import { AppError, forbidden } from '../errors';
import { runDailyBackup } from '../backup/backup';
import { restoreTest } from '../backup/restore';
import { logActivity } from '../lib/activity';

/** "Segurança dos dados" no Perfil: último backup, backup agora e teste de restauração. */
export async function backupRoutes(app: FastifyInstance) {
  const { db, env, storage, mailer } = app.deps;
  let busy = false;

  const guard = (req: any) => {
    const user = requireUser(req);
    if (user.isDemo) throw forbidden('Indisponível na conta de demonstração.');
    return user;
  };

  app.get('/api/backups/status', async (req) => {
    const user = guard(req);
    const [last] = await db.select().from(backupsTable).orderBy(desc(backupsTable.createdAt)).limit(1);
    const [lastOk] = await db
      .select()
      .from(backupsTable)
      .where(eq(backupsTable.status, 'ok'))
      .orderBy(desc(backupsTable.createdAt))
      .limit(1);
    const [test] = await db
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.coupleId, user.coupleId), eq(activityLog.action, 'backup.restore_test')))
      .orderBy(desc(activityLog.createdAt))
      .limit(1);
    const view = (b?: typeof backupsTable.$inferSelect) =>
      b && { day: b.day, status: b.status, finishedAt: b.finishedAt, dbBytes: b.dbBytes, filesCopied: b.filesCopied, error: b.error };
    // Teste rápido do bucket de arquivos (fotos/comprovantes), para diagnosticar pelo celular.
    const storageMissing = (['STORAGE_BUCKET', 'STORAGE_ENDPOINT', 'STORAGE_ACCESS_KEY_ID', 'STORAGE_SECRET_ACCESS_KEY'] as const).filter(
      (k) => env.NODE_ENV === 'production' && !env[k],
    );
    const probe = async (st: typeof storage | null | undefined) => {
      if (!st) return null;
      try {
        await st.list('diagnostico/');
        return null;
      } catch (e) {
        const err = e as any;
        return `${err?.Code ?? err?.name ?? 'erro'} ${err?.$metadata?.httpStatusCode ?? ''}`.trim().slice(0, 120);
      }
    };
    const storageError = await probe(storage);
    const backupError = await probe(app.deps.backups);
    return {
      files: { ok: !storageError && storageMissing.length === 0, missing: storageMissing, error: storageError },
      enabled: !!app.deps.backups,
      mode: app.deps.backupMode,
      backupError,
      // Só os NOMES das variáveis vazias (nunca os valores), para ajudar a configurar.
      missing: app.deps.backups ? [] : missingBackupVars(env),
      hour: env.BACKUP_HOUR,
      last: view(last) ?? null,
      lastOk: view(lastOk) ?? null,
      lastRestoreTest: test ? { at: test.createdAt, ...(test.data as object) } : null,
    };
  });

  const slow = { config: { rateLimit: { max: env.NODE_ENV === 'test' ? 100 : 4, timeWindow: '1 hour' } } };

  app.post('/api/backups/run', slow, async (req) => {
    const user = guard(req);
    const backups = app.deps.backups;
    if (!backups) throw new AppError(409, 'backup_off', 'O backup está desligado: falta configurar o bucket de backup.');
    if (busy) throw new AppError(409, 'busy', 'Já tem um backup ou teste rodando. Espere um pouquinho.');
    busy = true;
    try {
      const r = await runDailyBackup({ databaseUrl: env.DATABASE_URL, db, storage, backups, mailer, log: req.log }, new Date(), { force: true });
      await logActivity(db, user.coupleId, { userId: user.id, kind: 'user' }, 'backup.run', 'backup', null, { status: r.status });
      if (r.status === 'failed') throw new AppError(500, 'backup_failed', `O backup falhou: ${r.error}`);
      return r;
    } finally {
      busy = false;
    }
  });

  app.post('/api/backups/restore-test', slow, async (req) => {
    const user = guard(req);
    const backups = app.deps.backups;
    if (!backups) throw new AppError(409, 'backup_off', 'O backup está desligado: falta configurar o bucket de backup.');
    if (busy) throw new AppError(409, 'busy', 'Já tem um backup ou teste rodando. Espere um pouquinho.');
    busy = true;
    try {
      const key = (await backups.list('db/')).sort().at(-1);
      if (!key) throw new AppError(409, 'no_backup', 'Ainda não existe nenhum backup. Faça um backup primeiro.');
      const dump = await backups.get(key);
      if (!dump) throw new AppError(500, 'backup_missing', 'Não consegui baixar o backup.');
      const r = await restoreTest({ databaseUrl: env.DATABASE_URL, dump, backups });
      // Só a linha "backups" pode diferir: o próprio registro do backup é gravado depois da cópia.
      const diffs = r.diffs.filter((d) => d.table !== 'backups' && d.table !== 'activity_log' && d.table !== 'sessions');
      const ok = diffs.length === 0 && r.missingFiles.length === 0;
      const summary = {
        ok,
        backup: key,
        tables: Object.keys(r.restored).length,
        rows: Object.values(r.restored).reduce((a, b) => a + b, 0),
        filesInBackup: r.filesInBackup,
        missingFiles: r.missingFiles.length,
        diffs,
      };
      await logActivity(db, user.coupleId, { userId: user.id, kind: 'user' }, 'backup.restore_test', 'backup', null, summary);
      return summary;
    } finally {
      busy = false;
    }
  });
}
