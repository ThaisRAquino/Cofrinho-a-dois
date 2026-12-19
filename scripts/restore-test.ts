// Teste de restauração: restaura o backup mais recente num banco temporário, compara e apaga o temporário.
// Não mexe no banco de verdade. Uso: npm run restore:test
import { loadEnv } from '../server/env';
import { backupStorage } from '../server/storages';
import { restoreTest } from '../server/backup/restore';

const env = loadEnv();
const backups = backupStorage(env);
if (!backups) throw new Error('Configure BACKUP_*.');
const keys = (await backups.list('db/')).sort();
const latest = keys.at(-1);
if (!latest) throw new Error('Nenhum backup encontrado. Rode npm run backup:now primeiro.');
const dump = await backups.get(latest);
if (!dump) throw new Error('Não consegui baixar o backup.');
console.log(`Restaurando ${latest} (${(dump.length / 1024).toFixed(1)} KB) num banco temporário...`);
const r = await restoreTest({ databaseUrl: env.DATABASE_URL, dump, backups });
console.log(JSON.stringify(r, null, 2));
const ok = r.diffs.length === 0 && r.missingFiles.length === 0;
console.log(ok ? '\n✅ Restauração OK: tudo confere.' : '\n⚠️ Diferenças encontradas (veja acima).');
process.exit(ok ? 0 : 1);
