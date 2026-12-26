import { checkMusicAccess, privateMusicHeaders } from '../../../../apps/music/access';
import { MusicServiceError, navidromeFor, usesNavidrome } from '../../../../apps/music/navidrome';

export async function GET(request?: Request) {
  const access = await checkMusicAccess();
  if (access.status !== 200) {
    return new Response(null, { status: access.status, headers: privateMusicHeaders });
  }
  let upstream;
  if (usesNavidrome()) {
    try {
      const api = await navidromeFor(access.accountId);
      const deadline = AbortSignal.timeout(2500);
      const signal = request ? AbortSignal.any([request.signal, deadline]) : deadline;
      const ping = await api.json<{ serverVersion?: string; version?: string }>('ping', {}, signal);
      upstream = { available: true, version: ping.serverVersion ?? ping.version ?? '' };
    } catch (error) {
      if (error instanceof MusicServiceError && error.status === 403)
        return new Response(null, { status: 403, headers: privateMusicHeaders });
      upstream = { available: false, version: '' };
    }
  }
  return Response.json(
    { accountId: access.accountId, expiresAt: access.expiresAt, ...(upstream ? { upstream } : {}) },
    { headers: privateMusicHeaders },
  );
}
