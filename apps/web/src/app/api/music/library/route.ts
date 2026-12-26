import { checkMusicAccess, privateMusicHeaders } from '../../../../apps/music/access';
import {
  remoteSongId,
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
    if (view === 'lyrics') {
      const id = remoteSongId(new URL(request.url).searchParams.get('id'));
      const { lyricsList } = await api.json<{
        lyricsList?: { structuredLyrics?: { line?: { value: string }[] }[] };
      }>('getLyricsBySongId', { id }, request.signal);
      const lines = lyricsList?.structuredLyrics?.[0]?.line ?? [];
      return Response.json(
        {
          lyrics: lines
            .slice(0, 2000)
            .map((line) => line.value)
            .join('\n')
            .slice(0, 64000),
        },
        { headers: privateMusicHeaders },
      );
    }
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
