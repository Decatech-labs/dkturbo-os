'use client';
import Image from 'next/image';
import { useEffect, useState, useRef, type ReactNode } from 'react';
import {
  DndContext,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  closestCenter,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import {
  Album,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Disc3,
  Download,
  Ellipsis,
  Heart,
  House,
  Library,
  ListMusic,
  ListPlus,
  Mic2,
  Music2,
  Play,
  Plus,
  Search,
  Settings2,
  Sparkles,
  Tags,
  X,
} from 'lucide-react';
import type { MusicTrack } from './catalog';
import type { MusicLab } from './lab';
import type { LibraryItem, LibraryPage, LibraryView, ServerQueue } from './library-types';
import type { MusicPlayer } from './player';
import { Imports } from './imports';
import { PlaylistPicker, Sheet, SortableTrack } from './collection-tools';

const tabs = [
  ['home', 'Inicio', House],
  ['albums', 'Biblioteca', Library],
  ['playlists', 'Listas', ListMusic],
  ['imports', 'Incorporar', Plus],
  ['downloads', 'Descargas', Download],
  ['queue', 'Cola', Disc3],
  ['settings', 'Ajustes', Settings2],
] as const;
const categories = [
  ['albums', 'Álbumes', Album],
  ['artists', 'Artistas', Mic2],
  ['songs', 'Canciones', Music2],
  ['genres', 'Géneros', Tags],
  ['favorites', 'Favoritos', Heart],
  ['history', 'Recientes', Clock3],
] as const;
const time = (duration: number) =>
  Math.floor(duration / 60) + ':' + String(Math.floor(duration % 60)).padStart(2, '0');
type View = LibraryView | 'imports' | 'downloads' | 'settings' | 'queue';
type Route = { view: View; id: string; offset: number; q: string };
const initial: Route = { view: 'home', id: '', offset: 0, q: '' };
type Props = {
  lab: MusicLab;
  player: MusicPlayer;
  importing: boolean;
  downloads: ReactNode;
  queue: ReactNode;
  settings: ReactNode;
  now: (expand: () => void) => ReactNode;
  expanded: ReactNode;
};
const groupName = { artist: 'Artistas', playlist: 'Listas', album: 'Álbumes', genre: 'Géneros' };
const groupKeys = ['artist', 'album', 'playlist', 'genre'] as const;
function Art({ src, small = false }: { src?: string | undefined; small?: boolean }) {
  const [failed, fail] = useState(false);
  return (
    <span className={small ? 'dk-art small' : 'dk-art'}>
      {src && !failed ? (
        <Image
          alt=""
          width={small ? 48 : 320}
          height={small ? 48 : 320}
          loading="lazy"
          unoptimized
          src={src + (small ? '?size=small' : '')}
          onError={() => fail(true)}
        />
      ) : (
        <Disc3 aria-hidden size={small ? 23 : 48} />
      )}
    </span>
  );
}

export function NavidromeLibrary({
  lab,
  player,
  importing,
  downloads,
  queue,
  settings,
  now,
  expanded,
}: Props) {
  const [route, setRoute] = useState<Route>(initial);
  const { view, id, offset, q } = route;
  const operation = useRef(0);
  const history = useRef<Route[]>([]);
  const [input, setInput] = useState('');
  const [page, setPage] = useState<LibraryPage>();
  const [revision, refresh] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selected, select] = useState<Record<string, MusicTrack>>({});
  const [choosing, choose] = useState(false);
  const [picker, pick] = useState<string[]>();
  const [focus, show] = useState<{ track: MusicTrack; index: number }>();
  const [full, expand] = useState(false);
  const [lyrics, setLyrics] = useState('');
  const [listName, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [suggest, suggesting] = useState(false);
  const available = lab.canStream();
  const isCollection = view === 'playlist' || view === 'album';
  const isLibrary =
    categories.some(([key]) => key === view) || ['album', 'genre', 'artist'].includes(view);
  const isRemote = !['imports', 'queue', 'downloads', 'settings'].includes(view);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const recent = lab.recentQueries;
  const count = Object.keys(selected).length;
  const track = player.current;

  useEffect(() => {
    if (!available || !isRemote) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ view, id, q, offset: String(offset) });
    const timer = setTimeout(
      () =>
        void lab
          .libraryRequest<LibraryPage>(params, undefined, controller.signal)
          .then((result) => {
            if (controller.signal.aborted) return;
            lab.setCatalog(result.tracks);
            setPage(result);
            setError('');
            setName(result.title ?? '');
          })
          .catch((e) => {
            if (!controller.signal.aborted) setError(e.message);
          }),
      view === 'search' ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [lab, available, isRemote, view, id, q, offset, revision]);

  useEffect(() => {
    if (!full || !track || !available) return;
    const controller = new AbortController();
    void lab
      .libraryRequest<{ lyrics: string }>(
        new URLSearchParams({ view: 'lyrics', id: track.id }),
        undefined,
        controller.signal,
      )
      .then((data) => {
        if (!controller.signal.aborted) setLyrics(data.lyrics);
      })
      .catch(() => {});
    return () => {
      controller.abort();
      setLyrics('');
    };
  }, [full, track?.id, available, lab]);

  function navigate(next: Route, remember = true) {
    operation.current++;
    if (remember && !(next.view === 'search' && view === 'search'))
      history.current = [...history.current.slice(-15), route];
    if (view === 'search' && q && next.view !== 'search') lab.rememberQuery(q);
    if (next.view !== view || next.id !== id || next.q !== q) {
      select({});
      choose(false);
    }
    setInput(next.view === 'search' ? next.q : '');
    setRoute(next);

    setPage(undefined);
    setError('');
    setNotice('');
    suggesting(false);
    if (next.view === view && next.id === id && next.q === q && next.offset === offset)
      refresh((n) => n + 1);
    if (next.view !== 'search') window.scrollTo({ top: 0 });
  }
  function open(view: View, id = '', q = '') {
    navigate({ view, id, q, offset: 0 });
  }
  function back() {
    navigate(history.current.pop() ?? initial, false);
  }
  function search(text: string) {
    if (text.trim() !== q || view !== 'search')
      navigate(text.trim() ? { ...initial, view: 'search', q: text.trim() } : initial);
    setInput(text);
  }
  async function mutate(data: object, done?: () => void) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await lab.libraryRequest(undefined, data);
      refresh((n) => n + 1);
      done?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function all() {
    if (!page) return [];
    if (!isCollection || page.tracks.length === page.count) return page.tracks;
    const result = await lab.libraryRequest<LibraryPage>(
      new URLSearchParams({ view, id, all: '1' }),
    );
    if (result.version !== page.version)
      throw new Error('La colección ha cambiado. Actualízala para continuar.');
    return result.tracks;
  }
  async function batch(action: 'play' | 'download' | 'lists', start?: string) {
    if (busy) return;
    const active = ++operation.current;
    setBusy(true);
    try {
      const tracks = count && !start ? Object.values(selected) : await all();
      if (active !== operation.current || !tracks.length) return;
      const ids = tracks.map((t) => t.id);
      lab.setCatalog([...tracks, ...(page?.tracks ?? [])]);
      if (action === 'play') {
        player.setQueue([...new Set(ids)]);
        player.play(start ?? ids[0]);
      }
      if (action === 'lists') pick(ids);
      if (action === 'download') void lab.download(ids);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function favorite(t: MusicTrack) {
    void mutate({ action: t.starred ? 'unstar' : 'star', id: t.id }, () =>
      lab.updateFavorite(t.id, !t.starred),
    );
  }
  function insert(t: MusicTrack, next: boolean) {
    const queue = player.state.queue.filter((id) => id !== t.id);
    queue.splice(next ? queue.indexOf(player.state.current) + 1 : queue.length, 0, t.id);
    player.setQueue(queue);
    show(undefined);
    setNotice(next ? 'Sonará a continuación' : 'Añadida a la cola');
  }
  function cards(items: LibraryItem[], strip = false) {
    return (
      <div className={'dk-grid' + (strip ? ' strip' : '')}>
        {items.map((item) => (
          <div key={item.view + item.id} className={'dk-tile ' + item.view}>
            <button data-result className="dk-card" onClick={() => open(item.view, item.id)}>
              {item.view !== 'genre' && <Art src={item.artwork} />}
              <strong>{item.title}</strong>
              <small>{item.detail}</small>
            </button>
            {item.starred !== undefined && (
              <button
                className="music-icon dk-star"
                aria-label={'Favorito: ' + item.title}
                aria-pressed={item.starred}
                disabled={busy}
                onClick={() =>
                  void mutate({
                    action: item.starred ? 'unstar' : 'star',
                    target: item.view,
                    id: item.id,
                  })
                }
              >
                <Heart size={16} />
              </button>
            )}
          </div>
        ))}
      </div>
    );
  }
  function rows(tracks: MusicTrack[]) {
    return (
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={({ active, over }) => {
          if (over && over.id !== active.id)
            void mutate({
              action: 'moveEntry',
              id,
              version: page?.version,
              index: Number(active.id),
              to: Number(over.id),
            });
        }}
      >
        <SortableContext
          items={tracks.map((_, i) => String(offset + i))}
          strategy={verticalListSortingStrategy}
        >
          <ol className="music-list dk-songs">
            {tracks.map((t, i) => {
              const row = (
                <>
                  {choosing && (
                    <input
                      type="checkbox"
                      checked={!!selected[t.id]}
                      aria-label={'Seleccionar ' + t.title}
                      onChange={() => {
                        const copy = { ...selected };
                        if (copy[t.id]) delete copy[t.id];
                        else copy[t.id] = t;
                        select(copy);
                      }}
                    />
                  )}
                  <Art src={t.artwork} small />
                  <button
                    data-result
                    className="music-track-name"
                    aria-current={player.state.current === t.id ? 'true' : undefined}
                    aria-label={'Reproducir ' + t.title}
                    onClick={() => {
                      if (q) lab.rememberQuery(q);
                      void batch('play', t.id);
                    }}
                  >
                    <strong>{t.title}</strong>
                    <small>
                      {t.artist} · {t.album}
                    </small>
                  </button>
                  {lab.hasDownload(t.id) && <Check size={16} aria-label="Descargada" />}
                  <small className="dk-duration">{time(t.duration)}</small>
                  <button
                    className="music-icon"
                    aria-label={'Favorito: ' + t.title}
                    aria-pressed={t.starred}
                    disabled={busy}
                    onClick={() => favorite(t)}
                  >
                    <Heart size={17} />
                  </button>
                  <button
                    className="music-icon"
                    aria-label={'Acciones de ' + t.title}
                    onClick={() => show({ track: t, index: offset + i })}
                  >
                    <Ellipsis size={20} />
                  </button>
                </>
              );
              return view === 'playlist' ? (
                <SortableTrack key={offset + i} title={t.title} id={String(offset + i)}>
                  {row}
                </SortableTrack>
              ) : (
                <li className="music-row" key={t.id}>
                  {row}
                </li>
              );
            })}
          </ol>
        </SortableContext>
      </DndContext>
    );
  }
  const title = page?.title ?? [...categories, ...tabs].find(([key]) => key === view)?.[1];
  const recentItems = page?.recent ?? [];
  const lead = recentItems[0] ?? page?.items[0];
  const actionBar = page && page.tracks.length > 0 && (
    <div className="music-filters dk-actions">
      <button className="music-button primary" disabled={busy} onClick={() => void batch('play')}>
        <Play size={16} fill="currentColor" /> Reproducir{count ? ' · ' + count : ''}
      </button>
      <button
        className="music-button"
        disabled={busy || lab.batchSize > 0}
        onClick={() => void batch('download')}
      >
        <Download size={16} /> Descargar
      </button>
      <button className="music-button" disabled={busy} onClick={() => void batch('lists')}>
        <ListPlus size={18} /> A listas
      </button>
      <button
        className="music-button"
        onClick={() => {
          choose(!choosing);
          select({});
        }}
      >
        {choosing ? 'Cancelar' : 'Seleccionar'}
      </button>
      {choosing && (
        <button
          className="music-button"
          onClick={() =>
            select({ ...selected, ...Object.fromEntries(page.tracks.map((t) => [t.id, t])) })
          }
        >
          Toda la página
        </button>
      )}
    </div>
  );
  return (
    <>
      <div className="dk-layout">
        <nav className="dk-rail" aria-label="Música">
          {tabs
            .filter(([key]) => key !== 'imports' || importing)
            .map(([key, title, Icon]) => (
              <button
                key={key}
                aria-current={
                  view === key ||
                  (key === 'albums' && isLibrary) ||
                  (key === 'playlists' && view === 'playlist')
                    ? 'page'
                    : undefined
                }
                onClick={(event) => {
                  event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                  open(key);
                }}
              >
                <Icon size={20} />
                {title}
              </button>
            ))}
        </nav>
        <div className="dk-main">
          <div className="dk-tools">
            <button
              className="music-icon"
              aria-label="Cola"
              aria-pressed={view === 'queue'}
              onClick={() => open('queue')}
            >
              <ListMusic size={20} />
            </button>
            <button
              className="music-icon"
              aria-label="Ajustes"
              aria-pressed={view === 'settings'}
              onClick={() => open('settings')}
            >
              <Settings2 size={20} />
            </button>
          </div>
          <div className="dk-top" hidden={view === 'imports'}>
            {(isCollection || ['search', 'genre', 'artist'].includes(view)) && (
              <button aria-label="Volver" className="music-icon" onClick={back}>
                <ArrowLeft size={20} />
              </button>
            )}
            <label className="dk-search">
              <Search size={18} />
              <input
                aria-label="Buscar en la biblioteca"
                type="search"
                maxLength={200}
                value={input}
                placeholder="Buscar en tu biblioteca"
                onFocus={() => suggesting(true)}
                onBlur={(e) => {
                  if (!(e.relatedTarget as HTMLElement | null)?.closest('.dk-history'))
                    suggesting(false);
                }}
                onChange={(e) => search(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    search('');
                    suggesting(false);
                  }
                  if (e.key === 'Enter' && q) lab.rememberQuery(q);
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    document.querySelector<HTMLElement>('[data-result]')?.focus();
                  }
                }}
              />
            </label>
          </div>
          {suggest && !input && recent.length > 0 && (
            <div className="music-filters dk-history" onMouseDown={(e) => e.preventDefault()}>
              {recent.map((query) => (
                <button
                  data-result
                  className="music-button"
                  key={query}
                  onClick={() => search(query)}
                >
                  <Clock3 size={15} />
                  {query}
                </button>
              ))}
              <button className="music-button" onClick={() => lab.rememberQuery('')}>
                Borrar historial
              </button>
            </div>
          )}
          {isLibrary && (
            <nav className="dk-chips" aria-label="Explorar biblioteca">
              {categories.map(([key, label, Icon]) => (
                <button
                  key={key}
                  className="music-button"
                  aria-pressed={key === view}
                  onClick={(event) => {
                    event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                    open(key);
                  }}
                >
                  <Icon size={16} />
                  {label}
                </button>
              ))}
            </nav>
          )}
          {error && (
            <p role="alert" className="music-alert">
              {error}{' '}
              <button className="music-button" onClick={() => refresh((n) => n + 1)}>
                Actualizar
              </button>
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
          {view === 'settings' && settings}
          {view === 'downloads' && downloads}
          {view === 'queue' && queue}
          {view === 'imports' && importing && <Imports initial={q} onPublished={search} />}
          {isRemote && !available && (
            <button className="music-button" onClick={() => open('downloads')}>
              Escuchar mis descargas
            </button>
          )}
          {isRemote && available && !page && !error && (
            <div className="dk-loading" role="status">
              Buscando en tu biblioteca…
            </div>
          )}
          {isRemote && available && page && (
            <section
              onKeyDown={(e) => {
                if (
                  !['ArrowDown', 'ArrowUp'].includes(e.key) ||
                  !(e.target as HTMLElement).hasAttribute('data-result')
                )
                  return;
                const buttons = Array.from(
                  e.currentTarget.querySelectorAll<HTMLElement>('[data-result]'),
                );
                e.preventDefault();
                buttons[
                  buttons.indexOf(e.target as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1)
                ]?.focus();
              }}
            >
              {view === 'home' && lead && offset === 0 && (
                <div className="dk-lead">
                  <button
                    className="dk-cover"
                    aria-label={'Abrir ' + lead.title}
                    onClick={() => open('album', lead.id)}
                  >
                    <Art src={lead.artwork} />
                  </button>
                  <div>
                    <small>
                      <Sparkles size={15} />{' '}
                      {recentItems.length ? 'Vuelve a escuchar' : 'Última incorporación'}
                    </small>
                    <h2>{lead.title}</h2>
                    <p>{lead.detail}</p>
                    <button className="music-button primary" onClick={() => open('album', lead.id)}>
                      Abrir álbum <ChevronRight size={17} />
                    </button>
                  </div>
                </div>
              )}
              {view === 'home' && recentItems.length > 1 && (
                <>
                  <h3>Escuchado recientemente</h3>
                  {cards(recentItems.slice(1), true)}
                </>
              )}
              {view === 'home' ? (
                <h3>Recién añadidos</h3>
              ) : view === 'search' ? (
                <div className="music-panel-header">
                  <h2>En tu biblioteca</h2>
                  {importing && (
                    <button className="music-button" onClick={() => open('imports', '', q)}>
                      Buscar en fuentes autorizadas
                    </button>
                  )}
                </div>
              ) : (
                <div className={isCollection ? 'dk-detail' : ''}>
                  {isCollection && <Art src={page.artwork || page.tracks[0]?.artwork} />}
                  <div>
                    <h2>{title}</h2>
                    {page.count !== undefined && (
                      <small>
                        {page.artist && page.artist + ' · '}
                        {page.count} {page.count === 1 ? 'pista' : 'pistas'} ·{' '}
                        {time(page.duration ?? 0)} ·{' '}
                        {page.tracks.filter((t) => lab.hasDownload(t.id)).length} sin conexión
                        {page.count > 30 ? ' en esta página' : ''}
                      </small>
                    )}
                  </div>
                </div>
              )}
              {view === 'playlists' && (
                <form
                  className="music-filters"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void mutate({ action: 'createPlaylist', name: listName }, () => setName(''));
                  }}
                >
                  <input
                    type="search"
                    aria-label="Nombre de la nueva lista"
                    placeholder="Nombre de la nueva lista"
                    maxLength={120}
                    value={listName}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <button className="music-button primary" disabled={busy || !listName.trim()}>
                    Crear lista
                  </button>
                </form>
              )}
              {view === 'playlist' && (
                <details className="dk-edit">
                  <summary>Editar lista</summary>
                  <div className="music-filters">
                    <input
                      type="search"
                      aria-label="Nombre de la lista"
                      value={listName}
                      onChange={(e) => setName(e.target.value)}
                      maxLength={120}
                    />
                    <button
                      className="music-button"
                      disabled={busy || !listName.trim()}
                      onClick={() => void mutate({ action: 'renamePlaylist', id, name: listName })}
                    >
                      Renombrar
                    </button>
                    <button
                      className="music-button"
                      disabled={busy || !page.count}
                      onClick={() => {
                        if (confirm('¿Conservar solo la primera aparición de cada canción?'))
                          void mutate({ action: 'deduplicate', id, version: page.version });
                      }}
                    >
                      Quitar duplicados
                    </button>
                    <button
                      className="music-button"
                      disabled={busy}
                      onClick={() => {
                        if (confirm('¿Eliminar esta lista?'))
                          void mutate({ action: 'deletePlaylist', id }, () => open('playlists'));
                      }}
                    >
                      Eliminar lista
                    </button>
                  </div>
                </details>
              )}
              {!page.items.length && !page.tracks.length && (
                <p className="dk-empty">Sin resultados en esta sección.</p>
              )}
              {view === 'search' && !!page.tracks.length && <h3>Canciones</h3>}
              {actionBar}
              {page.tracks.length > 0 && rows(page.tracks)}
              {groupKeys.map((key) => {
                const items = page.items.filter((item) => item.view === key);
                return items.length ? (
                  <div key={key}>
                    {(view === 'search' || view === 'favorites') && <h3>{groupName[key]}</h3>}
                    {cards(items, view === 'search')}
                  </div>
                ) : null;
              })}
              {(offset > 0 || page.more) && (
                <div className="music-filters">
                  <button
                    className="music-button"
                    disabled={!offset}
                    onClick={() => navigate({ ...route, offset: offset - 30 }, false)}
                  >
                    <ChevronLeft size={16} />
                    Anterior
                  </button>
                  <small>{offset / 30 + 1}</small>
                  <button
                    className="music-button"
                    disabled={!page.more}
                    onClick={() => navigate({ ...route, offset: offset + 30 }, false)}
                  >
                    Siguiente <ChevronRight size={16} />
                  </button>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
      {now(() => expand(true))}
      {full && track && (
        <Sheet label="En reproducción" close={() => expand(false)}>
          {expanded}
          <div className="music-filters">
            <button
              className="music-icon"
              aria-label="Favorito"
              aria-pressed={track.starred}
              disabled={!available}
              onClick={() => favorite(track)}
            >
              <Heart size={20} />
            </button>
            <button className="music-button" disabled={!available} onClick={() => pick([track.id])}>
              <ListPlus size={17} /> A listas
            </button>
            <button
              className="music-button"
              onClick={() => {
                expand(false);
                open('queue');
              }}
            >
              <ListMusic size={17} />
              Cola
            </button>
            {!lab.hasDownload(track.id) && (
              <button
                className="music-icon"
                disabled={!available || lab.batchSize > 0}
                aria-label="Descargar"
                onClick={() => void lab.download([track.id])}
              >
                <Download size={19} />
              </button>
            )}
          </div>
          {lyrics && (
            <details>
              <summary>Letra</summary>
              <p style={{ whiteSpace: 'pre-line' }}>{lyrics}</p>
            </details>
          )}
        </Sheet>
      )}
      {focus && (
        <Sheet label={focus.track.title} close={() => show(undefined)}>
          <p>
            {focus.track.artist} · {focus.track.album}
          </p>
          <small>
            {focus.track.format} · {focus.track.bitrate ?? '—'} kb/s · {time(focus.track.duration)}
          </small>
          <div className="dk-menu">
            <button className="music-button" onClick={() => insert(focus.track, true)}>
              Reproducir a continuación
            </button>
            <button className="music-button" onClick={() => insert(focus.track, false)}>
              Añadir a la cola
            </button>
            <button
              className="music-button"
              onClick={() => {
                pick([focus.track.id]);
                show(undefined);
              }}
            >
              Añadir a una lista
            </button>
            <button
              className="music-button"
              disabled={lab.batchSize > 0 || lab.hasDownload(focus.track.id)}
              onClick={() => {
                void lab.download([focus.track.id]);
                show(undefined);
              }}
            >
              {lab.hasDownload(focus.track.id) ? 'Descargada' : 'Descargar'}
            </button>
            {view === 'playlist' && (
              <>
                <button
                  className="music-button"
                  onClick={() => {
                    const position = Number(
                      prompt('Posición en la lista', String(focus.index + 1)),
                    );
                    if (
                      Number.isInteger(position) &&
                      position > 0 &&
                      position <= (page?.count ?? 0)
                    )
                      void mutate({
                        action: 'moveEntry',
                        id,
                        index: focus.index,
                        to: position - 1,
                        version: page?.version,
                      });
                    show(undefined);
                  }}
                >
                  Mover a posición
                </button>
                <button
                  className="music-button"
                  onClick={() => {
                    void mutate({
                      action: 'removePlaylistEntry',
                      id,
                      index: focus.index,
                      track: focus.track.id,
                    });
                    show(undefined);
                  }}
                >
                  <X size={15} /> Quitar de la lista
                </button>
              </>
            )}
          </div>
        </Sheet>
      )}
      {picker && (
        <PlaylistPicker
          ids={picker}
          lab={lab}
          close={() => pick(undefined)}
          changed={() => {
            setNotice('Listas actualizadas');
            refresh((n) => n + 1);
            select({});
            choose(false);
          }}
        />
      )}
    </>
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
