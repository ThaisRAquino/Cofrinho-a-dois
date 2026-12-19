import type { WebSocket } from 'ws';

export interface RealtimeEvent {
  type: string; // ex.: 'profile.updated', 'couple.joined'
  entity?: string;
  id?: string;
  by?: string; // id de quem fez
  data?: unknown;
}

/** Guarda as conexões abertas por casal e avisa todo mundo do casal quando algo muda. */
export class RealtimeHub {
  private byCouple = new Map<string, Set<{ ws: WebSocket; userId: string }>>();

  add(coupleId: string, userId: string, ws: WebSocket) {
    const entry = { ws, userId };
    let set = this.byCouple.get(coupleId);
    if (!set) this.byCouple.set(coupleId, (set = new Set()));
    set.add(entry);
    ws.on('close', () => {
      set!.delete(entry);
      if (set!.size === 0) this.byCouple.delete(coupleId);
    });
  }

  /** Avisa o casal. Chamar só DEPOIS de gravar no banco. */
  publish(coupleId: string, event: RealtimeEvent) {
    const set = this.byCouple.get(coupleId);
    if (!set) return;
    const msg = JSON.stringify(event);
    for (const { ws } of set) if (ws.readyState === 1) ws.send(msg);
  }

  /** Quando alguém muda de casal (aceitou convite), fecha as conexões antigas para reconectar no casal novo. */
  disconnectUser(userId: string) {
    for (const set of this.byCouple.values()) for (const e of set) if (e.userId === userId) e.ws.close(4001, 'reconnect');
  }

  count(coupleId: string) {
    return this.byCouple.get(coupleId)?.size ?? 0;
  }
}
