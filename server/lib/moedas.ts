import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { coins, couples } from '../db/schema';
import type { SessionUser } from '../auth/sessions';
import type { RealtimeHub } from '../realtime';

/** Rende moedinhas para quem fez. A mesma coisa (ref) nunca rende duas vezes. Devolve quanto rendeu. */
export async function ganharMoedas(db: Db, user: Pick<SessionUser, 'id' | 'coupleId'>, valor: 'coinDaily' | 'coinWeekly' | 'coinEvent', ref: string) {
  const [c] = await db.select({ n: couples[valor] }).from(couples).where(eq(couples.id, user.coupleId));
  if (!c?.n) return 0;
  const [r] = await db.insert(coins).values({ userId: user.id, amount: c.n, ref }).onConflictDoNothing().returning();
  return r?.amount ?? 0;
}

/** Desmarcou: as moedinhas daquela tarefa voltam. */
export const desfazerMoedas = (db: Pick<Db, 'delete'>, ref: string) => db.delete(coins).where(eq(coins.ref, ref));

/** O compromisso mudou de dia ou de série: o que já rendeu acompanha. */
export const moverMoedas = (tx: Pick<Db, 'update'>, de: string, para: string) => tx.update(coins).set({ ref: para }).where(eq(coins.ref, de));

export async function saldoMoedas(db: Pick<Db, 'select'>, userId: string) {
  const [r] = await db.select({ n: sql<number>`coalesce(sum(${coins.amount}), 0)::int` }).from(coins).where(and(eq(coins.userId, userId)));
  return r.n;
}

export type Acao = 'tarefa' | 'compromisso' | 'compra' | 'conta' | 'meta' | 'anotar';
/** Conta para o outro celular o que aconteceu, para o chibizinho reagir. Só para o que os dois podem ver. */
export const reagir = (hub: RealtimeHub, user: Pick<SessionUser, 'id' | 'coupleId'>, acao: Acao) =>
  hub.publish(user.coupleId, { type: 'chibi.acao', by: user.id, data: { acao } });
