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
  /** Chibizinhos: arquivo com os desenhos (guardado no armazenamento, nunca no código) e quem é o primeiro deles. */
  chibiKey: text('chibi_key'),
  chibiFirst: uuid('chibi_first'),
  /** Moedinhas que cada coisa rende. */
  coinDaily: integer('coin_daily').notNull().default(5),
  coinWeekly: integer('coin_weekly').notNull().default(15),
  coinEvent: integer('coin_event').notNull().default(10),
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
    /** Horas do dia em que a pessoa é avisada das tarefas que faltam (vazio = desligado). */
    choreNotifyHours: text('chore_notify_hours').notNull().default('9,14,20'),
    /** Horário de silêncio (horas de São Paulo): nada toca nele. Iguais = sem silêncio. */
    quietFrom: integer('quiet_from').notNull().default(22),
    quietTo: integer('quiet_to').notNull().default(7),
    /** Resumo da manhã: hora (vazio = desligado) e por onde chega ('celular' | 'email' | 'ambos'). */
    morningHour: integer('morning_hour'),
    morningBy: text('morning_by').notNull().default('celular'),
    /** O que o chibizinho está usando: { lugar: item }. */
    chibiLook: jsonb('chibi_look').$type<Record<string, string>>().notNull().default({}),
    chibiMotion: boolean('chibi_motion').notNull().default(true),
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
    /** Se preenchido, só essa pessoa vê no histórico (itens individuais). */
    onlyUserId: uuid('only_user_id'),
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

/**
 * Contas fixas (modelo). Cada mês vira um registro em bill_months.
 * Individual por padrão; "shared" = do casal (os dois veem e podem pagar).
 */
