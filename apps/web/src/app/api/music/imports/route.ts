import { request as connect } from 'node:http';
import { Readable } from 'node:stream';
import { checkMusicAccess, privateMusicHeaders } from '../../../../apps/music/access';
import { navidromeFor, musicServiceFailure } from '../../../../apps/music/navidrome';

export async function POST(request: Request) {
  const fail = (status: number) => new Response(null, { status, headers: privateMusicHeaders });
  const access = await checkMusicAccess(true);
  if (access.status !== 200) return fail(access.status);
  if (
    request.headers.get('x-dkturbo-music') !== '1' ||
    request.headers.get('sec-fetch-site') === 'cross-site'
  )
    return fail(403);
  const socketPath = process.env.MUSIC_SOCKET;
  if (!socketPath) return fail(503);
  const type = request.headers.get('content-type');
  const upload = type === 'application/octet-stream';
  if (!upload && type !== 'application/json') return fail(415);
  const length = Number(request.headers.get('content-length'));
  if (
    !Number.isSafeInteger(length) ||
    length < 1 ||
    length > (upload ? 256 * 1024 ** 2 : 128 * 1024) ||
    !request.body
  )
    return fail(413);
  const name = request.headers.get('x-music-name') ?? '';
  const metadata = request.headers.get('x-music-metadata') ?? '';
  if (metadata && !/^[a-f0-9]{32}$/.test(metadata)) return fail(400);
  if (name.length > 1024) return fail(400);
  try {
    await navidromeFor(access.accountId);
    const body = Readable.fromWeb(request.body as import('node:stream/web').ReadableStream);
    return await new Promise<Response>((resolve, reject) => {
      const proxy = connect(
        {
          socketPath,
          path: upload ? '/upload' : '/jobs',
          method: 'POST',
          signal: request.signal,
          headers: {
            'Content-Length': length,
            'X-Account': access.accountId,
            'X-Music-Name': name,
            'X-Music-Metadata': metadata,
          },
        },
        (res) => {
          res.on('error', reject);
          resolve(
            new Response(Readable.toWeb(res) as ReadableStream, {
              status: res.statusCode ?? 502,
              headers: {
                ...privateMusicHeaders,
                'Content-Type': 'application/json',
                'X-Content-Type-Options': 'nosniff',
              },
            }),
          );
        },
      );
      proxy.setTimeout(120000, () => proxy.destroy(new Error('Timeout')));
      proxy.on('error', reject);
      body.on('error', () => proxy.destroy()).pipe(proxy);
    });
  } catch (error) {
    return musicServiceFailure(error);
  }
}
