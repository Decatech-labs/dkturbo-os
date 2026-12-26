import { createHash } from 'node:crypto';
import type { MusicTrack } from './catalog';
import type { LibraryItem, LibraryPage, LibraryView, ServerQueue } from './library-types';
import { MusicServiceError, type Navidrome, validMusicId } from './navidrome';

interface Entry {
  id: string;
  name?: string;
  title?: string;
  artist?: string;
  album?: string;
  coverArt?: string;
  contentType?: string;
  suffix?: string;
  duration?: number;
  bitRate?: number;
  starred?: string;
  songCount?: number;
  albumCount?: number;
}
interface CatalogEntries {
  artist?: Entry[];
  album?: Entry[];
  song?: Entry[];
}
function revision(rows: Entry[]) {
  return createHash('sha256')
    .update(JSON.stringify(rows.map((row) => row.id)))
    .digest('hex');
}
const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
const pageSize = 30;
const queueSize = 500;
const cover = (id: unknown) =>
  validMusicId(id) ? `/api/music/artwork/${encodeURIComponent(id)}` : '';
const name = (entry: Entry) => entry.title || entry.name || 'Sin título';

export function trackFromNavidrome(entry: Entry): MusicTrack {
  const id = `nd:${entry.id}`;
  return {
    id,
    title: name(entry),
    artist: entry.artist || 'Artista desconocido',
    album: entry.album || 'Álbum desconocido',
    artwork: cover(entry.coverArt),
    url: `/api/music/tracks/${encodeURIComponent(id)}`,
    downloadUrl: `/api/music/tracks/${encodeURIComponent(id)}?download=1`,
    type: entry.contentType || 'application/octet-stream',
    format: entry.suffix?.toUpperCase() || '',
    duration: entry.duration || 0,
    ...(entry.bitRate ? { bitrate: entry.bitRate } : {}),
    starred: Boolean(entry.starred),
  };
}

function item(entry: Entry, view: LibraryItem['view']): LibraryItem {
  const artwork = cover(entry.coverArt);
  return {
    id: entry.id,
    title: name(entry),
    view,
    detail:
      entry.artist ||
      (view === 'artist' ? `${entry.albumCount ?? 0} álbumes` : `${entry.songCount ?? 0} pistas`),
    ...(artwork ? { artwork } : {}),
    ...(view === 'album' || view === 'artist' ? { starred: Boolean(entry.starred) } : {}),
  };
}

export function remoteSongId(id: unknown) {
  if (typeof id !== 'string' || !id.startsWith('nd:') || !validMusicId(id.slice(3)))
    throw new MusicServiceError(400);
  return id.slice(3);
}

const views: readonly LibraryView[] = [
  'home',
  'artists',
  'albums',
  'songs',
  'genres',
  'search',
  'favorites',
  'playlists',
  'artist',
  'album',
  'genre',
  'playlist',
  'history',
];