export const bills = pgTable(
  'bills',
  {
    id: uuid().primaryKey().defaultRandom(),
    coupleId: uuid('couple_id')
      .notNull()
      .references(() => couples.id),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    createdBy: uuid('created_by').references(() => users.id),
    name: text().notNull(),
    amountCents: integer('amount_cents').notNull(),
    dueDay: integer('due_day').notNull(), // 1..31
    category: text().notNull().default('outros'),
    paymentMethod: text('payment_method').notNull().default('boleto'),
    shared: boolean().notNull().default(false),
    remindDaysBefore: integer('remind_days_before').notNull().default(2),
    /** Esta conta é a fatura/carnê de um cartão: pagar um dá baixa no outro e o valor não conta em dobro. */
    cardId: uuid('card_id'),
    startMonth: text('start_month').notNull(), // AAAA-MM
    endMonth: text('end_month'), // AAAA-MM (opcional)
    notes: text(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    version: integer().notNull().default(1),
    createdAt: now(),
    updatedAt: now(),
  },
  (t) => [index('bills_couple_idx').on(t.coupleId)],
);

export const billMonths = pgTable(
  'bill_months',
  {
    id: uuid().primaryKey().defaultRandom(),
    billId: uuid('bill_id')
      .notNull()
      .references(() => bills.id),
    month: text().notNull(), // AAAA-MM
    amountCents: integer('amount_cents').notNull(),
    dueDate: text('due_date').notNull(), // AAAA-MM-DD
    paidAt: text('paid_at'), // AAAA-MM-DD
    paidBy: uuid('paid_by').references(() => users.id),
    paidAmountCents: integer('paid_amount_cents'),
    /** Valor digitado à mão. Conta de cartão sem isso segue a fatura lançada sozinha. */
    manualAmount: boolean('manual_amount').notNull().default(false),
    version: integer().notNull().default(1),
    createdAt: now(),
    updatedAt: now(),
  },
  (t) => [uniqueIndex('bill_months_uq').on(t.billId, t.month)],
);

/** Comprovantes, notinhas e fotos. O arquivo fica no bucket; aqui só a referência. */
export const attachments = pgTable(
  'attachments',
  {
    id: uuid().primaryKey().defaultRandom(),
    coupleId: uuid('couple_id')
      .notNull()
      .references(() => couples.id),
    uploadedBy: uuid('uploaded_by')
      .notNull()
      .references(() => users.id),
    kind: text().notNull(), // 'bill_month' | 'expense' | 'invoice' | 'income'
    refId: uuid('ref_id').notNull(),
    storageKey: text('storage_key').notNull(),
    contentType: text('content_type').notNull(),
    size: integer().notNull(),
    name: text(),
    createdAt: now(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('attachments_ref_idx').on(t.kind, t.refId)],
);

/** Lembretes que a pessoa programa (ex.: todo dia 5 e 20: "guardar dinheiro"). */
export const reminders = pgTable(
  'reminders',
  {
    id: uuid().primaryKey().defaultRandom(),
    coupleId: uuid('couple_id')
      .notNull()
      .references(() => couples.id),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    title: text().notNull(),
    message: text(),
    days: text().notNull(), // "5,20"
    hour: integer().notNull().default(9),
    shared: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    version: integer().notNull().default(1),
    createdAt: now(),
    updatedAt: now(),
  },
  (t) => [index('reminders_couple_idx').on(t.coupleId)],
);

/** Metas no estilo "desafio dos quadradinhos": cada quadradinho marcado = valor guardado. */
export const goals = pgTable(
  'goals',
  {
    id: uuid().primaryKey().defaultRandom(),
    coupleId: uuid('couple_id')
      .notNull()
      .references(() => couples.id),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    name: text().notNull(),
    emoji: text().notNull().default('🪙'),
    targetCents: integer('target_cents').notNull(),
    squares: integer().notNull(),
    mode: text().notNull().default('igual'), // 'igual' | 'crescente'
    deadline: text(), // AAAA-MM (opcional)
    shared: boolean().notNull().default(true),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    version: integer().notNull().default(1),
    createdAt: now(),
    updatedAt: now(),
  },
  (t) => [index('goals_couple_idx').on(t.coupleId)],
);

export const goalMarks = pgTable(
  'goal_marks',
  {
    goalId: uuid('goal_id')
      .notNull()
      .references(() => goals.id),
    index: integer().notNull(),
    markedBy: uuid('marked_by')
      .notNull()
      .references(() => users.id),
    markedAt: now(),
  },
  (t) => [primaryKey({ columns: [t.goalId, t.index] })],
);

export const goalComments = pgTable(
  'goal_comments',
  {
    id: uuid().primaryKey().defaultRandom(),
    goalId: uuid('goal_id')
      .notNull()
      .references(() => goals.id),
    userId: uuid('user_id').references(() => users.id),
    actorKind: text('actor_kind').notNull().default('user'),
    text: text().notNull(),
    createdAt: now(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('goal_comments_goal_idx').on(t.goalId)],
);

/** Cartões de crédito: fechamento e vencimento da fatura. */
export const cards = pgTable(
  'cards',
  {
    id: uuid().primaryKey().defaultRandom(),
    coupleId: uuid('couple_id')
      .notNull()
      .references(() => couples.id),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    name: text().notNull(),
    kind: text().notNull().default('cartao'), // 'cartao' | 'carne' (boleto/carnê) | 'terceiro' (cartão de outra pessoa)
    closingDay: integer('closing_day').notNull(),
    dueDay: integer('due_day').notNull(),
    limitCents: integer('limit_cents'),
    shared: boolean().notNull().default(false),
    remindDaysBefore: integer('remind_days_before').notNull().default(3),
    /** Cartão com fechamento cadastrado: avisa antes de fechar para atualizar a conta em Contas. */
    notifyClosing: boolean('notify_closing').notNull().default(false),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    version: integer().notNull().default(1),
    createdAt: now(),
    updatedAt: now(),
  },
  (t) => [index('cards_couple_idx').on(t.coupleId)],
);

/**
 * Compras no cartão (à vista = 1 parcela). É a ÚNICA forma de um gasto no crédito entrar nos totais:
 * ele conta pela fatura, mês a mês, nunca em dobro.
 */
export const purchases = pgTable(
  'purchases',
  {
    id: uuid().primaryKey().defaultRandom(),
    coupleId: uuid('couple_id')
      .notNull()
      .references(() => couples.id),
    cardId: uuid('card_id')
      .notNull()
      .references(() => cards.id),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    description: text().notNull(),
    totalCents: integer('total_cents').notNull(),
    installments: integer().notNull(),
    firstMonth: text('first_month').notNull(), // fatura (AAAA-MM) da 1ª parcela
    /** Parcelas do fim adiantadas/quitadas (não caem mais nas faturas futuras). */
    prepaid: integer().notNull().default(0),
    category: text().notNull().default('outros'),
    purchaseDate: text('purchase_date'), // AAAA-MM-DD
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    version: integer().notNull().default(1),
    createdAt: now(),
    updatedAt: now(),
  },
  (t) => [index('purchases_card_idx').on(t.cardId)],
);

export const cardInvoices = pgTable(
  'card_invoices',
  {
    id: uuid().primaryKey().defaultRandom(),
    cardId: uuid('card_id')
      .notNull()
      .references(() => cards.id),
    month: text().notNull(),
    paidAt: text('paid_at'),
    paidBy: uuid('paid_by').references(() => users.id),
    paidAmountCents: integer('paid_amount_cents'),
    createdAt: now(),
  },
  (t) => [uniqueIndex('card_invoices_uq').on(t.cardId, t.month)],
);

/** Gastos do dia a dia. No crédito, aponta para a compra no cartão (purchaseId) e conta só pela fatura. */
export const expenses = pgTable(
  'expenses',
  {
    id: uuid().primaryKey().defaultRandom(),
    coupleId: uuid('couple_id')
      .notNull()
      .references(() => couples.id),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    actorKind: text('actor_kind').notNull().default('user'),
    description: text().notNull(),
    amountCents: integer('amount_cents').notNull(),
    date: text().notNull(), // AAAA-MM-DD
    category: text().notNull().default('outros'),
    paymentMethod: text('payment_method').notNull(),
    purchaseId: uuid('purchase_id').references(() => purchases.id),
    shared: boolean().notNull().default(false),
    notes: text(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    version: integer().notNull().default(1),
    createdAt: now(),
    updatedAt: now(),
  },
  (t) => [index('expenses_couple_date_idx').on(t.coupleId, t.date)],
);

/** Entradas de dinheiro (salário, freela...). "recurring" repete nos meses seguintes (mesma série). */
export const incomes = pgTable(
  'incomes',
  {
    id: uuid().primaryKey().defaultRandom(),
    coupleId: uuid('couple_id')
      .notNull()
      .references(() => couples.id),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    seriesId: uuid('series_id').notNull(),
    description: text().notNull(),
    amountCents: integer('amount_cents').notNull(),
    date: text().notNull(),
    month: text().notNull(),
    recurring: boolean().notNull().default(false),
    shared: boolean().notNull().default(false),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    version: integer().notNull().default(1),
    createdAt: now(),
    updatedAt: now(),
  },
  (t) => [uniqueIndex('incomes_series_month_uq').on(t.seriesId, t.month), index('incomes_couple_month_idx').on(t.coupleId, t.month)],
);

/** Assinaturas mensais (Netflix, Spotify...): repetem todo mês até pausar/cancelar. Não são parcelamento nem gasto avulso. */
export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid().primaryKey().defaultRandom(),
    coupleId: uuid('couple_id')
      .notNull()
      .references(() => couples.id),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    name: text().notNull(),
    amountCents: integer('amount_cents').notNull(),
    chargeDay: integer('charge_day').notNull(),
    paymentMethod: text('payment_method').notNull().default('credito'),
    cardId: uuid('card_id'),
    category: text().notNull().default('assinaturas'),
    shared: boolean().notNull().default(false),
    status: text().notNull().default('ativa'), // ativa | pausada | cancelada
    startMonth: text('start_month').notNull(),
    endMonth: text('end_month'), // último mês cobrado (cancelada)
    pausedFrom: text('paused_from'), // pausada a partir deste mês
    remindDaysBefore: integer('remind_days_before').notNull().default(2),
    version: integer().notNull().default(1),
    createdAt: now(),
    updatedAt: now(),
  },
  (t) => [index('subscriptions_couple_idx').on(t.coupleId)],
);

/** Ajuste de um mês da assinatura (valor diferente) ou mês pulado (pausa). Não muda os próximos. */
export const subscriptionMonths = pgTable(
  'subscription_months',
  {
    id: uuid().primaryKey().defaultRandom(),
    subscriptionId: uuid('subscription_id')
      .notNull()
      .references(() => subscriptions.id),
    month: text().notNull(),
    amountCents: integer('amount_cents'),
    skipped: boolean().notNull().default(false),
  },
  (t) => [uniqueIndex('subscription_months_uq').on(t.subscriptionId, t.month)],
);

/** Chaves do assistente: só o hash fica guardado. Pode ser revogada a qualquer momento. */
export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    name: text().notNull(),
    prefix: text().notNull(),
    hash: text().notNull(),
    createdAt: now(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('api_keys_prefix_uq').on(t.prefix)],
);

/**
 * Afazeres da casa. São sempre do casal: os dois veem, editam e ticam.
 * A regra fica aqui; cada vez que alguém faz vira um registro em chore_done.
 */
export const chores = pgTable(
  'chores',
  {
    id: uuid().primaryKey().defaultRandom(),
    coupleId: uuid('couple_id')
      .notNull()
      .references(() => couples.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    title: text().notNull(),
    emoji: text().notNull().default('🧹'),
    /** Dias da semana: 0 = domingo ... 6 = sábado. Tarefa diária = "0,1,2,3,4,5,6". */
    weekdays: text().notNull(),
    kind: text().notNull(), // 'diaria' | 'semanal'
    /** Responsável. Vazio = os dois (revezando). */
    assigneeId: uuid('assignee_id').references(() => users.id),
    /** A regra atual vale a partir deste dia: mudar ou retomar não cria pendência no passado. */
    since: text().notNull(), // AAAA-MM-DD
    pausedAt: timestamp('paused_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    version: integer().notNull().default(1),
    createdAt: now(),
    updatedAt: now(),
  },
  (t) => [index('chores_couple_idx').on(t.coupleId)],
);

/** Quem fez e quando. Guarda o nome da tarefa na época: editar ou apagar a tarefa não muda o histórico. */
export const choreDone = pgTable(
  'chore_done',
  {
    id: uuid().primaryKey().defaultRandom(),
    choreId: uuid('chore_id')
      .notNull()
      .references(() => chores.id),
    date: text().notNull(), // o dia da tarefa (AAAA-MM-DD), que pode ser diferente do dia em que foi ticada
    title: text().notNull(),
    emoji: text().notNull(),
    doneBy: uuid('done_by')
      .notNull()
      .references(() => users.id),
    doneAt: timestamp('done_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('chore_done_uq').on(t.choreId, t.date), index('chore_done_date_idx').on(t.date)],
);

/**
 * Compromissos da agenda. Um que se repete é uma linha só (a regra); os dias são calculados.
 * Mudar "só este dia" pula o dia na regra e cria um compromisso avulso; mudar "os próximos" encerra a regra
 * na véspera e começa outra. Assim o que já passou nunca muda.
 */
export const events = pgTable(
  'events',
  {
    id: uuid().primaryKey().defaultRandom(),
    coupleId: uuid('couple_id')
      .notNull()
      .references(() => couples.id),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id), // quem criou
    /** De quem é o compromisso. Vazio = dos dois. */
    forId: uuid('for_id').references(() => users.id),
    /** Só quem criou vê (ex.: surpresa). */
    private: boolean().notNull().default(false),
    title: text().notNull(),
    date: text().notNull(), // primeiro dia (AAAA-MM-DD)
    startTime: text('start_time'), // HH:MM; vazio = dia todo
    endTime: text('end_time'),
    category: text().notNull().default('outro'),
    place: text(),
    notes: text(),
    repeat: text().notNull().default('nao'), // 'nao' | 'semana' | 'mes' | 'dias'
    weekdays: text(), // só para 'dias': "1,3"
    until: text(), // último dia (AAAA-MM-DD)
    /** Lembrete: minutos antes (15, 60 ou 1440). Vazio = sem lembrete. */
    remind: integer().default(60),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    version: integer().notNull().default(1),
    createdAt: now(),
    updatedAt: now(),
  },
  (t) => [index('events_couple_date_idx').on(t.coupleId, t.date)],
);

/** Um dia específico de um compromisso: concluído (quem e quando) ou pulado. */
export const eventDays = pgTable(
  'event_days',
  {
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id),
    date: text().notNull(),
    skipped: boolean().notNull().default(false),
    doneBy: uuid('done_by').references(() => users.id),
    doneAt: timestamp('done_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.date] })],
);

/** Uma ida às compras concluída: o que foi comprado e o gasto lançado por ela (no máximo um). */
export const shoppingTrips = pgTable(
  'shopping_trips',
  {
    id: uuid().primaryKey().defaultRandom(),
    coupleId: uuid('couple_id')
      .notNull()
      .references(() => couples.id),
    eventId: uuid('event_id').references(() => events.id), // vazio = lista fixa "Compras da casa"
    eventDate: text('event_date'),
    date: text().notNull(), // dia da compra
    closedBy: uuid('closed_by')
      .notNull()
      .references(() => users.id),
    expenseId: uuid('expense_id').references(() => expenses.id),
    /** A pessoa disse que não precisa lançar o valor. */
    dismissed: boolean().notNull().default(false),
    createdAt: now(),
  },
  (t) => [index('shopping_trips_couple_idx').on(t.coupleId, t.createdAt), uniqueIndex('shopping_trips_event_uq').on(t.eventId, t.eventDate), uniqueIndex('shopping_trips_expense_uq').on(t.expenseId)],
);

/** Itens da lista de compras. Sem compromisso = lista fixa "Compras da casa". */
export const shoppingItems = pgTable(
  'shopping_items',
  {
    id: uuid().primaryKey().defaultRandom(),
    coupleId: uuid('couple_id')
      .notNull()
      .references(() => couples.id),
    eventId: uuid('event_id').references(() => events.id),
    eventDate: text('event_date'),
    name: text().notNull(),
    qty: text(),
    askedBy: uuid('asked_by')
      .notNull()
      .references(() => users.id),
    boughtBy: uuid('bought_by').references(() => users.id),
    boughtAt: timestamp('bought_at', { withTimezone: true }),
    tripId: uuid('trip_id').references(() => shoppingTrips.id), // compra concluída: sai da lista
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: now(),
  },
  (t) => [index('shopping_items_couple_idx').on(t.coupleId, t.tripId), index('shopping_items_event_idx').on(t.eventId, t.eventDate)],
);

/** Moedinhas: cada ganho e cada compra na lojinha é uma linha. O saldo é a soma. */
export const coins = pgTable(
  'coins',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    amount: integer().notNull(),
    /** De onde veio, ex.: "tarefa:<id>:<dia>". A mesma coisa nunca rende duas vezes. */
    ref: text().notNull(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('coins_ref_uq').on(t.ref), index('coins_user_idx').on(t.userId)],
);

/** Itens da lojinha que já são da pessoa (para sempre). */
export const chibiItems = pgTable(
  'chibi_items',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    itemId: text('item_id').notNull(),
    price: integer().notNull(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.itemId] })],
);
