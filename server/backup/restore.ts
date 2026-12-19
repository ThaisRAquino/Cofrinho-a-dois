import postgres from 'postgres';
import type { Storage } from '../lib/storage';
import { restoreDump } from './pg';

/** Tabelas comparadas no teste de restauração. */
export const CHECK_TABLES = ['couples', 'users', 'sessions', 'couple_invites', 'password_resets', 'activity_log', 'email_log', 'backups'];

export async function tableStats(url: string) {
  const sql = postgres(url, { max: 1 });
  try {
    const out: Record<string, number> = {};
    for (const t of CHECK_TABLES) {
      const exists = await sql`select to_regclass(${'public.' + t}) as r`;
      if (!exists[0].r) continue;
      const [{ n }] = await sql.unsafe(`select count(*)::int as n from "${t}"`);
      out[t] = n;
    }
    const avatars = await sql`select avatar_key from users where avatar_key is not null`;
    return { counts: out, fileKeys: avatars.map((r) => r.avatar_key as string) };
  } finally {
    await sql.end();
  }
}

/** Devolve os arquivos do bucket de backup para o bucket principal (só os que estão faltando). */
export async function restoreFiles(backups: Storage, storage: Storage, keys?: string[]): Promise<number> {
  const all = keys ?? (await backups.list('files/')).map((k) => k.slice('files/'.length));
  let n = 0;
  for (const key of all) {
    if (await storage.exists(key)) continue;
    const buf = await backups.get(`files/${key}`);
    if (!buf) continue;
    await storage.put(key, buf, 'application/octet-stream');
    n++;
  }
  return n;
}

/**
 * Teste de restauração: cria um banco temporário no mesmo servidor, restaura o backup,
 * compara com o banco atual e confere se todos os arquivos citados existem no backup. Depois apaga o temporário.
 */
export async function restoreTest(opts: { databaseUrl: string; dump: Buffer; backups: Storage }) {
  const base = new URL(opts.databaseUrl);
  const tempName = `cofrinho_restore_test_${Date.now()}`;
  const admin = postgres(opts.databaseUrl, { max: 1 });
  await admin.unsafe(`create database "${tempName}"`);
  const tempUrl = new URL(base.toString());
  tempUrl.pathname = `/${tempName}`;
  try {
    await restoreDump(opts.dump, tempUrl.toString());
    const [live, restored] = await Promise.all([tableStats(opts.databaseUrl), tableStats(tempUrl.toString())]);
    const backupFiles = new Set((await opts.backups.list('files/')).map((k) => k.slice('files/'.length)));
    const missingFiles = restored.fileKeys.filter((k) => !backupFiles.has(k));
    const diffs = Object.keys(live.counts)
      .filter((t) => live.counts[t] !== restored.counts[t])
      .map((t) => ({ table: t, live: live.counts[t], restored: restored.counts[t] ?? 0 }));
    return { tempName, live: live.counts, restored: restored.counts, diffs, missingFiles, filesInBackup: backupFiles.size };
  } finally {
    await admin.unsafe(`drop database if exists "${tempName}" with (force)`);
    await admin.end();
  }
}
