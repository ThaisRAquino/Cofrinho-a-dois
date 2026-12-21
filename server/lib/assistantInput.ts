import { and, eq, ne } from 'drizzle-orm';
import type { Db } from '../db/client';
import { users } from '../db/schema';
import type { SessionUser } from '../auth/sessions';
import { AppError } from '../errors';

/**
 * Formato do assistente → formato interno. O assistente fala em "dono" sem nomes:
 *  - "eu": de quem é a chave (pode ser individual ou do casal, conforme "shared")
 *  - "parceiro": da outra pessoa — sempre visível aos dois (o assistente não cria nada escondido do dono)
 *  - "casal": dos dois
 */
export const OWNERS = ['eu', 'parceiro', 'casal'] as const;
export type Owner = (typeof OWNERS)[number];

export const fieldError = (field: string, message: string) => new AppError(400, 'invalid', `${field}: ${message}`, [{ field, message }]);

export async function resolveOwner(db: Db, user: SessionUser, owner: unknown, sharedDefault: boolean) {
  if (owner === undefined || owner === null) return { ownerId: user.id, shared: sharedDefault };
  if (typeof owner !== 'string' || !OWNERS.includes(owner as Owner)) throw fieldError('owner', 'use "eu", "parceiro" ou "casal".');
  if (owner === 'eu') return { ownerId: user.id, shared: false };
  if (owner === 'casal') return { ownerId: user.id, shared: true };
  const [partner] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.coupleId, user.coupleId), ne(users.id, user.id)));
  if (!partner) throw fieldError('owner', 'ainda não há parceiro conectado ao cofrinho.');
  return { ownerId: partner.id, shared: true };
}

type Raw = Record<string, unknown>;
const obj = (b: unknown): Raw => (b && typeof b === 'object' && !Array.isArray(b) ? { ...(b as Raw) } : {});

/** Conta fixa: aceita "description" como nome e "recurrence": "mensal". */
export function normBill(body: unknown) {
  const b = obj(body);
  if (b.name === undefined && b.description !== undefined) b.name = b.description;
  delete b.description;
  if (b.recurrence !== undefined && b.recurrence !== 'mensal') throw fieldError('recurrence', 'por enquanto só "mensal".');
  delete b.recurrence;
  const owner = b.owner;
  delete b.owner;
  return { body: b, owner };
}

export function normCard(body: unknown) {
  const b = obj(body);
  const owner = b.owner;
  delete b.owner;
  return { body: b, owner };
}

/** Parcelamento: aceita installmentAmountCents, totalInstallments e firstInvoiceMonth. */
export function normPurchase(body: unknown) {
  const b = obj(body);
  if (b.installmentAmountCents !== undefined && b.installmentCents === undefined) b.installmentCents = b.installmentAmountCents;
  if (b.totalInstallments !== undefined && b.installments === undefined) b.installments = b.totalInstallments;
  if (b.firstInvoiceMonth !== undefined && b.firstMonth === undefined) b.firstMonth = b.firstInvoiceMonth;
  delete b.installmentAmountCents;
  delete b.totalInstallments;
  delete b.firstInvoiceMonth;
  return { body: b };
}

/** Agenda, tarefas e compras: de quem é, sem nomes. Sem dono é "casal". */
export const quem = (user: Pick<SessionUser, 'id'>, id: string | null): Owner => (id === null ? 'casal' : id === user.id ? 'eu' : 'parceiro');

/** Quem fez, também sem nomes. */
export const comQuem = <T extends { by: string | null }>(user: Pick<SessionUser, 'id'>, d: T | null) => (d ? { ...d, quem: quem(user, d.by) } : null);

/** Troca "owner" pelo campo interno (forId ou assigneeId). Sem "owner", usa o padrão, se houver. */
export async function normFor(db: Db, user: SessionUser, body: unknown, field: 'forId' | 'assigneeId', standard?: Owner) {
  const b = obj(body);
  const owner = b.owner ?? (b[field] === undefined ? standard : undefined);
  delete b.owner;
  if (owner === undefined) return b;
  return { ...b, [field]: owner === 'casal' ? null : (await resolveOwner(db, user, owner, true)).ownerId };
}

export const sameText = (a: string, b: string) => a.trim().toLocaleLowerCase('pt-BR') === b.trim().toLocaleLowerCase('pt-BR');
