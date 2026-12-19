import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { sessions, webauthnCredentials } from '../db/schema';
import { lockSession, requireSessionUser, requireUser, revokeSession, unlockSession, SESSION_COOKIE } from '../auth/sessions';
import { verifyPassword } from '../auth/password';
import { AppError, badRequest, notFound } from '../errors';
import { publicUser } from '../lib/view';

const MAX_WRONG = 5;
const CHALLENGE_MS = 5 * 60 * 1000;

/**
 * Bloqueio do app: depois de alguns minutos parado (ou ao abrir o app de novo), pede a digital do
 * celular ou a senha. A digital usa WebAuthn: o celular confere a digital e só manda uma assinatura;
 * nenhuma digital ou foto do dedo chega ao servidor.
 */
export async function lockRoutes(app: FastifyInstance) {
  const { db, env } = app.deps;
  const appOrigin = new URL(env.APP_URL).origin;
  const rpID = new URL(env.APP_URL).hostname;
  const wrong = new Map<string, number>();
  const strict = { config: { rateLimit: { max: env.NODE_ENV === 'test' ? 1000 : 20, timeWindow: '5 minutes' } } };

  const saveChallenge = (sessionId: string, challenge: string) =>
    db
      .update(sessions)
      .set({ challenge, challengeExpiresAt: new Date(Date.now() + CHALLENGE_MS) })
      .where(eq(sessions.id, sessionId));

  async function readAndClearChallenge(sessionId: string) {
    const [s] = await db.select().from(sessions).where(eq(sessions.id, sessionId));
    await db.update(sessions).set({ challenge: null, challengeExpiresAt: null }).where(eq(sessions.id, sessionId));
    if (!s?.challenge || !s.challengeExpiresAt || s.challengeExpiresAt.getTime() < Date.now()) return null;
    return s.challenge;
  }

  const creds = (userId: string) => db.select().from(webauthnCredentials).where(eq(webauthnCredentials.userId, userId));

  async function wrongAttempt(req: FastifyRequest, reply: any) {
    const n = (wrong.get(req.sessionId!) ?? 0) + 1;
    wrong.set(req.sessionId!, n);
    if (n >= MAX_WRONG) {
      wrong.delete(req.sessionId!);
      await revokeSession(db, req.sessionId!, req.user!.id);
      reply.clearCookie(SESSION_COOKIE, { path: '/' });
      throw new AppError(401, 'unauthorized', 'Muitas tentativas erradas. Por segurança, entre de novo com e-mail e senha.');
    }
  }

  app.get('/api/auth/lock/info', async (req) => {
    const user = requireSessionUser(req);
    const list = await creds(user.id);
    return { locked: req.locked, user: { id: user.id, displayName: user.displayName, color: user.color }, hasBiometric: list.length > 0 };
  });

  app.get('/api/auth/ping', async (req) => {
    requireUser(req);
    return { ok: true };
  });

  app.post('/api/auth/lock', async (req) => {
    requireSessionUser(req);
    await lockSession(db, req.sessionId!);
    return { ok: true };
  });

  app.post('/api/auth/lock/password', strict, async (req, reply) => {
    const user = requireSessionUser(req);
    const body = z.object({ password: z.string().min(1, 'Digite sua senha.').max(200) }).parse(req.body);
    if (!(await verifyPassword(user.passwordHash, body.password))) {
      await wrongAttempt(req, reply);
      throw new AppError(400, 'bad_password', 'Senha incorreta.');
    }
    wrong.delete(req.sessionId!);
    await unlockSession(db, req.sessionId!);
    return { ok: true, user: publicUser(user) };
  });

  // ---- Digital: desbloquear ----
  app.post('/api/auth/lock/biometric/options', strict, async (req) => {
    const user = requireSessionUser(req);
    const list = await creds(user.id);
    if (list.length === 0) throw notFound('Nenhuma digital cadastrada neste usuário.');
    const options = await generateAuthenticationOptions({
      rpID,
      userVerification: 'required',
      allowCredentials: list.map((c) => ({ id: c.id, transports: c.transports ? JSON.parse(c.transports) : undefined })),
    });
    await saveChallenge(req.sessionId!, options.challenge);
    return options;
  });

  app.post('/api/auth/lock/biometric/verify', strict, async (req, reply) => {
    const user = requireSessionUser(req);
    const response = req.body as any;
    const expectedChallenge = await readAndClearChallenge(req.sessionId!);
    if (!expectedChallenge) throw badRequest('Demorou demais. Tente de novo.');
    const [cred] = await db
      .select()
      .from(webauthnCredentials)
      .where(and(eq(webauthnCredentials.id, String(response?.id ?? '')), eq(webauthnCredentials.userId, user.id)));
    if (!cred) {
      await wrongAttempt(req, reply);
      throw badRequest('Digital não reconhecida neste aparelho. Use a senha.');
    }
    let ok = false;
    let newCounter = cred.counter;
    try {
      const v = await verifyAuthenticationResponse({
        response,
        expectedChallenge,
        expectedOrigin: appOrigin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: {
          id: cred.id,
          publicKey: isoBase64URL.toBuffer(cred.publicKey),
          counter: cred.counter,
          transports: cred.transports ? JSON.parse(cred.transports) : undefined,
        },
      });
      ok = v.verified;
      newCounter = v.authenticationInfo.newCounter;
    } catch {
      ok = false;
    }
    if (!ok) {
      await wrongAttempt(req, reply);
      throw badRequest('Não consegui confirmar a digital. Tente de novo ou use a senha.');
    }
    wrong.delete(req.sessionId!);
    await db
      .update(webauthnCredentials)
      .set({ counter: newCounter, lastUsedAt: new Date() })
      .where(eq(webauthnCredentials.id, cred.id));
    await unlockSession(db, req.sessionId!);
    return { ok: true };
  });

  // ---- Digital: cadastrar / listar / remover (com o app desbloqueado) ----
  app.get('/api/auth/biometric', async (req) => {
    const user = requireUser(req);
    const list = await creds(user.id);
    return { items: list.map((c) => ({ id: c.id, deviceName: c.deviceName, createdAt: c.createdAt, lastUsedAt: c.lastUsedAt })) };
  });

  app.post('/api/auth/biometric/register/options', strict, async (req) => {
    const user = requireUser(req);
    const list = await creds(user.id);
    const options = await generateRegistrationOptions({
      rpName: 'Cofrinho a Dois',
      rpID,
      userName: user.email,
      userDisplayName: user.displayName,
      userID: new TextEncoder().encode(user.id),
      attestationType: 'none',
      excludeCredentials: list.map((c) => ({ id: c.id })),
      // Chave presa a este aparelho (não-descoberta): o Android usa a digital/bloqueio de tela do próprio celular,
      // sem guardar no Gerenciador de Senhas do Google (que pede o PIN do Google).
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged', requireResidentKey: false },
      preferredAuthenticatorType: 'localDevice',
    });
    await saveChallenge(req.sessionId!, options.challenge);
    return options;
  });

  app.post('/api/auth/biometric/register/verify', strict, async (req) => {
    const user = requireUser(req);
    const body = z.object({ response: z.any(), deviceName: z.string().max(60).optional() }).parse(req.body);
    const expectedChallenge = await readAndClearChallenge(req.sessionId!);
    if (!expectedChallenge) throw badRequest('Demorou demais. Tente de novo.');
    let v;
    try {
      v = await verifyRegistrationResponse({
        response: body.response,
        expectedChallenge,
        expectedOrigin: appOrigin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
    } catch {
      throw badRequest('Não consegui cadastrar a digital. Tente de novo.');
    }
    if (!v.verified) throw badRequest('Não consegui cadastrar a digital. Tente de novo.');
    const c = v.registrationInfo.credential;
    await db
      .insert(webauthnCredentials)
      .values({
        id: c.id,
        userId: user.id,
        publicKey: isoBase64URL.fromBuffer(c.publicKey),
        counter: c.counter,
        transports: c.transports ? JSON.stringify(c.transports) : null,
        deviceName: body.deviceName ?? null,
      })
      .onConflictDoNothing();
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/auth/biometric/:id', async (req) => {
    const user = requireUser(req);
    await db.delete(webauthnCredentials).where(and(eq(webauthnCredentials.id, req.params.id), eq(webauthnCredentials.userId, user.id)));
    return { ok: true };
  });
}
