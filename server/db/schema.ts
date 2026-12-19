import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  integer,
  bigserial,
  jsonb,
  primaryKey,
  uniqueIndex,
  index,
  bigint,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

const now = () => timestamp({ withTimezone: true }).notNull().defaultNow();

/** O casal: no máximo duas pessoas. Cada pessoa sempre pertence a um casal (sozinha até o convite ser aceito). */
export const couples = pgTable('couples', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull().default('Nosso cofrinho'),
  isDemo: boolean('is_demo').notNull().default(false),
  createdAt: now(),
});

export const users = pgTable(
  'users',
  {
    id: uuid().primaryKey().defaultRandom(),
    email: text().notNull(),
    passwordHash: text('password_hash').notNull(),
    displayName: text('display_name').notNull(),
    color: text().notNull().default('#a855f7'),
    theme: text().notNull().default('sistema'),
    /** Versão dos Termos/Política aceita pela pessoa (0 = ainda não aceitou). */
    termsVersion: integer('terms_version').notNull().default(0),
    termsAcceptedAt: timestamp('terms_accepted_at', { withTimezone: true }), // 'claro' | 'escuro' | 'sistema' (cada pessoa escolhe)
    avatarKey: text('avatar_key'),
    coupleId: uuid('couple_id')
      .notNull()
      .references(() => couples.id),
    isDemo: boolean('is_demo').notNull().default(false),
    version: integer().notNull().default(1),
    createdAt: now(),
    updatedAt: now(),
  },
  (t) => [uniqueIndex('users_email_lower_uq').on(sql`lower(${t.email})`), index('users_couple_idx').on(t.coupleId)],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    userAgent: text('user_agent'),
    createdAt: now(),
    lastSeenAt: now(),
    /** Último uso com o app desbloqueado. Parado há mais de alguns minutos = pede digital ou senha. */
    activeAt: timestamp('active_at', { withTimezone: true }),
    /** Desafio da digital (WebAuthn) em andamento, com validade curta. */
    challenge: text(),
    challengeExpiresAt: timestamp('challenge_expires_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('sessions_token_uq').on(t.tokenHash), index('sessions_user_idx').on(t.userId)],
);

export const coupleInvites = pgTable(
  'couple_invites',
  {
    id: uuid().primaryKey().defaultRandom(),
    coupleId: uuid('couple_id')
      .notNull()
      .references(() => couples.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: now(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    usedBy: uuid('used_by').references(() => users.id),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('couple_invites_token_uq').on(t.tokenHash)],
);

export const passwordResets = pgTable(
  'password_resets',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    createdAt: now(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('password_resets_token_uq').on(t.tokenHash)],
);

/** Histórico: só recebe novos registros. */
export const activityLog = pgTable(
  'activity_log',
  {
    id: bigserial({ mode: 'number' }).primaryKey(),
    coupleId: uuid('couple_id')
      .notNull()
      .references(() => couples.id),
    userId: uuid('user_id').references(() => users.id),
    actorKind: text('actor_kind').notNull().default('user'), // 'user' | 'assistant' | 'system'
    action: text().notNull(),
    entity: text().notNull(),
    entityId: text('entity_id'),
    data: jsonb(),
    createdAt: now(),
  },
  (t) => [index('activity_couple_created_idx').on(t.coupleId, t.createdAt)],
);

/** Pedidos já processados: o mesmo pedido repetido é executado uma vez só. */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text().notNull(),
    route: text().notNull(),
    statusCode: integer('status_code'),
    response: jsonb(),
    createdAt: now(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

/** E-mails enviados: único por (pessoa, tipo, referência), para nunca duplicar. */
export const emailLog = pgTable(
  'email_log',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    toEmail: text('to_email').notNull(),
    kind: text().notNull(),
    ref: text().notNull(),
    status: text().notNull().default('pending'), // pending | sent | failed
    attempts: integer().notNull().default(0),
    lastError: text('last_error'),
    createdAt: now(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('email_log_uq').on(t.toEmail, t.kind, t.ref)],
);

export const backups = pgTable(
  'backups',
  {
    id: uuid().primaryKey().defaultRandom(),
    day: text().notNull(), // AAAA-MM-DD no fuso de São Paulo
    dbKey: text('db_key'),
    dbBytes: bigint('db_bytes', { mode: 'number' }),
    filesCopied: integer('files_copied').notNull().default(0),
    status: text().notNull().default('running'), // running | ok | failed
    error: text(),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: now(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('backups_day_uq').on(t.day)],
);

/** Configurações geradas pelo próprio sistema (ex.: chaves das notificações), para não depender de variáveis. */
export const appSettings = pgTable('app_settings', {
  key: text().primaryKey(),
  value: text().notNull(),
  createdAt: now(),
});

/** Celulares/navegadores que aceitaram receber notificações. */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text().notNull(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    userAgent: text('user_agent'),
    createdAt: now(),
    lastOkAt: timestamp('last_ok_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('push_endpoint_uq').on(t.endpoint), index('push_user_idx').on(t.userId)],
);

/** Cada aviso (ex.: "conta X vence amanhã") só é enviado uma vez por pessoa, mesmo se o servidor reiniciar. */
export const notificationLog = pgTable(
  'notification_log',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text().notNull(),
    ref: text().notNull(),
    delivered: integer().notNull().default(0),
    createdAt: now(),
  },
  (t) => [uniqueIndex('notification_log_uq').on(t.userId, t.kind, t.ref)],
);

/** Digitais/biometria cadastradas (WebAuthn). Só a chave pública fica aqui; a digital nunca sai do celular. */
export const webauthnCredentials = pgTable(
  'webauthn_credentials',
  {
    id: text().primaryKey(), // ID da credencial (base64url)
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    publicKey: text('public_key').notNull(), // base64url
    counter: bigint({ mode: 'number' }).notNull().default(0),
    transports: text(),
    deviceName: text('device_name'),
    createdAt: now(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (t) => [index('webauthn_user_idx').on(t.userId)],
);
