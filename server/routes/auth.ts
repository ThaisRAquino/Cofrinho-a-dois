import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, count, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { couples, coupleInvites, passwordResets, sessions, users } from '../db/schema';
import { PASSWORD_MIN, dummyVerify, hashPassword, verifyPassword } from '../auth/password';
import {
  SESSION_COOKIE,
  createSession,
  requireUser,
  revokeAllSessions,
  revokeSession,
  setSessionCookie,
} from '../auth/sessions';
import { hashToken, newToken, safeEqual } from '../lib/tokens';
import { AppError, badRequest, conflict, forbidden } from '../errors';
import { logActivity } from '../lib/activity';
import { securityAlert } from '../lib/push';
import { TERMS_VERSION } from '../lib/terms';

function aparelho(ua?: string) {
  const u = ua ?? '';
  const so = /iPhone|iPad/.test(u) ? 'iPhone/iPad' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows' : /Mac/.test(u) ? 'Mac' : 'outro aparelho';
  const nav = /Edg\//.test(u) ? 'Edge' : /Chrome\//.test(u) ? 'Chrome' : /Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : 'navegador';
  return `${nav} no ${so}`;
}
import { selfUser, publicUser } from '../lib/view';
import { escapeHtml, layout } from '../lib/email';

export const DEFAULT_COLORS = { first: '#a855f7', second: '#3b82f6' };

const email = z
  .string({ error: 'Informe o e-mail.' })
  .trim()
  .toLowerCase()
  .email('E-mail inválido.')
  .max(200);
const password = z
  .string({ error: 'Informe a senha.' })
  .min(PASSWORD_MIN, `A senha precisa ter pelo menos ${PASSWORD_MIN} caracteres.`)
  .max(200, 'Senha longa demais.');
const displayName = z.string().trim().min(1, 'Informe seu nome.').max(40, 'Nome com até 40 letras.');

/** Bloqueio depois de 5 senhas erradas seguidas para o mesmo e-mail. */
const LOCK_FAILS = 5;
const LOCK_MS = 5 * 60 * 1000;
const failures = new Map<string, { fails: number; until: number }>();

function checkLock(emailAddr: string) {
  const f = failures.get(emailAddr);
  if (f && f.until > Date.now()) {
    const min = Math.ceil((f.until - Date.now()) / 60000);
    throw new AppError(429, 'locked', `Muitas senhas erradas. Tente de novo em ${min} minuto${min > 1 ? 's' : ''}.`);
  }
}
function registerFail(emailAddr: string) {
  const f = failures.get(emailAddr) ?? { fails: 0, until: 0 };
  f.fails += 1;
  if (f.fails >= LOCK_FAILS) {
    f.until = Date.now() + LOCK_MS;
    f.fails = 0;
  }
  failures.set(emailAddr, f);
}
export function _resetLoginFailures() {
  failures.clear();
}

export async function findValidInvite(app: FastifyInstance, token: string) {
  const { db } = app.deps;
  const [invite] = await db
    .select()
    .from(coupleInvites)
    .where(
      and(
        eq(coupleInvites.tokenHash, hashToken(token)),
        isNull(coupleInvites.usedAt),
        isNull(coupleInvites.revokedAt),
        gt(coupleInvites.expiresAt, new Date()),
      ),
    );
  if (!invite) return null;
  const [{ n }] = await db.select({ n: count() }).from(users).where(eq(users.coupleId, invite.coupleId));
  if (n >= 2) return null;
  return invite;
}

