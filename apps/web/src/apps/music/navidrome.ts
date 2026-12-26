import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { privateMusicHeaders } from './access';

type Endpoint =
  | 'ping'
  | 'getOpenSubsonicExtensions'
  | 'search3'
  | 'getAlbumList2'
  | 'getAlbum'
  | 'getArtist'
  | 'getLyricsBySongId'
  | 'getGenres'
  | 'getSongsByGenre'
  | 'getStarred2'
  | 'getPlaylists'
  | 'getPlaylist'
  | 'createPlaylist'
  | 'updatePlaylist'
  | 'deletePlaylist'
  | 'star'
  | 'unstar'
  | 'scrobble'
  | 'getPlayQueue'
  | 'savePlayQueue'
  | 'stream'
  | 'download'
  | 'getCoverArt';

type Parameters = Record<string, string | number | boolean | readonly string[]>;
type Identity = { username: string; password: string };

export class MusicServiceError extends Error {
  constructor(readonly status: number) {
    super('Servicio de música no disponible');
  }
}

export const validMusicId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-zA-Z0-9_.:+~-]{1,160}$/.test(id);

export const usesNavidrome = () => Boolean(process.env.MUSIC_NAVIDROME_URL);

export async function navidromeFor(accountId: string) {
  const url = process.env.MUSIC_NAVIDROME_URL;
  const file = process.env.MUSIC_NAVIDROME_USERS_FILE;
  if (!url || !file) throw new MusicServiceError(503);

  let base: URL;
  let identities: Record<string, Identity>;
  try {
    base = new URL(url);
    if (
      !['http:', 'https:'].includes(base.protocol) ||
      base.username ||
      base.password ||
      base.search ||
      base.hash
    )
      throw new Error();
    identities = JSON.parse(await readFile(file, 'utf8')) as Record<string, Identity>;
    const names = new Set<string>();
    for (const identity of Object.values(identities)) {
      if (
        !identity ||
        typeof identity.username !== 'string' ||
        !identity.username.trim() ||
        typeof identity.password !== 'string' ||
        !identity.password ||
        names.has(identity.username.trim().toLowerCase())
      )
        throw new Error();
      names.add(identity.username.trim().toLowerCase());
    }
  } catch {
    throw new MusicServiceError(503);
  }
  if (!Object.hasOwn(identities, accountId)) throw new MusicServiceError(403);
  const identity = identities[accountId]!;
  return new Navidrome(base, identity);
}

function subsonicError(code: number | undefined) {
  if (code === 40 || code === 41 || code === 50) return new MusicServiceError(403);
  if (code === 70) return new MusicServiceError(404);
  if (code === 0 || code === 10) return new MusicServiceError(422);
  return new MusicServiceError(502);
}

function subsonicResponse<T>(data: unknown): T {
  const payload = (
    data as {
      'subsonic-response'?: {
        status?: string;
        error?: { code?: number };
      };
    }
  )?.['subsonic-response'];
  if (payload?.status !== 'ok') throw subsonicError(payload?.error?.code);
  return payload as T;
}

export class Navidrome {
  constructor(
    private base: URL,
    private identity: Identity,
  ) {}

