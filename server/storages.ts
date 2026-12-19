import { join } from 'node:path';
import type { Env } from './env';
import { localStorage, s3Storage, type Storage } from './lib/storage';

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
