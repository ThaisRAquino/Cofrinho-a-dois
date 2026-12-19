import { z } from 'zod';
import type { SessionUser } from '../auth/sessions';
import { forbidden, notFound } from '../errors';

/** Algo que pertence a uma pessoa do casal e pode ser compartilhado com o outro. */
export interface Owned {
  coupleId: string;
  ownerId: string;
  shared: boolean;
}

/** Vê: o dono sempre; o outro só se for "do casal". Conferido no servidor em toda consulta. */
export function canSee(item: Owned | undefined | null, user: SessionUser): item is Owned {
  return !!item && item.coupleId === user.coupleId && (item.ownerId === user.id || item.shared);
}

/** Garante que a pessoa pode ver/mexer; senão responde 404 (sem revelar que existe). */
export function assertVisible<T extends Owned>(item: T | undefined | null, user: SessionUser, what = 'Item'): T {
  if (!canSee(item, user)) throw notFound(`${what} não encontrado.`);
  return item as T;
}

/** Só o dono muda configurações como "compartilhar com o casal". */
export function assertOwner(item: Owned, user: SessionUser) {
  if (item.ownerId !== user.id) throw forbidden('Só quem criou pode mudar isso.');
}

/** Itens individuais aparecem só no histórico do dono. */
export const onlyFor = (item: Owned) => (item.shared ? null : item.ownerId);

export const CATEGORIAS = [
  'moradia',
  'energia',
  'agua',
  'gas',
  'internet',
  'telefone',
  'mercado',
  'alimentacao',
  'transporte',
  'saude',
  'educacao',
  'lazer',
  'assinaturas',
  'cartao',
  'pets',
  'beleza',
  'roupas',
  'presentes',
  'impostos',
  'investimento',
  'outros',
] as const;

export const FORMAS_PAGAMENTO = ['pix', 'boleto', 'debito', 'debito_automatico', 'credito', 'dinheiro', 'transferencia'] as const;

/** Versão "só o que mudou" de um formulário: tudo opcional e SEM valores padrão (senão um PATCH parcial apagaria campos). */
export function patchOf<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  const shape: Record<string, z.ZodType> = {};
  for (const [k, v] of Object.entries(schema.shape)) {
    const t = v as z.ZodType;
    shape[k] = (t instanceof z.ZodDefault ? (t.unwrap() as z.ZodType) : t).optional();
  }
  return z.object(shape) as unknown as z.ZodObject<{ [K in keyof T]: z.ZodOptional<T[K]> }>;
}
