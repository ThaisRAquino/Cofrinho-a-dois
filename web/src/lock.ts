import { useSyncExternalStore } from 'react';

/** Estado do bloqueio do app (digital/senha). Fica "bloqueado" quando o servidor responde 423. */
let locked = false;
const listeners = new Set<() => void>();

export function setLocked(v: boolean) {
  if (locked === v) return;
  locked = v;
  listeners.forEach((l) => l());
}

export function useLocked() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => locked,
  );
}

const OPENED = 'cofrinho-aberto';

/**
 * Ao abrir o app (não ao recarregar a página), pede digital/senha de novo.
 * sessionStorage some quando o app/aba é fechado, então serve para saber se é uma abertura nova.
 */
export async function lockOnColdStart() {
  let opened = false;
  try {
    opened = sessionStorage.getItem(OPENED) === '1';
    sessionStorage.setItem(OPENED, '1');
  } catch {
    /* modo privado */
  }
  if (opened) return;
  try {
    await fetch('/api/auth/lock', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID?.() ?? String(Date.now()) },
      body: '{}',
    });
  } catch {
    /* sem internet: o servidor bloqueia sozinho depois de alguns minutos parado */
  }
}