export async function readLibrary(api: Navidrome, request: Request): Promise<LibraryPage> {
  const params = new URL(request.url).searchParams;
  const view = params.get('view') ?? 'home';
  const id = params.get('id') ?? '';
  const query = params.get('q')?.trim() ?? '';
  const offset = Number(params.get('offset') ?? 0);
  if (
    !views.includes(view as LibraryView) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > 1_000_000 ||
    query.length > 200 ||
    id.length > 200
  )
    throw new MusicServiceError(400);
  const localPage = (
    rows: Entry[] = [],
    songs: Entry[] = [],
    kind: LibraryItem['view'] = 'album',
  ) => ({
    items: rows.slice(offset, offset + pageSize).map((entry) => item(entry, kind)),
    tracks: songs.slice(offset, offset + pageSize).map(trackFromNavidrome),
    more: Math.max(rows.length, songs.length) > offset + pageSize,
  });
  const signal = request.signal;

  function collection(entry: Omit<Entry, 'album'>, rows: Entry[] = []): LibraryPage {
    const all = params.get('all') === '1';
    if (all && rows.length > 5000) throw new MusicServiceError(413);
    return {
      title: name(entry),
      artwork: cover(entry.coverArt),
      artist: entry.artist ?? '',
      count: rows.length,
      duration: rows.reduce((sum, row) => sum + (row.duration ?? 0), 0),
      version: revision(rows),
      ...(all
        ? { items: [], tracks: rows.map(trackFromNavidrome), more: false }
        : localPage([], rows)),
    };
  }
  switch (view) {
    case 'artists':
    case 'songs':
    case 'search': {
      const artists = view !== 'songs';
      const albums = view === 'search';
      const songs = view !== 'artists';
      const { searchResult3: data = {} } = await api.json<{ searchResult3?: CatalogEntries }>(
        'search3',
        {
          query: view === 'search' ? normalize(query) : '',
          artistCount: artists ? pageSize : 0,
          artistOffset: offset,
          albumCount: albums ? pageSize : 0,
          albumOffset: offset,
          songCount: songs ? pageSize : 0,
          songOffset: offset,
        },
        signal,
      );
      const { artist = [], album = [], song = [] } = data;
      const lists =
        view === 'search'
          ? ((
              await api.json<{ playlists?: { playlist?: Entry[] } }>('getPlaylists', {}, signal)
            ).playlists?.playlist
              ?.filter((list) => normalize(name(list)).includes(normalize(query)))
              .slice(offset, offset + pageSize) ?? [])
          : [];
      return {
        items: [
          ...lists.map((entry) => item(entry, 'playlist')),
          ...artist.map((entry) => item(entry, 'artist')),
          ...album.map((entry) => item(entry, 'album')),
        ],
        tracks: song.map(trackFromNavidrome),
        more: Math.max(lists.length, artist.length, album.length, song.length) >= pageSize,
      };
    }
    case 'home':
    case 'albums':
    case 'history': {
      const { albumList2 } = await api.json<{ albumList2?: { album?: Entry[] } }>(
        'getAlbumList2',
        {
          type: view === 'home' ? 'newest' : view === 'history' ? 'recent' : 'alphabeticalByName',
          size: pageSize,
          offset,
        },
        signal,
      );
      const albums = albumList2?.album ?? [];
      const recent =
        view === 'home' && offset === 0
          ? ((
              await api.json<{ albumList2?: { album?: Entry[] } }>(
                'getAlbumList2',
                { type: 'recent', size: 8 },
                signal,
              )
            ).albumList2?.album ?? [])
          : [];
      return {
        recent: recent.map((entry) => item(entry, 'album')),
        items: albums.map((entry) => item(entry, 'album')),
        tracks: [],
        more: albums.length >= pageSize,
      };
    }
    case 'favorites': {
      const { starred2 } = await api.json<{ starred2?: CatalogEntries }>('getStarred2', {}, signal);
      const songs = localPage(starred2?.album, starred2?.song);
      const artists = localPage(starred2?.artist, [], 'artist');
      return {
        ...songs,
        items: [...artists.items, ...songs.items],
        more: songs.more || artists.more,
      };
    }
    case 'playlists': {
      const { playlists } = await api.json<{ playlists?: { playlist?: Entry[] } }>(
        'getPlaylists',
        {},
        signal,
      );
      return localPage(playlists?.playlist, [], 'playlist');
    }
    case 'genres': {
      const { genres } = await api.json<{
        genres?: { genre?: { value: string; songCount: number }[] };
      }>('getGenres', {}, signal);
      return localPage(
        genres?.genre?.map(({ value, songCount }) => ({ id: value, name: value, songCount })),
        [],
        'genre',
      );
    }
    case 'genre': {
      if (!id) throw new MusicServiceError(400);
      const { songsByGenre } = await api.json<{ songsByGenre?: { song?: Entry[] } }>(
        'getSongsByGenre',
        { genre: id, count: pageSize, offset },
        signal,
      );
      const songs = songsByGenre?.song ?? [];
      return {
        title: id,
        items: [],
        tracks: songs.map(trackFromNavidrome),
        more: songs.length >= pageSize,
      };
    }
    case 'artist': {
      if (!validMusicId(id)) throw new MusicServiceError(400);
      const { artist } = await api.json<{ artist: Entry & { album?: Entry[] } }>(
        'getArtist',
        { id },
        signal,
      );
      return { title: name(artist), ...localPage(artist.album) };
    }
    case 'album': {
      if (!validMusicId(id)) throw new MusicServiceError(400);
      const { album } = await api.json<{ album: Omit<Entry, 'album'> & { song?: Entry[] } }>(
        'getAlbum',
        { id },
        signal,
      );
      return collection(album, album.song);
    }
    case 'playlist': {
      if (!validMusicId(id)) throw new MusicServiceError(400);
      const { playlist } = await api.json<{ playlist: Entry & { entry?: Entry[] } }>(
        'getPlaylist',
        { id },
        signal,
      );
      return collection(playlist, playlist.entry);
    }
    default:
      throw new MusicServiceError(400);
  }
}

export async function readServerQueue(api: Navidrome, signal: AbortSignal): Promise<ServerQueue> {
  const { playQueue } = await api.json<{
    playQueue?: { entry?: Entry[]; current?: string; position?: number };
  }>('getPlayQueue', {}, signal);
  return {
    tracks: (playQueue?.entry ?? []).slice(0, queueSize).map(trackFromNavidrome),
    current: validMusicId(playQueue?.current) ? `nd:${playQueue.current}` : '',
    position: Math.max(0, (playQueue?.position ?? 0) / 1000),
  };
}

