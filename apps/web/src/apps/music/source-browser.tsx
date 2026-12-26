import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, Plus, Search, Upload } from 'lucide-react';

type Provider = 'archive' | 'artists' | 'commons';
type Query = { provider: Provider; q: string; page: number };
type Track = {
  key?: string;
  tags: Record<string, string>;
  metadata?: boolean;
  format?: string;
  reason?: string;
  license?: string;
  size?: number;
  state: 'present' | 'possible' | 'pending' | 'missing';
};
type Group = { title: string; detail: string; link: string };
type Page = { release?: boolean; title: string; items: (Track | Group)[]; more: boolean };
const names = { archive: 'Internet Archive', commons: 'Wikimedia Commons', artists: 'MusicBrainz' };
const stateLabel = {
  present: 'En biblioteca',
  possible: 'Posible coincidencia',
  pending: 'En curso',
  missing: 'Sin coincidencia',
};
const size = (n: number) => (n / 2 ** 20).toFixed(1) + ' MiB';
const pageSize = 40;

export function SourceBrowser({
  initial,
  request,
  send,
  added,
  activity,
  disabled,
}: {
  initial: string;
  request: <T>(body: object, signal?: AbortSignal) => Promise<T>;
  send: (files: File[], key: string) => Promise<void>;
  activity: string;
  added: (count: number) => void;
  disabled: boolean;
}) {
  const [query, setQuery] = useState(initial);
  const [provider, choose] = useState<Provider>('archive');
  const [results, setResults] = useState<Page>();
  const [route, setRoute] = useState<Query>();
  const back = useRef<Query[]>([]);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState(new Set<string>());
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [posting, setPosting] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function search(next: Query, remember = true) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setError('');
    setLoading(true);
    try {
      const page = await request<Page>({ action: 'discover', ...next }, controller.signal);
      if (controller.signal.aborted) return;
      if (remember && route) back.current = [...back.current.slice(-9), route];
      choose(next.provider);
      setRoute(next);
      setResults(page);
      setQuery(next.q);
      setOffset(0);
      setSelected(new Set());
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  // Check visible selections against the local index when jobs change. No provider polling.
  const visible = results?.items.slice(offset, offset + pageSize) ?? [];
  const visibleKeys = visible
    .flatMap((item) => ('key' in item && item.key ? [item.key] : []))
    .join(',');
  useEffect(() => {
    if (!visibleKeys) return;
    const controller = new AbortController();
    void request<Record<string, Track['state']>>(
      { action: 'selectionStatus', keys: visibleKeys.split(',') },
      controller.signal,
    )
      .then((states) => {
        if (!controller.signal.aborted)
          setResults(
            (current) =>
              current && {
                ...current,
                items: current.items.map((item) =>
                  'key' in item && item.key && states[item.key]
                    ? { ...item, state: states[item.key] ?? item.state }
                    : item,
                ),
              },
          );
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError('Actualiza la vista para comprobar la disponibilidad.');
      });
    return () => controller.abort();
  }, [activity, visibleKeys, request]);
  const available = (results?.items ?? []).filter(
    (row): row is Track =>
      'tags' in row &&
      !!row.license &&
      !!row.key &&
      row.state !== 'present' &&
      row.state !== 'pending',
  );
  const present = results?.items.filter((t) => 'state' in t && t.state === 'present').length ?? 0;
  const possible = results?.items.filter((t) => 'state' in t && t.state === 'possible').length ?? 0;
  const picked = available.filter((t) => selected.has(t.key!));
  const batch = picked.length ? picked : available;
  async function enqueue(rows: Track[]) {
    setPosting(true);
    setError('');
    try {
      const keys = rows.map((t) => t.key!);
      const data = await request<{ added: number }>({ action: 'importSelection', keys });
      const accepted = new Set(data.added ? keys : []);
      setResults(
        (current) =>
          current && {
            ...current,
            items: current.items.map((item) =>
              'key' in item && item.key && accepted.has(item.key)
                ? { ...item, state: 'pending' as const }
                : item,
            ),
          },
      );
      setSelected(new Set());
      added(data.added);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPosting(false);
    }
  }
  const controlsDisabled = posting || loading || disabled;
  const isUrl = query.trim().includes('://');
  return (
    <section aria-label="Fuentes externas">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void search({ q: query.trim(), provider, page: 0 });
        }}
      >
        <div className="music-filters">
          <label className="dk-search" style={{ margin: 0 }}>
            <Search size={18} />
            <input
              aria-label="Enlace o búsqueda externa"
              type="search"
              placeholder="Pega un enlace o busca un artista"
              maxLength={1024}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <button className="music-button primary" disabled={!query.trim() || loading || posting}>
            {loading ? 'Consultando…' : isUrl ? 'Ver contenido' : 'Buscar'}
          </button>
        </div>
        {!isUrl && (
          <div className="music-filters">
            {(Object.keys(names) as Provider[]).map((key) => (
              <button
                type="button"
                className={'music-button' + (key === provider ? ' primary' : '')}
                aria-pressed={key === provider}
                key={key}
                disabled={loading || posting}
                onClick={() => {
                  choose(key);
                  if (query.trim()) void search({ provider: key, q: query.trim(), page: 0 });
                }}
              >
                {names[key]}
              </button>
            ))}
          </div>
        )}
      </form>
      {!results && !loading && (
        <small>
          Internet Archive y Commons para archivos abiertos. MusicBrainz para discografías y
          etiquetas. YouTube para vincular tu exportación.
        </small>
      )}
      {error && (
        <p role="alert" className="music-alert">
          {error}
        </p>
      )}
      {results && route && (
        <>
          <div className="music-panel-header">
            {back.current.length > 0 && (
              <button
                className="music-icon"
                aria-label="Volver a resultados"
                disabled={loading || posting}
                onClick={() => void search(back.current.pop()!, false)}
              >
                <ArrowLeft size={18} />
              </button>
            )}
            <h3 style={{ margin: 0 }}>{results.title}</h3>
            <button
              className="music-button"
              disabled={loading || posting}
              onClick={() => void search(route, false)}
            >
              Actualizar
            </button>
          </div>
          {results.title === 'YouTube' && (
            <p>
              Sube el MP4 de tu vídeo desde{' '}
              <a href="https://studio.youtube.com/" rel="noreferrer" target="_blank">
                <u>YouTube Studio</u>
              </a>
              . El enlace aporta las etiquetas.
            </p>
          )}
          {results.release && (
            <>
              <small>
                {present} de {results.items.length} en esta edición · {possible} posibles
                coincidencias · {results.items.length - present - possible} sin coincidencia
              </small>
              <div className="music-filters">
                {(['archive', 'commons'] as const).map((source) => (
                  <button
                    key={source}
                    className="music-button"
                    disabled={loading || posting}
                    onClick={() =>
                      void search({ q: results.title.slice(0, 150), provider: source, page: 0 })
                    }
                  >
                    <Search size={16} /> Buscar en {names[source]}
                  </button>
                ))}
              </div>
            </>
          )}
          {available.length > 0 && (
            <div className="music-filters">
              <button
                className="music-button primary"
                disabled={controlsDisabled}
                onClick={() => void enqueue(batch)}
              >
                <Plus size={16} />
                {picked.length ? 'Añadir selección' : 'Añadir disponibles'} · {batch.length} ·{' '}
                {size(batch.reduce((sum, t) => sum + (t.size ?? 0), 0))}
              </button>
              {picked.length > 0 && (
                <button className="music-button" onClick={() => setSelected(new Set())}>
                  Limpiar selección
                </button>
              )}
            </div>
          )}
          {!results.items.length && <p>Sin resultados en esta fuente.</p>}
          {visible.map((row, i) => {
            if ('link' in row)
              return (
                <div key={row.link} className="music-row">
                  <button
                    className="music-track-name"
                    disabled={loading || posting}
                    onClick={() => void search({ q: row.link, provider: route.provider, page: 0 })}
                  >
                    <strong>{row.title}</strong>
                    <small>{row.detail}</small>
                  </button>
                  <ChevronRight size={17} />
                </div>
              );
            const key = row.key;
            const canAdd = key && row.license && row.state !== 'present' && row.state !== 'pending';
            return (
              <div key={key ?? i} className="music-row">
                {key && canAdd && (
                  <input
                    type="checkbox"
                    checked={selected.has(key)}
                    aria-label={'Seleccionar ' + row.tags.title}
                    onChange={() => {
                      const next = new Set(selected);
                      if (next.has(key)) next.delete(key);
                      else next.add(key);
                      setSelected(next);
                    }}
                  />
                )}
                <div className="dk-source">
                  <strong>{row.tags.title}</strong>
                  <small>
                    {[
                      row.tags.artist,
                      row.tags.album,
                      row.tags.discnumber && 'Disco ' + row.tags.discnumber,
                      row.tags.tracknumber && 'Pista ' + row.tags.tracknumber,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                  <small>
                    {[
                      row.format,
                      row.license,
                      row.size && size(row.size),
                      row.reason,
                      stateLabel[row.state],
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                  {results.release && row.state !== 'present' && (
                    <button
                      disabled={loading || posting}
                      onClick={() =>
                        void search({
                          q: row.tags.title!.slice(0, 150),
                          provider: 'archive',
                          page: 0,
                        })
                      }
                    >
                      Buscar pista en Internet Archive
                    </button>
                  )}
                </div>
                {canAdd && (
                  <button
                    disabled={controlsDisabled}
                    className="music-icon"
                    aria-label={'Incorporar ' + row.tags.title}
                    onClick={() => void enqueue([row])}
                  >
                    <Plus size={18} />
                  </button>
                )}
                {row.metadata && key && (
                  <label
                    className="music-button"
                    title="Usar estas etiquetas con un archivo propio"
                  >
                    <Upload size={16} />
                    Vincular
                    <input
                      className="visually-hidden"
                      type="file"
                      aria-label={'Vincular archivo a ' + row.tags.title}
                      disabled={controlsDisabled}
                      accept=".mp3,.flac,.m4a,.ogg,.opus,.wav,.mp4"
                      onChange={(e) => {
                        void send(Array.from(e.target.files ?? []), key);
                        e.target.value = '';
                      }}
                    />
                  </label>
                )}
              </div>
            );
          })}
          <div className="music-filters">
            {(offset > 0 || route.page > 0) && (
              <button
                className="music-button"
                disabled={loading || posting}
                onClick={() =>
                  offset
                    ? setOffset(offset - pageSize)
                    : void search({ ...route, page: route.page - 1 }, false)
                }
              >
                Anterior
              </button>
            )}
            {(offset + pageSize < results.items.length || results.more) && (
              <button
                className="music-button"
                disabled={loading || posting}
                onClick={() =>
                  offset + pageSize < results.items.length
                    ? setOffset(offset + pageSize)
                    : void search({ ...route, page: route.page + 1 }, false)
                }
              >
                Siguiente
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
