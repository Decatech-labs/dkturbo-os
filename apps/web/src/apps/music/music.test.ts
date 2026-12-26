import { beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as submit } from '../../app/api/music/imports/route';
import { GET as status } from '../../app/api/music/status/route';
import { GET, HEAD } from '../../app/api/music/tracks/[id]/route';
import { getCurrentAccessProfile } from '../../lib/access-server';
import { getCurrentSession } from '../../lib/auth-server';
import { parseByteRange } from './byte-range';
import { nextTrack, shuffleTracks } from './queue';

vi.mock('../../lib/auth-server', () => ({ getCurrentSession: vi.fn() }));
vi.mock('../../lib/access-server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/access-server')>()),
  getCurrentAccessProfile: vi.fn(),
}));

const id = 'a4d458bb-1cf3-4ba7-9e36-54df5652580b';
const expiresAt = new Date(Date.now() + 60_000).toISOString();
const route = { params: Promise.resolve({ id: 'pulso' }) };
const url = 'http://localhost/api/music/tracks/pulso';

describe('private music routes', () => {
  beforeEach(() => {
    vi.mocked(getCurrentSession).mockResolvedValue({
      user: { id, email: 'test@example.test', name: 'Test' },
      session: { id: 'test-session-not-for-export', expiresAt },
    });
    vi.mocked(getCurrentAccessProfile).mockResolvedValue({
      userId: id,
      role: 'member',
      permissions: ['app.music.access'],
    });
  });

  it('requires separate import and listening grants before reading the body', async () => {
    const send = () =>
      submit(
        new Request('http://localhost/api/music/imports', {
          method: 'POST',
          headers: { 'X-DKturbo-Music': '1' },
        }),
      );
    expect((await send()).status).toBe(403);
    vi.mocked(getCurrentAccessProfile).mockResolvedValueOnce({
      userId: id,
      role: 'member',
      permissions: ['music.import'],
    });
    expect((await send()).status).toBe(403);
    vi.mocked(getCurrentAccessProfile).mockResolvedValueOnce({
      userId: id,
      role: 'member',
      permissions: ['music.import', 'app.music.access'],
    });
    expect(
      (await submit(new Request('http://localhost/api/music/imports', { method: 'POST' }))).status,
    ).toBe(403);
  });

  it('requires an authenticated session and the module permission for status and media', async () => {
    vi.mocked(getCurrentSession).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    expect((await status()).status).toBe(401);
    expect((await GET(new Request(url), route)).status).toBe(401);

    vi.mocked(getCurrentAccessProfile).mockResolvedValue({
      userId: id,
      role: 'guest',
      permissions: [],
    });
    expect((await status()).status).toBe(403);
    expect((await GET(new Request(url), route)).status).toBe(403);
  });

  it('disallows a stale session and distinguishes a transport failure', async () => {
    vi.mocked(getCurrentSession).mockResolvedValueOnce({
      user: { id, email: 'test@example.test', name: 'Test' },
      session: { id: 'old', expiresAt: '2020-01-01T00:00:00.000Z' },
    });
    expect((await status()).status).toBe(401);
    vi.mocked(getCurrentAccessProfile).mockRejectedValueOnce(new Error('API unavailable'));
    expect((await status()).status).toBe(503);
  });

  it('returns account and expiry only, with caching prohibited', async () => {
    const response = await status();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual({ accountId: id, expiresAt: Date.parse(expiresAt) });
  });

  it('serves real media bytes for a probe and a matching resumed download', async () => {
    const head = await HEAD(new Request(url, { method: 'HEAD' }), route);
    expect(head.status).toBe(200);
    expect(head.body).toBeNull();
    const length = Number(head.headers.get('content-length'));
    expect(length).toBeGreaterThan(30_000);
    const response = await GET(
      new Request(url, {
        headers: {
          Range: 'bytes=100-199',
          'If-Range': head.headers.get('etag')!,
        },
      }),
      route,
    );
    expect(response.status).toBe(206);
    expect(response.headers.get('content-type')).toBe('audio/mpeg');
    expect(response.headers.get('content-range')).toBe(`bytes 100-199/${length}`);
    expect((await response.arrayBuffer()).byteLength).toBe(100);
  });

  it('returns the full file on If-Range mismatch and rejects unsatisfiable ranges', async () => {
    const response = await GET(
      new Request(url, { headers: { Range: 'bytes=25-', 'If-Range': '"changed"' } }),
      route,
    );
    expect(response.status).toBe(200);
    expect((await response.arrayBuffer()).byteLength).toBe(
      Number(response.headers.get('content-length')),
    );
    const invalid = await GET(new Request(url, { headers: { Range: 'bytes=9999999-' } }), route);
    expect(invalid.status).toBe(416);
    expect(invalid.headers.get('content-range')).toMatch(/^bytes \*\/\d+$/);
  });
});

describe('media ranges and queue progression', () => {
  it('supports suffix and open-ended range syntax and clamps to the file size', () => {
    expect(parseByteRange('bytes=-4', 10)).toEqual({ start: 6, end: 9 });
    expect(parseByteRange('bytes=2-', 10)).toEqual({ start: 2, end: 9 });
    expect(parseByteRange('bytes=2-200', 10)).toEqual({ start: 2, end: 9 });
    expect(parseByteRange('bytes=-0', 10)).toBe(false);
  });

  it('only repeats a track on automatic advancement and wraps a repeated queue', () => {
    expect(nextTrack(['a', 'b'], 'a', 1, 'one', true)).toBe('a');
    expect(nextTrack(['a', 'b'], 'a', 1, 'one')).toBe('b');
    expect(nextTrack(['a', 'b'], 'b', 1, 'all', true)).toBe('a');
    expect(nextTrack(['a', 'b'], 'b', 1, 'off', true)).toBeUndefined();
  });

  it('keeps the active track first when shuffling without dropping queue entries', () => {
    expect(shuffleTracks(['a', 'b', 'c'], 'b', () => 0)).toEqual(['b', 'c', 'a']);
  });
});
