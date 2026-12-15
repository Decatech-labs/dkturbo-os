import { checkMusicAccess, privateMusicHeaders } from '../../../../apps/music/access';

export async function GET() {
  const access = await checkMusicAccess();
  if (access.status !== 200) {
    return new Response(null, { status: access.status, headers: privateMusicHeaders });
  }
  return Response.json(
    { accountId: access.accountId, expiresAt: access.expiresAt },
    { headers: privateMusicHeaders },
  );
}
