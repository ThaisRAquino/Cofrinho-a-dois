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
const ID = '[0-9a-f-]{36}';
const ALLOWED: [string, RegExp][] = [
  // Cadastrar e corrigir (nunca apagar)
  ['POST', /^\/api\/bills$/],
  ['POST', /^\/api\/bills\/import$/],
  ['POST', /^\/api\/purchases\/import$/],
  ['PATCH', new RegExp(`^/api/bills/${ID}$`)],
  ['PATCH', new RegExp(`^/api/bills/${ID}/months/\\d{4}-\\d{2}$`)],
  ['POST', /^\/api\/cards$/],
  ['PATCH', new RegExp(`^/api/cards/${ID}$`)],
  ['POST', /^\/api\/purchases$/],
  ['POST', /^\/api\/parcelados$/],
  ['POST', /^\/api\/subscriptions$/],
  ['PATCH', new RegExp(`^/api/subscriptions/${ID}$`)],
  ['PUT', new RegExp(`^/api/subscriptions/${ID}/months/\\d{4}-\\d{2}$`)],
  ['POST', new RegExp(`^/api/subscriptions/${ID}/(pause|resume|cancel)$`)],
  ['POST', new RegExp(`^/api/purchases/${ID}/prepay$`)],
  ['PATCH', new RegExp(`^/api/purchases/${ID}$`)],
  ['PATCH', new RegExp(`^/api/expenses/${ID}$`)],
  ['PATCH', new RegExp(`^/api/incomes/${ID}$`)],
  ['POST', /^\/api\/goals$/],
  ['PATCH', new RegExp(`^/api/goals/${ID}$`)],
  ['POST', /^\/api\/reminders$/],
  ['GET', /^\/api\/dashboard(\?.*)?$/],
  ['GET', /^\/api\/check(\?.*)?$/],
  ['GET', /^\/api\/bills(\?.*)?$/],
  ['POST', /^\/api\/bills\/[0-9a-f-]{36}\/months\/\d{4}-\d{2}\/pay$/],
  ['GET', /^\/api\/goals(\/[0-9a-f-]{36})?(\?.*)?$/],
  ['POST', /^\/api\/goals\/[0-9a-f-]{36}\/marks$/],
  ['POST', /^\/api\/goals\/[0-9a-f-]{36}\/comments$/],
  ['GET', /^\/api\/cards(\?.*)?$/],
  ['GET', /^\/api\/purchases(\?.*)?$/],
  ['GET', /^\/api\/forecast(\?.*)?$/],
  ['GET', /^\/api\/subscriptions(\?.*)?$/],
  ['GET', /^\/api\/expenses(\?.*)?$/],
  ['POST', /^\/api\/expenses$/],
  ['GET', /^\/api\/incomes(\?.*)?$/],
  ['POST', /^\/api\/incomes$/],
  ['POST', /^\/api\/incomes\/owner$/],
  ['GET', /^\/api\/reminders$/],
  // Agenda, tarefas da casa e compras (sem apagar, sem desfazer e sem mexer nos avisos)
  ['GET', /^\/api\/agenda(\/finance)?(\?.*)?$/],
  ['POST', /^\/api\/agenda$/],
  ['PATCH', new RegExp(`^/api/agenda/${ID}$`)],
  ['POST', new RegExp(`^/api/agenda/${ID}/done$`)],
  ['GET', /^\/api\/chores(\/days)?(\?.*)?$/],
  ['POST', /^\/api\/chores$/],
  ['PATCH', new RegExp(`^/api/chores/${ID}$`)],
  ['POST', new RegExp(`^/api/chores/${ID}/done/\\d{4}-\\d{2}-\\d{2}$`)],
  ['GET', /^\/api\/shopping(\?.*)?$/],
  ['POST', /^\/api\/shopping$/],
  ['PATCH', new RegExp(`^/api/shopping/${ID}$`)],
  ['GET', /^\/api\/assistant\/me$/],
];

export function assistantAllowed(method: string, url: string) {
  return ALLOWED.some(([m, re]) => m === method && re.test(url));
}

export function actorOf(req: FastifyRequest): Actor {
  return { userId: req.user?.id ?? null, kind: req.apiKeyId ? 'assistant' : 'user' };
}
