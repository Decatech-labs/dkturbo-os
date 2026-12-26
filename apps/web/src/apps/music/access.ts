import { getCurrentAccessProfile, hasAccessPermission } from '../../lib/access-server';
import { getCurrentSession } from '../../lib/auth-server';
import { musicPermission } from './manifest';

export const privateMusicHeaders = { 'Cache-Control': 'private, no-store, no-transform' };

export async function checkMusicAccess(importing = false) {
  try {
    const [session, profile] = await Promise.all([
      getCurrentSession({ throwOnUpstreamError: true }),
      getCurrentAccessProfile({ throwOnUpstreamError: true }),
    ]);
    if (!session) return { status: 401 } as const;
    if (
      !profile ||
      profile.userId !== session.user.id ||
      !hasAccessPermission(profile, musicPermission) ||
      (importing && !hasAccessPermission(profile, 'music.import'))
    ) {
      return { status: 403 } as const;
    }
    const expiresAt = Date.parse(session.session.expiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return { status: 401 } as const;
    return { status: 200, accountId: session.user.id, expiresAt } as const;
  } catch {
    return { status: 503 } as const;
  }
}
