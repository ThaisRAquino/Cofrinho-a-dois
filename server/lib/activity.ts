import type { Db } from '../db/client';
import { activityLog } from '../db/schema';

export type Actor = { userId: string | null; kind: 'user' | 'assistant' | 'system' };

export async function logActivity(
  db: Db,
  coupleId: string,
  actor: Actor,
  action: string,
  entity: string,
  entityId?: string | null,
  data?: unknown,
  onlyUserId?: string | null,
) {
  await db.insert(activityLog).values({
    coupleId,
    userId: actor.userId,
    actorKind: actor.kind,
    action,
    entity,
    entityId: entityId ?? null,
    data: data ?? null,
    onlyUserId: onlyUserId ?? null,
  });
}
