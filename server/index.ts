import { join } from 'node:path';
import { loadEnv } from './env';
import { createDb } from './db/client';
import { runMigrations } from './db/migrate';
import { ensureVapidKeys, webPusher } from './lib/push';
import { startNotificationScheduler } from './notify/scheduler';
import { emailReady } from './notify/settings';
import { buildApp } from './app';
import { brevoMailer, memoryMailer } from './lib/email';
import { mainStorage, resolveBackupStorage, missingBackupVars } from './storages';
import { startBackupScheduler } from './backup/scheduler';

const env = loadEnv();
const { db, client } = createDb(env.DATABASE_URL);
await runMigrations(db);
const vapid = await ensureVapidKeys(db);
const pusher = webPusher(vapid, env.APP_URL);

const mailer =
  env.BREVO_API_KEY && env.EMAIL_FROM ? brevoMailer(env.BREVO_API_KEY, env.EMAIL_FROM, env.EMAIL_FROM_NAME) : memoryMailer(true);
if (env.NODE_ENV === 'production' && !env.BREVO_API_KEY) {
  console.warn('[aviso] BREVO_API_KEY não configurada: e-mails só aparecem no log.');
}

const storage = mainStorage(env);
const { backups, mode: backupMode } = await resolveBackupStorage(env, storage, (m) => console.warn('[backup] ' + m));
const app = await buildApp({
  backups,
  backupMode,
  pusher,
  vapidPublicKey: vapid.publicKey,
  env,
  db,
  storage,
  mailer,
  webDist: join(process.cwd(), 'dist', 'web'),
  logger: true,
});

const stopBackups = backups
  ? startBackupScheduler({ env, db, storage, backups, mailer, log: app.log })
  : (app.log.warn(`Backup desligado. Variáveis vazias: ${missingBackupVars(env).join(', ') || 'nenhuma'}`), () => {});

const stopNotifications = startNotificationScheduler({ db, pusher, mail: emailReady(env) ? { mailer, appUrl: env.APP_URL } : null, log: app.log });

await app.listen({ port: env.PORT, host: '0.0.0.0' });

async function shutdown() {
  stopBackups();
  stopNotifications();
  await app.close();
  await client.end({ timeout: 5 });
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
