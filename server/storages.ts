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

export const BACKUP_REQUIRED = ['BACKUP_BUCKET', 'BACKUP_ENDPOINT', 'BACKUP_ACCESS_KEY_ID', 'BACKUP_SECRET_ACCESS_KEY'] as const;

export function missingBackupVars(env: Env): string[] {
  return BACKUP_REQUIRED.filter((k) => !env[k]);
}

export function backupStorage(env: Env): Storage | null {
  // Em produção só liga com as 4 variáveis preenchidas (sem endpoint o S3 tentaria a Amazon).
  if (env.BACKUP_BUCKET && (env.NODE_ENV !== 'production' || missingBackupVars(env).length === 0)) {
    return s3Storage({
      endpoint: env.BACKUP_ENDPOINT,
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
