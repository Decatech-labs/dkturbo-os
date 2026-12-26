'use client';

import Image from 'next/image';
import { useEffect, useState, type FormEvent } from 'react';
import { Download, Heart, Play, Plus, Search, X } from 'lucide-react';

import type { MusicTrack } from './catalog';
import type { MusicLab } from './lab';
import type { LibraryPage, LibraryView, ServerQueue } from './library-types';
import type { MusicPlayer } from './player';

const views = [
  ['home', 'Inicio'],
  ['artists', 'Artistas'],
  ['albums', 'Álbumes'],
  ['songs', 'Canciones'],
  ['genres', 'Géneros'],
  ['favorites', 'Favoritos'],
  ['playlists', 'Listas'],
  ['history', 'Recientes'],
] as const;
const pageSize = 30;

export function NavidromeLibrary({ lab, player }: { lab: MusicLab; player: MusicPlayer }) {
  const [view, setView] = useState<LibraryView>('home');
  const [id, setId] = useState('');
  const [offset, setOffset] = useState(0);
  const [queryInput, setQueryInput] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<LibraryPage>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [playlistTrack, setPlaylistTrack] = useState<MusicTrack>();
  const [playlistName, setPlaylistName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const available = lab.canStream();

  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ view, id, q: query, offset: String(offset) });
    void lab
      .libraryRequest<LibraryPage>(params, undefined, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        lab.setCatalog(result.tracks);
        setPage(result);
        setError('');
      })
      .catch((failure: Error) => {
        if (!controller.signal.aborted) setError(failure.message);
      });
    return () => controller.abort();
  }, [lab, view, id, query, offset, revision, available]);

  function open(next: LibraryView, target = '') {
    setView(next);
    setId(target);
    setOffset(0);
    setPage(undefined);
    setError('');
  }

  function search(event: FormEvent) {
    event.preventDefault();
    const next = queryInput.trim();
    if (!next) return;
    if (view === 'search' && next === query) {
      setRevision((value) => value + 1);
    } else {
      setQuery(next);
      open('search');
    }
  }

  async function mutate(data: object, refresh = true) {
    if (submitting) return;
    setSubmitting(true);
    try {
      await lab.libraryRequest(undefined, data);
      setError('');
      if (refresh) setRevision((value) => value + 1);
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Operación no disponible');
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  function play(track: MusicTrack) {
    if (!player.state.queue.length && page)
      player.setQueue([...new Set(page.tracks.map(({ id }) => id))]);
    player.play(track.id);
  }

  return (
    <section className="music-panel">
      <div className="music-panel-header">
        <h2>{page?.title ?? 'Biblioteca'}</h2>
      </div>
      <nav className="music-filters" aria-label="Biblioteca musical">
        {views.map(([key, title]) => (
          <button
            key={key}
            type="button"
            className="music-button"
            aria-pressed={view === key}
            onClick={() => open(key)}
          >
            {title}
          </button>
        ))}
      </nav>
      <form className="music-filters" onSubmit={search}>
        <input
          type="search"
          aria-label="Buscar en la biblioteca"
          placeholder="Canción, álbum o artista"
          value={queryInput}
          maxLength={200}
          onChange={(event) => setQueryInput(event.target.value)}
        />
        <button className="music-button" disabled={!available || !queryInput.trim()}>
          <Search size={16} /> Buscar
        </button>
      </form>
      {view === 'playlists' && available && (
        <form
          className="music-filters"
          onSubmit={(event) => {
            event.preventDefault();
            void mutate({ action: 'createPlaylist', name: playlistName }).then((ok) => {
              if (ok) setPlaylistName('');
            });
          }}
        >
          <input
            type="search"
            aria-label="Nombre de la nueva lista"
            placeholder="Nombre de la nueva lista"
            value={playlistName}
            maxLength={120}
            onChange={(event) => setPlaylistName(event.target.value)}
          />
          <button className="music-button" disabled={!playlistName.trim() || submitting}>
            Crear lista
          </button>
        </form>
      )}
      {playlistTrack && (
        <p role="status">
          Selecciona una lista para añadir «{playlistTrack.title}».{' '}
          <button
            type="button"
            className="music-button"
            onClick={() => setPlaylistTrack(undefined)}
          >
            Cancelar
          </button>
        </p>
      )}
      {view === 'playlist' && available && page && (
        <div className="music-filters">
          <button
            type="button"
            className="music-button"
            disabled={submitting}
            onClick={() => {
              const next = window.prompt('Nuevo nombre de la lista', page.title);
              if (next?.trim()) void mutate({ action: 'renamePlaylist', id, name: next });
            }}
          >
            Renombrar
          </button>
          <button
            type="button"
            className="music-button"
            disabled={submitting}
            onClick={() => {
              if (window.confirm('¿Eliminar esta lista de reproducción?'))
                void mutate({ action: 'deletePlaylist', id }, false).then((ok) => {
                  if (ok) open('playlists');
                });
            }}
          >
            Eliminar lista
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {!available && (
        <p>La biblioteca requiere conexión con Navidrome. Puedes abrir el apartado Descargas.</p>
      )}
      {available && !page && !error && <p role="status">Cargando biblioteca…</p>}
      {available && page && (
        <>
          {view === 'history' && <p>Álbumes reproducidos recientemente según Navidrome.</p>}
          {page.items.length === 0 && page.tracks.length === 0 && (
            <p>No hay resultados en esta página.</p>
          )}
          <ul className="music-list">
            {page.items.map((entry) => (
              <li key={`${entry.view}:${entry.id}`} className="music-row">
                {entry.artwork && (
                  <Image
                    src={entry.artwork}
                    width={44}
                    height={44}
                    alt=""
                    unoptimized
                    className="music-thumbnail"
                  />
                )}
                <button
                  className="music-track-name"
                  type="button"
                  onClick={() => open(entry.view, entry.id)}
                >
                  <strong>{entry.title}</strong>
                  <small>{entry.detail}</small>
                </button>
                {entry.starred !== undefined && (
                  <button
                    type="button"
                    className="music-icon"
                    aria-label={`Favorito: ${entry.title}`}
                    aria-pressed={entry.starred}
                    disabled={submitting}
                    onClick={() =>
                      void mutate({
                        action: entry.starred ? 'unstar' : 'star',
                        id: entry.id,
                        target: entry.view,
                      })
                    }
                  >
                    <Heart size={16} />
                  </button>
                )}
                {playlistTrack && entry.view === 'playlist' && (
                  <button
                    type="button"
                    className="music-button"
                    disabled={submitting}
                    onClick={() => {
                      void mutate(
                        { action: 'appendPlaylist', id: entry.id, track: playlistTrack.id },
                        false,
                      ).then((ok) => {
                        if (ok) setPlaylistTrack(undefined);
                      });
                    }}
                  >
                    Añadir aquí
                  </button>
                )}
              </li>
            ))}
            {page.tracks.map((track, index) => (
              <li key={`${track.id}:${index}`} className="music-row">
                {track.artwork && (
                  <Image
                    src={track.artwork}
                    width={44}
                    height={44}
                    alt=""
                    unoptimized
                    className="music-thumbnail"
                  />
                )}
                <button
                  type="button"
                  className="music-track-name"
                  onClick={() => play(track)}
                  aria-label={`Reproducir ${track.title}`}
                >
                  <strong>{track.title}</strong>
                  <small>
                    {track.artist} · {track.album}
                  </small>
                </button>
                <button
                  type="button"
                  className="music-icon"
                  aria-label={`Favorito: ${track.title}`}
                  aria-pressed={track.starred}
                  disabled={submitting}
                  onClick={() =>
                    void mutate({ action: track.starred ? 'unstar' : 'star', id: track.id })
                  }
                >
                  <Heart size={16} />
                </button>
                <details>
                  <summary className="music-icon" aria-label={`Acciones de ${track.title}`}>
                    <Plus size={17} />
                  </summary>
                  <div className="music-filters">
                    <button
                      type="button"
                      className="music-button"
                      onClick={() =>
                        player.setQueue([...new Set([...player.state.queue, track.id])])
                      }
                    >
                      Añadir a la cola
                    </button>
                    <button
                      type="button"
                      className="music-button"
                      onClick={() => {
                        setPlaylistTrack(track);
                        open('playlists');
                      }}
                    >
                      Añadir a una lista
                    </button>
                    {view === 'playlist' && (
                      <button
                        type="button"
                        className="music-button"
                        disabled={submitting}
                        onClick={() =>
                          void mutate({
                            action: 'removePlaylistEntry',
                            id,
                            index: offset + index,
                            track: track.id,
                          })
                        }
                      >
                        <X size={15} /> Quitar de la lista
                      </button>
                    )}
                  </div>
                </details>
                {!lab.hasDownload(track.id) && (
                  <button
                    type="button"
                    className="music-icon"
                    disabled={lab.batchSize > 0}
                    aria-label={`Descargar ${track.title}`}
                    onClick={() => void lab.download([track.id])}
                  >
                    <Download size={16} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {page.tracks.length > 0 && (
            <div className="music-filters">
              <button
                type="button"
                className="music-button"
                onClick={() => {
                  const queue = [...new Set(page.tracks.map(({ id }) => id))];
                  player.setQueue(queue);
                  player.play(queue[0]);
                }}
              >
                <Play size={16} /> Reproducir página
              </button>
              <button
                type="button"
                className="music-button"
                disabled={lab.batchSize > 0 || page.tracks.every(({ id }) => lab.hasDownload(id))}
                onClick={() => void lab.download(page.tracks.map(({ id }) => id))}
              >
                <Download size={16} /> Descargar página
              </button>
            </div>
          )}
          {(offset > 0 || page.more) && (
            <div className="music-filters">
              <button
                type="button"
                className="music-button"
                disabled={offset === 0}
                onClick={() => {
                  setPage(undefined);
                  setOffset(offset - pageSize);
                }}
              >
                Anterior
              </button>
              <button
                type="button"
                className="music-button"
                disabled={!page.more}
                onClick={() => {
                  setPage(undefined);
                  setOffset(offset + pageSize);
                }}
              >
                Siguiente
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function QueueSync({ lab, player }: { lab: MusicLab; player: MusicPlayer }) {
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function sync(save: boolean) {
    setBusy(true);
    try {
      if (save) {
        const { queue, current, position } = player.state;
        await lab.libraryRequest(undefined, {
          action: 'saveQueue',
          tracks: queue,
          current,
          position,
        });
        setNotice('Cola guardada');
      } else {
        const queue = await lab.libraryRequest<ServerQueue>(new URLSearchParams({ view: 'queue' }));
        const ids = [...new Set(queue.tracks.map(({ id }) => id))];
        // Retain metadata without replacing the visible library page.
        lab.restoreServerQueue(
          queue.tracks,
          ids,
          ids.includes(queue.current) ? queue.current : (ids[0] ?? ''),
          ids.includes(queue.current) ? queue.position : 0,
        );
        setNotice(ids.length ? 'Cola recuperada' : 'No hay pistas en la cola guardada');
      }
    } catch (failure) {
      setNotice(failure instanceof Error ? failure.message : 'No se pudo sincronizar la cola');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="music-filters">
      <button
        type="button"
        className="music-button"
        disabled={!lab.canStream() || busy}
        onClick={() => void sync(true)}
      >
        Guardar en Navidrome
      </button>
      <button
        type="button"
        className="music-button"
        disabled={!lab.canStream() || busy}
        onClick={() => void sync(false)}
      >
        Recuperar cola
      </button>
      {notice && <small role="status">{notice}</small>}
    </div>
  );
}
