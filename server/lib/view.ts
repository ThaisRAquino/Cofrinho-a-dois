import type { users } from '../db/schema';

type User = typeof users.$inferSelect;

/** O que pode ser mostrado de uma pessoa (nunca hash de senha). */
export function publicUser(u: User) {
  return {
    id: u.id,
    displayName: u.displayName,
    color: u.color,
    hasAvatar: !!u.avatarKey,
    avatarUrl: u.avatarKey ? `/api/users/${u.id}/avatar?v=${encodeURIComponent(u.avatarKey.split('/').pop() ?? '')}` : null,
    version: u.version,
  };
}

export function selfUser(u: User) {
  return { ...publicUser(u), theme: u.theme, termsVersion: u.termsVersion, email: u.email, coupleId: u.coupleId, isDemo: u.isDemo };
}
