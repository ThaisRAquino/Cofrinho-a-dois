import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, count, desc, eq, gt, isNull, lt, or } from 'drizzle-orm';
import { activityLog, coupleInvites, users } from '../db/schema';
import { requireUser } from '../auth/sessions';
import { badRequest, conflict } from '../errors';
import { hashToken, newToken } from '../lib/tokens';
import { logActivity } from '../lib/activity';
import { publicUser, selfUser } from '../lib/view';
import { findValidInvite } from './auth';

export const INVITE_DAYS = 7;

export async function coupleRoutes(app: FastifyInstance) {
  const { db, env, hub } = app.deps;

  /** Gera um link de convite (uso único, 7 dias). Gerar outro cancela o anterior. */
  app.post('/api/couple/invites', async (req) => {
    const user = requireUser(req);
    const [{ n }] = await db.select({ n: count() }).from(users).where(eq(users.coupleId, user.coupleId));
    if (n >= 2) throw conflict('couple_full', 'Vocês dois já estão conectados.');
    await db
      .update(coupleInvites)
      .set({ revokedAt: new Date() })
      .where(and(eq(coupleInvites.coupleId, user.coupleId), isNull(coupleInvites.usedAt), isNull(coupleInvites.revokedAt)));
    const token = newToken(18);
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000);
    await db.insert(coupleInvites).values({ coupleId: user.coupleId, tokenHash: hashToken(token), createdBy: user.id, expiresAt });
    await logActivity(db, user.coupleId, { userId: user.id, kind: 'user' }, 'invite.created', 'couple', user.coupleId);
    return { url: `${env.APP_URL}/convite/${token}`, code: token, expiresAt };
  });

  app.get('/api/couple/invites/active', async (req) => {
    const user = requireUser(req);
    const [inv] = await db
      .select({ expiresAt: coupleInvites.expiresAt })
      .from(coupleInvites)
      .where(
        and(
          eq(coupleInvites.coupleId, user.coupleId),
          isNull(coupleInvites.usedAt),
          isNull(coupleInvites.revokedAt),
          gt(coupleInvites.expiresAt, new Date()),
        ),
      );
    return { active: !!inv, expiresAt: inv?.expiresAt ?? null };
  });

  app.delete('/api/couple/invites', async (req) => {
    const user = requireUser(req);
    await db
      .update(coupleInvites)
      .set({ revokedAt: new Date() })
      .where(and(eq(coupleInvites.coupleId, user.coupleId), isNull(coupleInvites.usedAt), isNull(coupleInvites.revokedAt)));
    return { ok: true };
  });

  /** Página pública do convite: mostra só o primeiro nome de quem convidou. */
  app.get<{ Params: { token: string } }>('/api/invites/:token', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const invite = await findValidInvite(app, req.params.token);
    if (!invite) return { valid: false };
    const [inviter] = await db.select().from(users).where(eq(users.id, invite.createdBy));
    return { valid: true, inviterName: inviter?.displayName.split(' ')[0] ?? '', expiresAt: invite.expiresAt };
  });

  /** Quem já tem conta (e está sozinho) aceita o convite e entra no casal. */
  app.post<{ Params: { token: string } }>('/api/invites/:token/accept', async (req) => {
    const user = requireUser(req);
    const invite = await findValidInvite(app, req.params.token);
    if (!invite) throw badRequest('Esse convite não vale mais. Peça um link novo.');
    if (invite.coupleId === user.coupleId) throw badRequest('Esse convite é seu mesmo. Mande o link para a outra pessoa.');
    const [{ n }] = await db.select({ n: count() }).from(users).where(eq(users.coupleId, user.coupleId));
    if (n > 1) throw conflict('already_paired', 'Você já está conectada(o) a outra pessoa.');
    const updated = await db.transaction(async (tx) => {
      const used = await tx
        .update(coupleInvites)
        .set({ usedAt: new Date(), usedBy: user.id })
        .where(and(eq(coupleInvites.id, invite.id), isNull(coupleInvites.usedAt)))
        .returning();
      if (used.length === 0) throw badRequest('Esse convite acabou de ser usado.');
      const [u] = await tx
        .update(users)
        .set({ coupleId: invite.coupleId, version: user.version + 1, updatedAt: new Date() })
        .where(eq(users.id, user.id))
        .returning();
      return u;
    });
    await logActivity(db, updated.coupleId, { userId: user.id, kind: 'user' }, 'couple.joined', 'user', user.id);
    hub.publish(updated.coupleId, { type: 'couple.joined', by: user.id, data: publicUser(updated) });
    hub.disconnectUser(user.id);
    return { user: selfUser(updated) };
  });

  app.get('/api/activity', async (req) => {
    const user = requireUser(req);
    const q = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), before: z.coerce.number().int().positive().optional(), actor: z.enum(['assistant', 'user']).optional() }).parse(req.query);
    const rows = await db
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.coupleId, user.coupleId), or(isNull(activityLog.onlyUserId), eq(activityLog.onlyUserId, user.id)), q.before ? lt(activityLog.id, q.before) : undefined, q.actor ? eq(activityLog.actorKind, q.actor) : undefined))
      .orderBy(desc(activityLog.createdAt), desc(activityLog.id))
      .limit(q.limit);
    return {
      items: rows.map((r) => ({
        id: r.id,
        userId: r.userId,
        actorKind: r.actorKind,
        action: r.action,
        entity: r.entity,
        entityId: r.entityId,
        data: r.data,
        createdAt: r.createdAt,
      })),
    };
  });
}
