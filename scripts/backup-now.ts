// Faz um backup agora (mesmo que já exista o de hoje). Uso: npm run backup:now
import { loadEnv } from '../server/env';
import { createDb } from '../server/db/client';
import { mainStorage, backupStorage } from '../server/storages';
import { memoryMailer } from '../server/lib/email';
import { runDailyBackup } from '../server/backup/backup';

const env = loadEnv();
const { db, client } = createDb(env.DATABASE_URL);
const backups = backupStorage(env);
if (!backups) throw new Error('Configure BACKUP_* para fazer backup.');
const r = await runDailyBackup(
  { databaseUrl: env.DATABASE_URL, db, storage: mainStorage(env), backups, mailer: memoryMailer(true), log: console },
  new Date(),
  { force: true },
);
console.log(JSON.stringify(r, null, 2));
await client.end();
process.exit(r.status === 'failed' ? 1 : 0);
