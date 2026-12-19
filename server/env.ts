import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3000),
  APP_URL: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL é obrigatório'),
  SETUP_CODE: z.string().optional().default(''),
  BREVO_API_KEY: z.string().optional().default(''),
  EMAIL_FROM: z.string().optional().default(''),
  EMAIL_FROM_NAME: z.string().optional().default('Cofrinho a Dois'),
  STORAGE_ENDPOINT: z.string().optional().default(''),
  STORAGE_REGION: z.string().optional().default('auto'),
  STORAGE_BUCKET: z.string().optional().default(''),
  STORAGE_ACCESS_KEY_ID: z.string().optional().default(''),
  STORAGE_SECRET_ACCESS_KEY: z.string().optional().default(''),
  STORAGE_FORCE_PATH_STYLE: bool,
  BACKUP_ENDPOINT: z.string().optional().default(''),
  BACKUP_REGION: z.string().optional().default('auto'),
  BACKUP_BUCKET: z.string().optional().default(''),
  BACKUP_ACCESS_KEY_ID: z.string().optional().default(''),
  BACKUP_SECRET_ACCESS_KEY: z.string().optional().default(''),
  BACKUP_FORCE_PATH_STYLE: bool,
  BACKUP_HOUR: z.coerce.number().min(0).max(23).default(3),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Configuração inválida:\n${msg}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production') {
    if (!env.STORAGE_BUCKET) throw new Error('Em produção, configure o bucket de arquivos (STORAGE_*).');
    if (!env.APP_URL.startsWith('https://')) throw new Error('Em produção, APP_URL precisa ser https.');
  }
  return env;
}
