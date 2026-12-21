import { setLocked } from './lock';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: any,
  ) {
    super(message);
  }
}

function newKey() {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Chamada à API. Pedidos que alteram dados levam um identificador único (Idempotency-Key):
 * se a internet falhar e o pedido for reenviado, o servidor executa uma vez só.
 */
export async function api<T = any>(method: string, path: string, body?: unknown, opts: { idempotencyKey?: string } = {}): Promise<T> {
  const mutating = method !== 'GET';
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (mutating) headers['idempotency-key'] = opts.idempotencyKey ?? newKey();
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'offline', 'Sem conexão. Confira sua internet e tente de novo.');
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const e = data?.error;
    if (res.status === 423) setLocked(true);
    throw new ApiError(res.status, e?.code ?? 'error', e?.message ?? 'Algo deu errado. Tente de novo.', e?.details);
  }
  if (mutating) window.dispatchEvent(new CustomEvent('cofrinho:feito', { detail: { method, path, data } }));
  return data as T;
}

export const get = <T = any>(p: string) => api<T>('GET', p);
export const post = <T = any>(p: string, b?: unknown) => api<T>('POST', p, b ?? {});
export const patch = <T = any>(p: string, b?: unknown) => api<T>('PATCH', p, b ?? {});
export const put = <T = any>(p: string, b?: unknown) => api<T>('PUT', p, b ?? {});
export const del = <T = any>(p: string) => api<T>('DELETE', p);

export interface Person {
  id: string;
  displayName: string;
  color: string;
  hasAvatar: boolean;
  avatarUrl: string | null;
  version: number;
}
export interface Me extends Person {
  email: string;
  coupleId: string;
  isDemo: boolean;
  theme: 'claro' | 'escuro' | 'sistema';
  termsVersion: number;
}
export interface MeResponse {
  user: Me;
  partner: Person | null;
}