export async function mutateLibrary(api: Navidrome, request: Request) {
  if (
    request.headers.get('x-dkturbo-music') !== '1' ||
    !request.headers.get('content-type')?.startsWith('application/json')
  )
    throw new MusicServiceError(403);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') throw new MusicServiceError(400);
  const { action, id, name, tracks, current, position, index, time } = body;
  const signal = request.signal;
  const title = typeof name === 'string' && name.trim() && name.length <= 120 ? name.trim() : null;

  function songIds() {
    if (!Array.isArray(tracks) || !tracks.length || tracks.length > 5000)
      throw new MusicServiceError(400);
    return tracks.map(remoteSongId);
  }
  switch (action) {
    case 'addSelection':
    case 'moveEntry':
    case 'deduplicate': {
      if (!validMusicId(id)) throw new MusicServiceError(400);
      const { playlist } = await api.json<{ playlist: { entry?: Entry[] } }>(
        'getPlaylist',
        { id },
        signal,
      );
      const rows = playlist.entry ?? [];
      const original = rows.map((row) => row.id);
      if (action === 'addSelection') {
        const existing = new Set(original);
        const additions =
          body.allowDuplicates === true
            ? songIds()
            : [...new Set(songIds())].filter((song) => !existing.has(song));
        if (!additions.length) return;
        return api.json('updatePlaylist', { playlistId: id, songIdToAdd: additions }, signal, true);
      }
      if (body.version !== revision(rows)) throw new MusicServiceError(409);
      if (rows.length > 5000) throw new MusicServiceError(413);
      let ordered = [...new Set(original)];
      if (action === 'moveEntry') {
        const to = body.to;
        if (![index, to].every((n) => Number.isSafeInteger(n) && n >= 0 && n < rows.length))
          throw new MusicServiceError(400);
        ordered = original.slice();
        ordered.splice(to, 0, ordered.splice(index, 1)[0]!);
      }
      if (!ordered.length || ordered.some((id) => !validMusicId(id)))
        throw new MusicServiceError(400);
      return api.json('createPlaylist', { playlistId: id, songId: ordered }, signal, true);
    }
    case 'star':
    case 'unstar': {
      if (body.target === 'album' || body.target === 'artist') {
        if (!validMusicId(id)) throw new MusicServiceError(400);
        return api.json(
          action,
          body.target === 'album' ? { albumId: id } : { artistId: id },
          signal,
          true,
        );
      }
      return api.json(action, { id: remoteSongId(id) }, signal, true);
    }
    case 'listen':
      if (!Number.isSafeInteger(time) || time <= 0 || time > Date.now() + 60000)
        throw new MusicServiceError(400);
      return api.json('scrobble', { id: remoteSongId(id), time, submission: true }, signal, true);
    case 'createPlaylist':
      if (!title) throw new MusicServiceError(400);
      return api.json(
        'createPlaylist',
        { name: title, ...(tracks ? { songId: songIds() } : {}) },
        signal,
        true,
      );
    case 'renamePlaylist':
    case 'appendPlaylist':
    case 'removePlaylistEntry':
    case 'deletePlaylist': {
      if (!validMusicId(id)) throw new MusicServiceError(400);
      if (action === 'deletePlaylist') return api.json('deletePlaylist', { id }, signal, true);
      if (action === 'renamePlaylist' && title)
        return api.json('updatePlaylist', { playlistId: id, name: title }, signal, true);
      if (action === 'appendPlaylist')
        return api.json(
          'updatePlaylist',
          { playlistId: id, songIdToAdd: remoteSongId(body.track) },
          signal,
          true,
        );
      if (action === 'removePlaylistEntry' && Number.isSafeInteger(index) && index >= 0) {
        const { playlist } = await api.json<{ playlist: { entry?: Entry[] } }>(
          'getPlaylist',
          { id },
          signal,
        );
        if (playlist.entry?.[index]?.id !== remoteSongId(body.track))
          throw new MusicServiceError(409);
        return api.json(
          'updatePlaylist',
          { playlistId: id, songIndexToRemove: index },
          signal,
          true,
        );
      }
      throw new MusicServiceError(400);
    }
    case 'saveQueue': {
      if (
        !Array.isArray(tracks) ||
        tracks.length > queueSize ||
        !Number.isFinite(position) ||
        position < 0 ||
        position > 86400
      )
        throw new MusicServiceError(400);
      const ids = tracks.map(remoteSongId);
      const selected = tracks.includes(current) ? remoteSongId(current) : ids[0];
      return api.json(
        'savePlayQueue',
        selected ? { id: ids, current: selected, position: Math.round(position * 1000) } : {},
        signal,
        true,
      );
    }
    default:
      throw new MusicServiceError(400);
  }
}
