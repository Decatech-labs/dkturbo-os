import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { checkMusicAccess, privateMusicHeaders } from '../../../../../apps/music/access';
import { parseByteRange } from '../../../../../apps/music/byte-range';
import { fixtures } from '../../../../../apps/music/catalog';
import {
  musicServiceFailure,
  navidromeFor,
  usesNavidrome,
} from '../../../../../apps/music/navidrome';
import { remoteSongId } from '../../../../../apps/music/navidrome-library';

export const runtime = 'nodejs';

type TrackRoute = { params: Promise<{ id: string }> };

async function serve(request: Request, { params }: TrackRoute) {
  const access = await checkMusicAccess();
  if (access.status !== 200)
    return new Response(null, { status: access.status, headers: privateMusicHeaders });

  const { id } = await params;
  if (usesNavidrome()) {
    try {
      const remote = remoteSongId(id);
      const { searchParams } = new URL(request.url);
      const download = searchParams.get('download') === '1';
      return await (
        await navidromeFor(access.accountId)
      ).media(
        download ? 'download' : 'stream',
        remote,
        request,
        !download && searchParams.get('compat') === '1',
      );
    } catch (error) {
      return musicServiceFailure(error);
    }
  }
  const track = fixtures.find((entry) => entry.id === id);
  if (!track) return new Response(null, { status: 404, headers: privateMusicHeaders });

  const file = join(process.cwd(), 'src/apps/music/fixtures', track.file);
  const details = await stat(file).catch(() => null);
  if (!details?.isFile()) return new Response(null, { status: 503, headers: privateMusicHeaders });

  const { size, mtimeMs } = details;
  const etag = `"${size.toString(16)}-${Math.trunc(mtimeMs).toString(16)}"`;
  const ifRange = request.headers.get('if-range');
  const range = parseByteRange(
    !ifRange || ifRange === etag ? request.headers.get('range') : null,
    size,
  );
  const headers = new Headers({
    ...privateMusicHeaders,
    'Accept-Ranges': 'bytes',
    'Content-Type': track.type,
    ETag: etag,
  });

  if (range === false) {
    headers.set('Content-Range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }

  headers.set('Content-Length', String(range ? range.end - range.start + 1 : size));
  if (range) headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
  const body =
    request.method === 'HEAD'
      ? null
      : (Readable.toWeb(
          createReadStream(file, { ...range, signal: request.signal }),
        ) as ReadableStream<Uint8Array>);
  return new Response(body, { status: range ? 206 : 200, headers });
}

export { serve as GET, serve as HEAD };
