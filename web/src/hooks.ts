import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, get, type MeResponse } from './api';

export function useMe() {
  return useQuery<MeResponse | null>({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await get<MeResponse>('/api/auth/me');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 30_000,
  });
}

export function useOnline() {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** O que atualizar na tela quando o outro celular muda algo. */
const REALTIME_KEYS: Record<string, string[]> = {
  chibi: ['chibi'],
  bills: ['bills', 'dashboard'],
  reminders: ['reminders'],
  chores: ['chores', 'chibi'],
  agenda: ['agenda', 'shopping', 'chibi'],
  shopping: ['shopping', 'chibi'],
  goals: ['goals', 'goal', 'dashboard'],
  cards: ['cards', 'purchases', 'dashboard', 'bills'],
  expenses: ['shopping', 'expenses', 'cards', 'purchases', 'dashboard', 'bills'],
  incomes: ['incomes', 'dashboard'],
  subscriptions: ['subscriptions', 'expenses', 'dashboard', 'purchases', 'bills'],
};

/**
 * Tempo real: mantém uma conexão aberta com o servidor. Quando o outro celular muda algo,
 * a tela atualiza sozinha. Se cair, reconecta e busca tudo de novo.
 */
export function useRealtime(enabled: boolean) {
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);
  const retry = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    let ws: WebSocket | null = null;
    let timer: number | undefined;
    let closed = false;
    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${location.host}/ws`);
      ws.onopen = () => {
        setConnected(true);
        if (retry.current > 0) qc.invalidateQueries(); // voltou: busca o que mudou enquanto estava fora
        retry.current = 0;
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          window.dispatchEvent(new CustomEvent('cofrinho:evento', { detail: msg }));
          if (msg.type === 'profile.updated' || msg.type === 'couple.joined') qc.invalidateQueries({ queryKey: ['me'] });
          if (msg.type !== 'hello') qc.invalidateQueries({ queryKey: ['activity'] });
          for (const k of REALTIME_KEYS[String(msg.type).split('.')[0]] ?? []) qc.invalidateQueries({ queryKey: [k] });
        } catch {
          /* ignora */
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (closed) return;
        retry.current += 1;
        const wait = Math.min(30_000, 1000 * 2 ** Math.min(retry.current, 5));
        timer = window.setTimeout(connect, wait);
      };
    };
    connect();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && ws && ws.readyState > 1) {
        clearTimeout(timer);
        retry.current = 1;
        connect();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      closed = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      ws?.close();
    };
  }, [enabled, qc]);
  return connected;
}

/** Guarda o que foi digitado, para não perder se a página recarregar ou a conexão cair. */
export function useDraft<T>(key: string, initial: T) {
  const storageKey = `rascunho:${key}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      return saved ? (JSON.parse(saved) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      /* armazenamento cheio: segue sem rascunho */
    }
  }, [storageKey, value]);
  const clear = () => localStorage.removeItem(storageKey);
  return [value, setValue, clear] as const;
}

export function useToast() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 3500);
    return () => clearTimeout(t);
  }, [msg]);
  return [msg, setMsg] as const;
}
