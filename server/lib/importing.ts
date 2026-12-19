import { ZodError } from 'zod';
import { AppError } from '../errors';
import { fieldError } from './assistantInput';

export const IMPORT_MAX = 100;

/** Aceita [ ... ] ou { items: [ ... ] }. */
export function importList(body: unknown): unknown[] {
  const list = Array.isArray(body) ? body : body && typeof body === 'object' ? (body as { items?: unknown }).items : undefined;
  if (!Array.isArray(list)) throw fieldError('items', 'envie uma lista de itens (ex.: {"items": [ ... ]}).');
  if (list.length === 0) throw fieldError('items', 'a lista está vazia.');
  if (list.length > IMPORT_MAX) throw fieldError('items', `no máximo ${IMPORT_MAX} itens por vez.`);
  return list;
}

/** Erro de um item, em português, dizendo o campo. */
export function itemError(e: unknown) {
  if (e instanceof ZodError) {
    const campos = e.issues.map((i) => ({ field: i.path.join('.') || '(item)', message: i.message }));
    return { erro: campos.map((c) => `${c.field}: ${c.message}`).join('; '), campos };
  }
  if (e instanceof AppError) {
    const det = Array.isArray(e.details) ? (e.details as { field: string; message: string }[]) : undefined;
    return { erro: e.message, ...(det && { campos: det }) };
  }
  return { erro: 'Erro inesperado neste item. Tente de novo.' };
}

export function importSummary(results: { ok: boolean; jaExistia?: boolean }[]) {
  return {
    total: results.length,
    criados: results.filter((r) => r.ok && !r.jaExistia).length,
    jaExistiam: results.filter((r) => r.ok && r.jaExistia).length,
    comErro: results.filter((r) => !r.ok).length,
    resultados: results,
  };
}
