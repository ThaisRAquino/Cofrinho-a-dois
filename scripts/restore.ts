// Restauração de verdade (use só em emergência). Substitui o banco pelo backup escolhido e devolve arquivos faltando.
// Uso: npm run restore -- db/2027-01-15.dump --confirmo
import { loadEnv } from '../server/env';
import { backupStorage, mainStorage } from '../server/storages';
import { restoreDump } from '../server/backup/pg';
import { restoreFiles } from '../server/backup/restore';

const [key, confirm] = process.argv.slice(2);
if (!key || confirm !== '--confirmo') {
  console.error('Uso: npm run restore -- db/AAAA-MM-DD.dump --confirmo');
  process.exit(1);
}
const env = loadEnv();
const backups = backupStorage(env);
if (!backups) throw new Error('Configure BACKUP_*.');
const dump = await backups.get(key);
if (!dump) throw new Error(`Backup ${key} não encontrado.`);
console.log(`Restaurando banco a partir de ${key}...`);
await restoreDump(dump, env.DATABASE_URL);
const n = await restoreFiles(backups, mainStorage(env));
console.log(`Pronto. Banco restaurado e ${n} arquivo(s) devolvido(s) ao bucket principal.`);
process.exit(0);