export async function authRoutes(app: FastifyInstance) {
  const { db, env, mailer, hub, pusher } = app.deps;
  /** Aviso de segurança no celular + e-mail, sem atrasar a resposta. */
  const alert = (userId: string, kind: string, ref: string, title: string, body: string) => {
    void securityAlert({ db, pusher, mailer, appUrl: env.APP_URL, log: (e) => app.log.error(e, 'falha no aviso de segurança') }, userId, kind, ref, title, body);
  };
  const quando = () => new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
  const secure = env.NODE_ENV === 'production';
  const authLimit = { config: { rateLimit: { max: env.NODE_ENV === 'test' ? 10_000 : 10, timeWindow: '1 minute' } } };

  app.get('/api/setup-status', async () => {
    const [{ n }] = await db.select({ n: count() }).from(users).where(eq(users.isDemo, false));
    return { needsSetup: n === 0 };
  });

  app.post('/api/auth/register', authLimit, async (req, reply) => {
    const body = z
      .object({
        email,
        password,
        displayName,
        setupCode: z.string().optional(),
        inviteToken: z.string().optional(),
        acceptTerms: z.literal(true, { error: 'Para criar a conta, aceite os Termos de uso e a Política de privacidade.' }),
      })
      .parse(req.body);

    const passwordHash = await hashPassword(body.password);

    const result = await db.transaction(async (tx) => {
      // trava simples para duas pessoas não criarem a primeira conta ao mesmo tempo
      await tx.execute(sql`select pg_advisory_xact_lock(4242)`);
      const [exists] = await tx.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${body.email}`);
      if (exists) throw conflict('email_taken', 'Já existe uma conta com esse e-mail. Tente entrar ou recuperar a senha.');

      if (body.inviteToken) {
        const invite = await findValidInvite(app, body.inviteToken);
        if (!invite) throw badRequest('Esse convite não vale mais. Peça um link novo.');
        const [user] = await tx
          .insert(users)
          .values({
            email: body.email,
            passwordHash,
            displayName: body.displayName,
            color: DEFAULT_COLORS.second,
            termsVersion: TERMS_VERSION,
            termsAcceptedAt: new Date(),
            coupleId: invite.coupleId,
          })
          .returning();
        const used = await tx
          .update(coupleInvites)
          .set({ usedAt: new Date(), usedBy: user.id })
          .where(and(eq(coupleInvites.id, invite.id), isNull(coupleInvites.usedAt)))
          .returning();
        if (used.length === 0) throw badRequest('Esse convite acabou de ser usado. Peça um link novo.');
        return { user, joined: true };
      }

      const [{ n }] = await tx.select({ n: count() }).from(users).where(eq(users.isDemo, false));
      if (n > 0) throw forbidden('O cadastro é feito só pelo link de convite.');
      if (!env.SETUP_CODE || !body.setupCode || !safeEqual(body.setupCode, env.SETUP_CODE)) {
        throw forbidden('Código de criação inválido.');
      }
      const [couple] = await tx.insert(couples).values({}).returning();
      const [user] = await tx
        .insert(users)
        .values({
          email: body.email,
          passwordHash,
          displayName: body.displayName,
          color: DEFAULT_COLORS.first,
          termsVersion: TERMS_VERSION,
          termsAcceptedAt: new Date(),
          coupleId: couple.id,
        })
        .returning();
      return { user, joined: false };
    });

    const { user, joined } = result;
    await logActivity(db, user.coupleId, { userId: user.id, kind: 'user' }, joined ? 'couple.joined' : 'account.created', 'user', user.id);
    if (joined) hub.publish(user.coupleId, { type: 'couple.joined', by: user.id, data: publicUser(user) });

    const { token } = await createSession(db, user.id, req.headers['user-agent']);
    setSessionCookie(reply, token, secure);
    return reply.code(201).send({ user: selfUser(user) });
  });

  app.post('/api/auth/login', authLimit, async (req, reply) => {
    const body = z.object({ email, password: z.string().min(1, 'Informe a senha.').max(200) }).parse(req.body);
    checkLock(body.email);
    const [user] = await db.select().from(users).where(sql`lower(${users.email}) = ${body.email}`);
    const ok = user ? await verifyPassword(user.passwordHash, body.password) : await dummyVerify(body.password);
    if (!user || !ok) {
      registerFail(body.email);
      throw new AppError(401, 'bad_credentials', 'E-mail ou senha incorretos.');
    }
    failures.delete(body.email);
    const { token, session } = await createSession(db, user.id, req.headers['user-agent']);
    setSessionCookie(reply, token, secure);
    alert(user.id, 'security.login', session.id, 'Novo acesso à sua conta', `Alguém entrou na sua conta em ${quando()} (${aparelho(req.headers['user-agent'])}).`);
    return { user: selfUser(user) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    if (req.user && req.sessionId) await revokeSession(db, req.sessionId, req.user.id);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => {
    const user = requireUser(req);
    const members = await db.select().from(users).where(eq(users.coupleId, user.coupleId));
    const partner = members.find((m) => m.id !== user.id) ?? null;
    return { user: selfUser(user), partner: partner ? publicUser(partner) : null };
  });

  app.post('/api/auth/forgot', authLimit, async (req) => {
    const body = z.object({ email }).parse(req.body);
    const [user] = await db.select().from(users).where(sql`lower(${users.email}) = ${body.email}`);
    // Mesma resposta exista ou não a conta, para não revelar quem tem cadastro.
    if (user && !user.isDemo) {
      const token = newToken();
      await db.insert(passwordResets).values({
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      });
      const link = `${env.APP_URL}/redefinir-senha?token=${token}`;
      try {
        await mailer.send({
          to: user.email,
          toName: user.displayName,
          subject: 'Redefinir sua senha do Cofrinho a Dois',
          text: `Oi, ${user.displayName}! Para criar uma senha nova, abra este link (vale 30 minutos): ${link}\nSe não foi você, ignore este e-mail.`,
          html: layout(
            'Redefinir senha',
            `<p>Oi, ${escapeHtml(user.displayName)}!</p><p>Toque no botão para criar uma senha nova. O link vale por 30 minutos.</p>
<p><a href="${link}" style="display:inline-block;background:#9333ea;color:#fff;padding:12px 20px;border-radius:12px;text-decoration:none;font-weight:bold">Criar senha nova</a></p>
<p style="font-size:13px;color:#6b7280">Se não foi você que pediu, é só ignorar.</p>`,
          ),
        });
      } catch (e) {
        req.log.error(e, 'falha ao enviar e-mail de recuperação');
      }
    }
    return { ok: true, message: 'Se esse e-mail tiver conta, enviamos um link para criar uma senha nova.' };
  });

  app.post('/api/auth/reset', authLimit, async (req, reply) => {
    const body = z.object({ token: z.string().min(10), password }).parse(req.body);
    const [reset] = await db
      .select()
      .from(passwordResets)
      .where(
        and(eq(passwordResets.tokenHash, hashToken(body.token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date())),
      );
    if (!reset) throw badRequest('Esse link expirou ou já foi usado. Peça um novo.');
    const used = await db
      .update(passwordResets)
      .set({ usedAt: new Date() })
      .where(and(eq(passwordResets.id, reset.id), isNull(passwordResets.usedAt)))
      .returning();
    if (used.length === 0) throw badRequest('Esse link já foi usado. Peça um novo.');
    const [user] = await db
      .update(users)
      .set({ passwordHash: await hashPassword(body.password), updatedAt: new Date() })
      .where(eq(users.id, reset.userId))
      .returning();
    await revokeAllSessions(db, user.id);
    await logActivity(db, user.coupleId, { userId: user.id, kind: 'user' }, 'password.reset', 'user', user.id);
    alert(user.id, 'security.password_reset', reset.id, 'Sua senha foi redefinida', `A senha da sua conta foi trocada pelo link de recuperação em ${quando()}.`);
    const { token } = await createSession(db, user.id, req.headers['user-agent']);
    setSessionCookie(reply, token, secure);
    return { user: selfUser(user) };
  });

  app.post('/api/auth/change-password', authLimit, async (req) => {
    const user = requireUser(req);
    const body = z.object({ current: z.string().min(1, 'Informe a senha atual.'), password }).parse(req.body);
    if (!(await verifyPassword(user.passwordHash, body.current))) {
      throw new AppError(400, 'bad_password', 'A senha atual não confere.');
    }
    await db.update(users).set({ passwordHash: await hashPassword(body.password), updatedAt: new Date() }).where(eq(users.id, user.id));
    await revokeAllSessions(db, user.id, req.sessionId ?? undefined);
    await logActivity(db, user.coupleId, { userId: user.id, kind: 'user' }, 'password.changed', 'user', user.id);
    alert(user.id, 'security.password_changed', String(Date.now()), 'Sua senha foi trocada', `A senha da sua conta foi trocada em ${quando()}. Os outros aparelhos foram desconectados.`);
    return { ok: true };
  });

  app.get('/api/auth/sessions', async (req) => {
    const user = requireUser(req);
    const rows = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, user.id), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
      .orderBy(desc(sessions.lastSeenAt));
    return {
      sessions: rows.map((s) => ({
        id: s.id,
        userAgent: s.userAgent,
        createdAt: s.createdAt,
        lastSeenAt: s.lastSeenAt,
        current: s.id === req.sessionId,
      })),
    };
  });

  app.delete<{ Params: { id: string } }>('/api/auth/sessions/:id', async (req) => {
    const user = requireUser(req);
    const id = z.string().uuid().parse(req.params.id);
    await revokeSession(db, id, user.id);
    return { ok: true };
  });
}
