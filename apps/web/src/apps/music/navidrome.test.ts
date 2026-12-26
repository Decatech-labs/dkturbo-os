import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET as library, POST as write } from '../../app/api/music/library/route';
import { GET as status } from '../../app/api/music/status/route';
import { GET as track } from '../../app/api/music/tracks/[id]/route';
import { GET as artwork } from '../../app/api/music/artwork/[id]/route';
import { checkMusicAccess } from './access';

vi.mock('./access', () => ({
  checkMusicAccess: vi.fn(),
  privateMusicHeaders: { 'Cache-Control': 'private, no-store, no-transform' },
}));

const base = 'https://dkturbo.test/api/music';
const expiresAt = 9999999999999;
const song = {
  id: 'song-a',
  title: 'Canción',
  artist: 'Artista',
  album: 'Álbum',
  coverArt: 'mf-song_1',
  contentType: 'audio/mpeg',
  path: '/private/library/song.mp3',
};
const envelope = (data: object = {}) =>
  Response.json({ 'subsonic-response': { status: 'ok', ...data } });
const open = (path: string, init?: RequestInit) => new Request(base + path, init);
const change = (data: object) =>
  open('/library', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-dkturbo-music': '1' },
    body: JSON.stringify(data),
  });

let directory: string;
let credentials: string;
const upstream = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>();

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dkturbo-navidrome-'));
  credentials = join(directory, 'users.json');
  await writeFile(
    credentials,
    JSON.stringify({
      alice: { username: 'music-alice', password: 'mock-password-a' },
      bob: { username: 'music-bob', password: 'mock-password-b' },
    }),
  );
  vi.stubEnv('MUSIC_NAVIDROME_URL', 'http://navidrome:4533');
  vi.stubEnv('MUSIC_NAVIDROME_USERS_FILE', credentials);
  upstream.mockReset().mockImplementation(async () => envelope());
  vi.stubGlobal('fetch', upstream);
  vi.mocked(checkMusicAccess).mockResolvedValue({ status: 200, accountId: 'alice', expiresAt });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await rm(directory, { recursive: true, force: true });
});

