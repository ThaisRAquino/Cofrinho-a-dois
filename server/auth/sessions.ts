import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from '../db/client';
import { sessions, users } from '../db/schema';
import { hashToken, newToken } from '../lib/tokens';

export const SESSION_COOKIE = 'cofrinho_sid';
export const SESSION_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
/** Renova a validade no máximo a cada 12h, para não escrever no banco a cada clique. */
const RENEW_AFTER_MS = 12 * 60 * 60 * 1000;

export type SessionUser = typeof users.$inferSelect;

export function setSessionCookie(reply: FastifyReply, token: string, secure: boolean) {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export async function createSession(db: Db, userId: string, userAgent?: string) {
  const token = newToken();
  const [row] = await db
    .insert(sessions)
    .values({
      userId,
      activeAt: new Date(),
      tokenHash: hashToken(token),
      userAgent: userAgent?.slice(0, 300),
      expiresAt: new Date(Date.now() + SESSION_DAYS * DAY),
    })
    .returning();
  return { token, session: row };
}

export async function findSession(db: Db, token: string) {
  const rows = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
    .limit(1);
  return rows[0] ?? null;
}

/** Sessão deslizante: quem usa o app não é deslogado. Retorna true se renovou. */
export async function touchSession(db: Db, sessionId: string, lastSeenAt: Date): Promise<boolean> {
  if (Date.now() - lastSeenAt.getTime() < RENEW_AFTER_MS) return false;
  await db
    .update(sessions)
    .set({ lastSeenAt: new Date(), expiresAt: new Date(Date.now() + SESSION_DAYS * DAY) })
    .where(eq(sessions.id, sessionId));
  return true;
}

export async function revokeSession(db: Db, sessionId: string, userId: string) {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}

export async function revokeAllSessions(db: Db, userId: string, exceptId?: string) {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(
      and(eq(sessions.userId, userId), isNull(sessions.revokedAt), exceptId ? sql`${sessions.id} <> ${exceptId}` : undefined),
    );
}

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
    sessionId: string | null;
    /** App bloqueado por tempo parado (precisa de digital ou senha). */
    locked: boolean;
    idempotencyKey?: string | null;
  }
}

/** Minutos sem usar o app até pedir digital/senha de novo. */
export const LOCK_AFTER_MS = 5 * 60 * 1000;

export function isLocked(activeAt: Date | null, now = Date.now()) {
  return !activeAt || now - activeAt.getTime() > LOCK_AFTER_MS;
}

/** Pessoa logada, mesmo com o app bloqueado (só para desbloquear/sair). */
export function requireSessionUser(req: FastifyRequest): SessionUser {
  if (!req.user) {
    const err: any = new Error('Sua sessão expirou. Entre de novo.');
    err.statusCode = 401;
    err.code = 'unauthorized';
    throw err;
  }
  return req.user;
}

/** Pessoa logada E com o app desbloqueado. Todas as rotas de dados usam esta. */
export function requireUser(req: FastifyRequest): SessionUser {
  const user = requireSessionUser(req);
  if (req.locked) {
    const err: any = new Error('O app está bloqueado. Use sua digital ou senha.');
    err.statusCode = 423;
    err.code = 'locked';
    throw err;
  }
  return user;
}

/** Marca uso do app (no máximo a cada 30 s, para não pesar no banco). */
export async function touchActive(db: Db, sessionId: string, activeAt: Date | null) {
  if (activeAt && Date.now() - activeAt.getTime() < 30_000) return;
  await db.update(sessions).set({ activeAt: new Date() }).where(eq(sessions.id, sessionId));
}

export async function lockSession(db: Db, sessionId: string) {
  await db.update(sessions).set({ activeAt: null }).where(eq(sessions.id, sessionId));
}

export async function unlockSession(db: Db, sessionId: string) {
  await db.update(sessions).set({ activeAt: new Date(), challenge: null, challengeExpiresAt: null }).where(eq(sessions.id, sessionId));
}
