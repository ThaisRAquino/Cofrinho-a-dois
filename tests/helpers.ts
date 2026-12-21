import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { buildApp } from '../server/app';
import { createDb } from '../server/db/client';
import { runMigrations } from '../server/db/migrate';
import { loadEnv } from '../server/env';
import { localStorage } from '../server/lib/storage';
import { memoryMailer } from '../server/lib/email';
import { RealtimeHub } from '../server/realtime';
import { _resetLoginFailures } from '../server/routes/auth';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://cofrinho:cofrinho@localhost:5432/cofrinho_test';
export const APP_URL = 'http://localhost:5173';

export async function setup() {
  const env = loadEnv({ DATABASE_URL: TEST_DB, NODE_ENV: 'test', APP_URL, SETUP_CODE: 'codigo-teste' });
  const { db, client } = createDb(TEST_DB);
  await runMigrations(db);
  const root = await mkdtemp(join(tmpdir(), 'cofrinho-test-'));
  const storage = localStorage(join(root, 'uploads'));
  const backups = localStorage(join(root, 'backups'));
  const mailer = memoryMailer(false);
  const hub = new RealtimeHub();
  const app = await buildApp({ env, db, storage, mailer, hub, backups });
  await app.ready();
  return { app, db, client, env, storage, backups, mailer, hub };
}

export type Ctx = Awaited<ReturnType<typeof setup>>;

export async function reset(ctx: Ctx) {
  _resetLoginFailures();
  ctx.mailer.sent.length = 0;
  await ctx.db.execute(
    sql`truncate table coins, chibi_items, shopping_items, shopping_trips, event_days, events, chore_done, chores, subscription_months, subscriptions, api_keys, goal_marks, goal_comments, goals, expenses, card_invoices, purchases, cards, incomes, attachments, bill_months, bills, reminders, notification_log, push_subscriptions, webauthn_credentials, activity_log, idempotency_keys, email_log, backups, password_resets, couple_invites, sessions, users, couples restart identity cascade`,
  );
}

/** Cliente de teste que guarda o cookie como um navegador. */
export function browser(ctx: Ctx) {
  let cookie = '';
  async function req(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await ctx.app.inject({
      method: method as any,
      url,
      payload: body as any,
      headers: { ...(cookie ? { cookie } : {}), ...headers },
    });
    const set = res.headers['set-cookie'];
    const list = Array.isArray(set) ? set : set ? [set] : [];
    for (const c of list) if (c.startsWith('cofrinho_sid=')) cookie = c.split(';')[0];
    return res;
  }
  return {
    get: (u: string) => req('GET', u),
    post: (u: string, b?: unknown, h?: Record<string, string>) => req('POST', u, b ?? {}, h),
    patch: (u: string, b?: unknown, h?: Record<string, string>) => req('PATCH', u, b ?? {}, h),
    put: (u: string, b?: unknown, h?: Record<string, string>) => req('PUT', u, b ?? {}, h),
    del: (u: string) => req('DELETE', u),
    get cookie() {
      return cookie;
    },
    set cookie(v: string) {
      cookie = v;
    },
  };
}

export const PESSOA1 = { acceptTerms: true, email: 'pessoa1@example.com', password: 'senha-forte-123', displayName: 'Ana' };
export const PESSOA2 = { acceptTerms: true, email: 'pessoa2@example.com', password: 'outra-senha-456', displayName: 'Bia' };

/** Cria o casal completo: pessoa 1 (primeira conta) + pessoa 2 (via convite). */
export async function createCouple(ctx: Ctx) {
  const a = browser(ctx);
  const r1 = await a.post('/api/auth/register', { ...PESSOA1, setupCode: 'codigo-teste' });
  if (r1.statusCode !== 201) throw new Error(r1.body);
  const inv = await a.post('/api/couple/invites');
  const token = inv.json().code as string;
  const b = browser(ctx);
  const r2 = await b.post('/api/auth/register', { ...PESSOA2, inviteToken: token });
  if (r2.statusCode !== 201) throw new Error(r2.body);
  return { a, b, userA: r1.json().user, userB: r2.json().user };
}
