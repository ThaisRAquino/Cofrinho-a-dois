import { join } from 'node:path';
import type { Env } from './env';
import { localStorage, prefixedStorage, s3Storage, type Storage } from './lib/storage';

/** Pasta dentro do bucket de arquivos usada para o backup quando o bucket de backup não está acessível. */
export const SHARED_BACKUP_PREFIX = 'copias-de-seguranca/';

export function mainStorage(env: Env): Storage {
  if (env.STORAGE_BUCKET) {
    return s3Storage({
      endpoint: env.STORAGE_ENDPOINT,
      region: env.STORAGE_REGION,
      bucket: env.STORAGE_BUCKET,
      accessKeyId: env.STORAGE_ACCESS_KEY_ID,
      secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
      forcePathStyle: env.STORAGE_FORCE_PATH_STYLE,
    });
  }
  return localStorage(join(process.cwd(), '.data', 'uploads'));
}

export const BACKUP_REQUIRED = ['BACKUP_BUCKET', 'BACKUP_ACCESS_KEY_ID', 'BACKUP_SECRET_ACCESS_KEY'] as const;

// Os buckets do Railway usam o mesmo endereço; se o do backup vier vazio, usa o do bucket principal.
const backupEndpoint = (env: Env) => env.BACKUP_ENDPOINT || env.STORAGE_ENDPOINT;

export function missingBackupVars(env: Env): string[] {
  const missing: string[] = BACKUP_REQUIRED.filter((k) => !env[k]);
  if (!backupEndpoint(env)) missing.push('BACKUP_ENDPOINT');
  return missing;
}

export function backupStorage(env: Env): Storage | null {
  // Em produção só liga com as 4 variáveis preenchidas (sem endpoint o S3 tentaria a Amazon).
  if (env.BACKUP_BUCKET && (env.NODE_ENV !== 'production' || missingBackupVars(env).length === 0 && !!backupEndpoint(env))) {
    return s3Storage({
      endpoint: backupEndpoint(env),
      region: env.BACKUP_REGION,
      bucket: env.BACKUP_BUCKET,
      accessKeyId: env.BACKUP_ACCESS_KEY_ID,
      secretAccessKey: env.BACKUP_SECRET_ACCESS_KEY,
      forcePathStyle: env.BACKUP_FORCE_PATH_STYLE,
    });
  }
  if (env.NODE_ENV !== 'production') return localStorage(join(process.cwd(), '.data', 'backups'));
  return null;
}

export type BackupMode = 'separado' | 'mesmo-bucket' | 'local' | null;

/**
 * Escolhe onde guardar o backup: no bucket de backup, se estiver configurado e respondendo;
 * senão, numa pasta separada dentro do bucket de arquivos (assim o backup nunca fica desligado
 * por causa de configuração). O banco continua com cópia fora do Postgres de qualquer jeito.
 */
export async function resolveBackupStorage(
  env: Env,
  main: Storage,
  log?: (msg: string) => void,
): Promise<{ backups: Storage | null; mode: BackupMode }> {
  const separate = backupStorage(env);
  if (separate && env.NODE_ENV !== 'production') return { backups: separate, mode: 'local' };
  if (separate) {
    try {
      await separate.list('db/');
      return { backups: separate, mode: 'separado' };
    } catch (e) {
      log?.(`Bucket de backup não respondeu (${(e as any)?.Code ?? (e as any)?.name ?? 'erro'}); usando a pasta ${SHARED_BACKUP_PREFIX} do bucket de arquivos.`);
    }
  }
  if (env.STORAGE_BUCKET) return { backups: prefixedStorage(main, SHARED_BACKUP_PREFIX), mode: 'mesmo-bucket' };
  return { backups: null, mode: null };
}