  private async request(
    endpoint: Endpoint,
    params: Parameters,
    signal: AbortSignal,
    method: 'GET' | 'POST',
    headers = new Headers(),
    timeout = 8000,
  ) {
    const url = new URL(
      `${this.base.pathname.replace(/\/$/, '')}/rest/${endpoint}.view`,
      this.base,
    );
    const salt = randomBytes(16).toString('hex');
    // Subsonic 1.16 token authentication. Credentials and tokens stay on the private link.
    const token = createHash('md5')
      .update(this.identity.password + salt)
      .digest('hex');
    const form = new URLSearchParams({
      u: this.identity.username,
      t: token,
      s: salt,
      v: '1.16.1',
      c: 'DKturboOS',
      f: 'json',
    });
    for (const [key, value] of Object.entries(params)) {
      for (const item of Array.isArray(value) ? value : [value]) form.append(key, String(item));
    }
    if (method === 'GET') url.search = form.toString();
    else headers.set('Content-Type', 'application/x-www-form-urlencoded');

    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), timeout);
    try {
      return await fetch(url, {
        method,
        headers,
        ...(method === 'POST' ? { body: form } : {}),
        signal: AbortSignal.any([signal, deadline.signal]),
        cache: 'no-store',
        redirect: 'error',
      });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new MusicServiceError(503);
    } finally {
      clearTimeout(timer);
    }
  }

  async json<T>(
    endpoint: Endpoint,
    params: Parameters,
    signal: AbortSignal,
    write = false,
  ): Promise<T> {
    const response = await this.request(
      endpoint,
      params,
      AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      write ? 'POST' : 'GET',
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new MusicServiceError(
        [401, 403, 404].includes(response.status)
          ? response.status === 401
            ? 403
            : response.status
          : 503,
      );
    }
    return subsonicResponse<T>(await response.json().catch(() => null));
  }

  async media(
    endpoint: 'stream' | 'download' | 'getCoverArt',
    id: string,
    request: Request,
    compatible = false,
  ) {
    const headers = new Headers({ 'Accept-Encoding': 'identity' });
    const range = request.headers.get('range');
    const validator = request.headers.get('if-range');
    if (endpoint !== 'getCoverArt' && range && /^bytes=(?:\d+-\d*|-\d+)$/.test(range)) {
      headers.set('Range', range);
      if (validator) headers.set('If-Range', validator);
    }
    const params: Parameters =
      endpoint === 'stream'
        ? { id, format: compatible ? 'mp3' : 'raw' }
        : endpoint === 'getCoverArt'
          ? {
              id,
              size:
                ({ small: 96, large: 768 } as Record<string, number>)[
                  new URL(request.url).searchParams.get('size') ?? ''
                ] ?? 384,
            }
          : { id, format: 'raw' };
    let upstream = await this.request(endpoint, params, request.signal, 'GET', headers, 12000);
    if (
      upstream.status === 206 &&
      validator &&
      validator !== upstream.headers.get('etag') &&
      validator !== upstream.headers.get('last-modified')
    ) {
      await upstream.body?.cancel();
      upstream = await this.request(
        endpoint,
        params,
        request.signal,
        'GET',
        new Headers({ 'Accept-Encoding': 'identity' }),
        12000,
      );
    }
    const type = upstream.headers.get('content-type')?.split(';')[0]?.toLowerCase() ?? '';
    if (upstream.ok && type === 'application/json') {
      subsonicResponse(await upstream.json().catch(() => null));
      throw new MusicServiceError(502);
    }
    if (!upstream.ok && upstream.status !== 416) {
      await upstream.body?.cancel();
      throw new MusicServiceError(
        [401, 403, 404].includes(upstream.status)
          ? upstream.status === 401
            ? 403
            : upstream.status
          : 503,
      );
    }
    const binary =
      endpoint === 'getCoverArt'
        ? /^image\/(?:jpeg|png|webp|gif|avif|bmp)$/.test(type)
        : /^(?:audio\/|application\/(?:octet-stream|ogg)$)/.test(type);
    if (
      upstream.status !== 416 &&
      (!binary ||
        (upstream.status === 206 && !upstream.headers.has('content-range')) ||
        (upstream.headers.get('content-encoding') ?? 'identity') !== 'identity')
    ) {
      await upstream.body?.cancel();
      throw new MusicServiceError(endpoint === 'getCoverArt' ? 404 : 502);
    }
    const out = new Headers({ ...privateMusicHeaders, 'X-Content-Type-Options': 'nosniff' });
    for (const key of [
      'content-length',
      'content-type',
      'content-range',
      'accept-ranges',
      'etag',
      'last-modified',
    ]) {
      const value = upstream.headers.get(key);
      if (value) out.set(key, value);
    }
    if (request.method === 'HEAD') await upstream.body?.cancel();
    return new Response(request.method === 'HEAD' ? null : upstream.body, {
      status: upstream.status,
      headers: out,
    });
  }
}

export function musicServiceFailure(error: unknown) {
  const status = error instanceof MusicServiceError ? error.status : 503;
  return new Response(null, { status, headers: privateMusicHeaders });
}
