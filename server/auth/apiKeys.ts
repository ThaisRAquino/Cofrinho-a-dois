import type { FastifyRequest } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { apiKeys, users } from '../db/schema';
import { hashToken, newToken, safeEqual } from '../lib/tokens';
import type { Actor } from '../lib/activity';

declare module 'fastify' {
  interface FastifyRequest {
    /** Pedido feito pelo assistente (chave de API), não pelo app. */
    apiKeyId?: string | null;
  }
}

export const KEY_PREFIX = 'cof_';

/** Formato: cof_<prefixo de 10>_<segredo>. Só o hash do segredo fica no banco; a chave aparece uma única vez. */
export async function createApiKey(db: Db, userId: string, name: string) {
  const prefix = newToken(8).replace(/[-_]/g, 'x').slice(0, 10);
  const secret = newToken(32);
  const [row] = await db.insert(apiKeys).values({ userId, name, prefix, hash: hashToken(secret) }).returning();
  return { id: row.id, key: `${KEY_PREFIX}${prefix}_${secret}` };
}

export function keyPrefixOf(header: string | undefined): string | null {
  if (!header?.startsWith(`Bearer ${KEY_PREFIX}`)) return null;
  const m = /^Bearer cof_([A-Za-z0-9]{10})_([A-Za-z0-9_-]{20,100})$/.exec(header);
  return m ? m[1] : null;
}

export async function findApiKeyUser(db: Db, header: string) {
  const m = /^Bearer cof_([A-Za-z0-9]{10})_([A-Za-z0-9_-]{20,100})$/.exec(header);
  if (!m) return null;
  const [row] = await db
    .select({ key: apiKeys, user: users })
    .from(apiKeys)
    .innerJoin(users, eq(users.id, apiKeys.userId))
    .where(and(eq(apiKeys.prefix, m[1]), isNull(apiKeys.revokedAt)));
  if (!row || !safeEqual(row.key.hash, hashToken(m[2]))) return null;
  if (!row.key.lastUsedAt || Date.now() - row.key.lastUsedAt.getTime() > 60_000) {
    await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, row.key.id));
  }
  return row;
}

/**
 * O que o assistente pode fazer. Tudo o mais é recusado: não apaga nada, não mexe em senha,
 * login, chaves, perfil, backup ou configurações.
 */
const ALLOWED: [string, RegExp][] = [
  ['GET', /^\/api\/dashboard(\?.*)?$/],
  ['GET', /^\/api\/bills(\?.*)?$/],
  ['POST', /^\/api\/bills\/[0-9a-f-]{36}\/months\/\d{4}-\d{2}\/pay$/],
  ['GET', /^\/api\/goals(\?.*)?$/],
  ['POST', /^\/api\/goals\/[0-9a-f-]{36}\/marks$/],
  ['POST', /^\/api\/goals\/[0-9a-f-]{36}\/comments$/],
  ['GET', /^\/api\/cards(\?.*)?$/],
  ['GET', /^\/api\/purchases(\?.*)?$/],
  ['GET', /^\/api\/expenses(\?.*)?$/],
  ['POST', /^\/api\/expenses$/],
  ['GET', /^\/api\/incomes(\?.*)?$/],
  ['POST', /^\/api\/incomes$/],
  ['GET', /^\/api\/reminders$/],
  ['GET', /^\/api\/assistant\/me$/],
];

export function assistantAllowed(method: string, url: string) {
  return ALLOWED.some(([m, re]) => m === method && re.test(url));
}

export function actorOf(req: FastifyRequest): Actor {
  return { userId: req.user?.id ?? null, kind: req.apiKeyId ? 'assistant' : 'user' };
}