describe('private Navidrome integration', () => {
  it('paginates the catalog, exposes sanitized metadata and binds credentials to the authenticated user', async () => {
    upstream.mockResolvedValueOnce(envelope({ searchResult3: { song: [song] } }));
    const response = await library(open('/library?view=songs&offset=30&user=bob'));
    expect(await response.json()).toMatchObject({
      tracks: [{ id: 'nd:song-a', artwork: '/api/music/artwork/mf-song_1', title: 'Canción' }],
    });
    const [url, options] = upstream.mock.calls[0]!;
    expect(url.pathname).toBe('/rest/search3.view');
    expect(url.searchParams.get('songOffset')).toBe('30');
    expect(url.searchParams.get('u')).toBe('music-alice');
    expect(url.searchParams.has('p')).toBe(false);
    expect(options.redirect).toBe('error');

    upstream.mockResolvedValueOnce(envelope({ searchResult3: { song: [song] } }));
    vi.mocked(checkMusicAccess).mockResolvedValue({ status: 200, accountId: 'bob', expiresAt });
    expect(JSON.stringify(await (await library(open('/library?view=songs'))).json())).not.toContain(
      '/private/',
    );
    expect(upstream.mock.calls[1]![0].searchParams.get('u')).toBe('music-bob');
  });

  it('denies access before any upstream call and rejects shared or missing identities', async () => {
    vi.mocked(checkMusicAccess).mockResolvedValueOnce({ status: 401 });
    expect(
      (await artwork(open('/artwork/a'), { params: Promise.resolve({ id: 'a' }) })).status,
    ).toBe(401);
    vi.mocked(checkMusicAccess).mockResolvedValueOnce({
      status: 200,
      accountId: 'absent',
      expiresAt,
    });
    expect((await library(open('/library'))).status).toBe(403);
    await writeFile(
      credentials,
      JSON.stringify({
        alice: { username: 'shared', password: 'a' },
        bob: { username: 'SHARED', password: 'b' },
      }),
    );
    expect((await library(open('/library'))).status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('relays original ranged audio and drops upstream headers containing private data', async () => {
    upstream.mockResolvedValueOnce(
      new Response(new Uint8Array([3, 4]), {
        status: 206,
        headers: {
          'content-type': 'audio/mpeg',
          'content-range': 'bytes 2-3/8',
          'content-length': '2',
          'last-modified': 'Wed, 01 Jan 2025 00:00:00 GMT',
          'set-cookie': 'upstream=private',
        },
      }),
    );
    const route = { params: Promise.resolve({ id: 'nd:song-a' }) };
    const response = await track(
      open('/tracks/nd:song-a?download=1', {
        headers: { Range: 'bytes=2-', 'If-Range': 'Wed, 01 Jan 2025 00:00:00 GMT' },
      }),
      route,
    );
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 2-3/8');
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([3, 4]));
    const [url, options] = upstream.mock.calls[0]!;
    expect(url.pathname).toBe('/rest/download.view');
    expect(url.searchParams.get('format')).toBe('raw');
    expect(new Headers(options.headers).get('range')).toBe('bytes=2-');
  });

  it('passes through 416, renegotiates a mismatched validator and blocks HTML as audio or artwork', async () => {
    const route = { params: Promise.resolve({ id: 'nd:song-a' }) };
    upstream.mockResolvedValueOnce(
      new Response(null, { status: 416, headers: { 'content-range': 'bytes */8' } }),
    );
    expect(
      (await track(open('/tracks/nd:song-a', { headers: { Range: 'bytes=100-' } }), route)).status,
    ).toBe(416);

    upstream
      .mockResolvedValueOnce(
        new Response('partial', {
          status: 206,
          headers: {
            'content-type': 'audio/mpeg',
            etag: '"new"',
            'content-range': 'bytes 2-3/8',
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response('whole', { headers: { 'content-type': 'audio/mpeg', etag: '"new"' } }),
      );
    const full = await track(
      open('/tracks/nd:song-a', { headers: { Range: 'bytes=2-', 'If-Range': '"old"' } }),
      route,
    );
    expect(full.status).toBe(200);
    expect(await full.text()).toBe('whole');
    expect(new Headers(upstream.mock.calls[2]![1].headers).has('range')).toBe(false);
    upstream.mockResolvedValueOnce(
      new Response('<html>', { headers: { 'content-type': 'text/html' } }),
    );
    expect(
      (await artwork(open('/artwork/a'), { params: Promise.resolve({ id: 'a' }) })).status,
    ).toBe(404);
  });

  it('uses native writes for favorites, playlists, queue and listens with strict input validation', async () => {
    expect((await write(change({ action: 'star', id: 'nd:song-a' }))).status).toBe(204);
    expect(
      (await write(change({ action: 'appendPlaylist', id: 'list-a', track: 'nd:song-a' }))).status,
    ).toBe(204);
    expect(
      (
        await write(
          change({
            action: 'saveQueue',
            tracks: ['nd:song-a'],
            current: 'nd:song-a',
            position: 2.5,
          }),
        )
      ).status,
    ).toBe(204);
    const time = Date.now();
    expect((await write(change({ action: 'listen', id: 'nd:song-a', time }))).status).toBe(204);
    expect(upstream.mock.calls.map(([url]) => url.pathname)).toEqual([
      '/rest/star.view',
      '/rest/updatePlaylist.view',
      '/rest/savePlayQueue.view',
      '/rest/scrobble.view',
    ]);
    const queueForm = upstream.mock.calls[2]![1].body as URLSearchParams;
    expect(queueForm.get('position')).toBe('2500');
    expect(queueForm.get('current')).toBe('song-a');
    expect((await write(change({ action: 'star', id: 'nd:../../ping' }))).status).toBe(400);
    expect(
      (await write(open('/library', { method: 'POST', body: JSON.stringify({ action: 'star' }) })))
        .status,
    ).toBe(403);
  });

  it('rejects stale reorders, appends unique songs and pages large albums', async () => {
    const entries = [song, { ...song, id: 'song-b' }];
    upstream.mockResolvedValueOnce(envelope({ playlist: { entry: entries } }));
    expect(
      (await write(change({ action: 'moveEntry', id: 'list', index: 0, to: 1, version: 'old' })))
        .status,
    ).toBe(409);
    upstream.mockResolvedValueOnce(envelope({ playlist: { entry: entries } }));
    expect(
      (
        await write(
          change({
            action: 'addSelection',
            id: 'list',
            tracks: ['nd:song-a', 'nd:song-c', 'nd:song-c'],
          }),
        )
      ).status,
    ).toBe(204);
    expect((upstream.mock.calls.at(-1)![1].body as URLSearchParams).getAll('songIdToAdd')).toEqual([
      'song-c',
    ]);
    const album = {
      name: 'Largo',
      song: Array.from({ length: 67 }, (_, i) => ({ ...song, id: 't' + i })),
    };
    upstream.mockResolvedValueOnce(envelope({ album })).mockResolvedValueOnce(envelope({ album }));
    expect(
      (await (await library(open('/library?view=album&id=a&offset=60'))).json()).tracks,
    ).toHaveLength(7);
    expect(
      (await (await library(open('/library?view=album&id=a&all=1'))).json()).tracks,
    ).toHaveLength(67);
  });
  it('groups matching playlists and folds accents before calling search3', async () => {
    upstream
      .mockResolvedValueOnce(envelope({ searchResult3: { song: [song] } }))
      .mockResolvedValueOnce(
        envelope({
          playlists: {
            playlist: [
              { id: 'one', name: 'Órbita' },
              { id: 'two', name: 'Pulso' },
            ],
          },
        }),
      );
    const page = await (await library(open('/library?view=search&q=ÓRbiTa'))).json();
    expect(upstream.mock.calls[0]![0].searchParams.get('query')).toBe('orbita');
    expect(page.items.map((row: { id: string }) => row.id)).toEqual(['one']);
  });

  it('distinguishes upstream failure from permission revocation', async () => {
    upstream.mockRejectedValueOnce(new TypeError('network'));
    expect(await (await status(open('/status'))).json()).toMatchObject({
      upstream: { available: false },
    });
    upstream.mockResolvedValueOnce(envelope({ status: 'failed', error: { code: 40 } }));
    expect((await status(open('/status'))).status).toBe(403);
  });
});
