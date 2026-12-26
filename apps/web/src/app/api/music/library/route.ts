import { checkMusicAccess, privateMusicHeaders } from '../../../../apps/music/access';
import {
  mutateLibrary,
  readLibrary,
  readServerQueue,
} from '../../../../apps/music/navidrome-library';
import { musicServiceFailure, navidromeFor } from '../../../../apps/music/navidrome';

async function library(request: Request) {
  const access = await checkMusicAccess();
  if (access.status !== 200)
    return new Response(null, { status: access.status, headers: privateMusicHeaders });

  try {
    const api = await navidromeFor(access.accountId);
    if (request.method === 'POST') {
      await mutateLibrary(api, request);
      return new Response(null, { status: 204, headers: privateMusicHeaders });
    }
    const view = new URL(request.url).searchParams.get('view');
    const result =
      view === 'queue'
        ? await readServerQueue(api, request.signal)
        : view === 'capabilities'
          ? await api
              .json<{ openSubsonicExtensions?: { name: string; versions: number[] }[] }>(
                'getOpenSubsonicExtensions',
                {},
                request.signal,
              )
              .then(({ openSubsonicExtensions = [] }) => ({
                extensions: openSubsonicExtensions.map(({ name, versions }) => ({
                  name,
                  versions,
                })),
              }))
          : await readLibrary(api, request);
    return Response.json(result, { headers: privateMusicHeaders });
  } catch (error) {
    return musicServiceFailure(error);
  }
}

export { library as GET, library as POST };
