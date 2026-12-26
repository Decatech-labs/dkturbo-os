import { checkMusicAccess, privateMusicHeaders } from '../../../../../apps/music/access';
import {
  musicServiceFailure,
  navidromeFor,
  validMusicId,
} from '../../../../../apps/music/navidrome';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await checkMusicAccess();
  if (access.status !== 200)
    return new Response(null, { status: access.status, headers: privateMusicHeaders });
  const { id } = await params;
  if (!validMusicId(id)) return new Response(null, { status: 400, headers: privateMusicHeaders });
  try {
    return await (await navidromeFor(access.accountId)).media('getCoverArt', id, request);
  } catch (error) {
    return musicServiceFailure(error);
  }
}
