'use client';
import { SourceBrowser } from './source-browser';
import { useState, useEffect, useRef } from 'react';
import { Upload, Search, ArrowUp, X, RotateCw, Check, Plus } from 'lucide-react';

type Tags = Record<string, string>;
interface Source {
  id: string;
  tags: Tags;
  playlist: string;
  size: number;
  license: string;
  state: 'metadata' | 'available' | 'present';
}
interface Status {
  free: number;
  indexing: boolean;
  total: number;
  progress: number;
  bytes: number;
  jobs: Job[];
  more: boolean;
}
interface Job {
  id: string;
  name: string;
  tags: Tags;
  note: string;
  status: keyof typeof states;
  size: number;
  progress: number;
  priority: number;
  attempts: number;
  created: number;
}
const states = {
  queued: 'En cola',
  running: 'Verificando',
  retry: 'Reintentando',
  review: 'Revisar',
  failed: 'Error',
  done: 'Publicada',
  duplicate: 'Ya estaba',
  publishing: 'Publicando',
  cancelled: 'Cancelado',
};
const size = (n: number) =>
  n >= 2 ** 30 ? (n / 2 ** 30).toFixed(1) + ' GiB' : (n / 2 ** 20).toFixed(1) + ' MiB';
const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Operación no disponible';
async function request<T>(body: object, signal?: AbortSignal, metadata?: string): Promise<T> {
  const file = body instanceof File ? body : null;
  const response = await fetch('/api/music/imports', {
    method: 'POST',
    headers: {
      'X-DKturbo-Music': '1',
      ...(metadata ? { 'X-Music-Metadata': metadata } : {}),
      'Content-Type': file ? 'application/octet-stream' : 'application/json',
      ...(file ? { 'X-Music-Name': encodeURIComponent(file.name) } : {}),
    },
    body: file ?? JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw new Error(
      data?.error ??
        (response.status === 403
          ? 'Sin permiso para incorporar música'
          : 'El importador no está disponible'),
    );
  return data;
}

function Review({ job, submit }: { job: Job; submit: (tags: Tags) => void }) {
  return (
    <details>
      <summary>Revisar edición</summary>
      <form
        className="music-check-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit(
            Object.fromEntries(
              Array.from(new FormData(e.currentTarget))
                .filter(([, v]) => v)
                .map(([k, v]) => [k, String(v)]),
            ),
          );
        }}
      >
        {Object.entries({
          artist: 'Artista',
          album: 'Álbum',
          title: 'Canción',
          albumartist: 'Artista del álbum',
          discnumber: 'Disco',
          tracknumber: 'Pista',
        }).map(([key, title]) => (
          <label key={key}>
            {title}
            <input
              name={key}
              maxLength={160}
              required={['artist', 'album', 'title'].includes(key)}
              defaultValue={job.tags[key] ?? ''}
            />
          </label>
        ))}
        <button className="music-button">Confirmar edición</button>
      </form>
    </details>
  );
}

interface AlbumGroup {
  album: string;
  total: number;
  present: number;
  available: number;
  bytes: number;
}
function Discography({
  artist,
  revision,
  busy,
  add,
  open,
  onError,
}: {
  artist: string;
  revision: number;
  busy: boolean;
  add: (albums: string[]) => void;
  open: (album: string) => void;
  onError: (message: string) => void;
}) {
  const [page, setPage] = useState<{ items: AlbumGroup[]; more: boolean }>();
  const [offset, setOffset] = useState(0);
  const [selection, select] = useState<AlbumGroup[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    void request<{ items: AlbumGroup[]; more: boolean }>(
      { action: 'albums', artist, offset },
      controller.signal,
    )
      .then((result) => {
        if (!controller.signal.aborted) {
          setPage(result);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) onError(message(e));
      });
    return () => controller.abort();
  }, [artist, offset, revision, onError]);
  return (
    <section>
      <h3>Discografía disponible</h3>
      {page?.items.map((group) => (
        <div key={group.album} className="music-row">
          <input
            type="checkbox"
            aria-label={'Seleccionar álbum ' + group.album}
            disabled={!group.available}
            checked={selection.some((x) => x.album === group.album)}
            onChange={(e) =>
              select(
                e.target.checked
                  ? [...selection, group]
                  : selection.filter((x) => x.album !== group.album),
              )
            }
          />
          <button className="music-track-name" onClick={() => open(group.album)}>
            <strong>{group.album}</strong>
            <small>
              {group.present} de {group.total} en biblioteca · {group.available} disponibles
            </small>
          </button>
          <small>{size(group.bytes)}</small>
        </div>
      ))}
      <div className="music-filters">
        {offset > 0 && (
          <button className="music-button" onClick={() => setOffset(offset - 30)}>
            Anterior
          </button>
        )}
        {page?.more && (
          <button className="music-button" onClick={() => setOffset(offset + 30)}>
            Siguiente
          </button>
        )}
        {selection.length > 0 && (
          <button
            disabled={busy}
            className="music-button primary"
            onClick={() => add(selection.map((group) => group.album))}
          >
            Añadir selección · {selection.length} ·{' '}
            {size(selection.reduce((total, x) => total + x.bytes, 0))}
          </button>
        )}
      </div>
    </section>
  );
}

export function Imports({
  initial = '',
  onPublished,
}: {
  initial?: string;
  onPublished: (title: string) => void;
}) {
  const [query, setQuery] = useState(initial);
  const [results, setResults] = useState<{ items: Source[]; more: boolean }>();
  const [status, setStatus] = useState<Status>();
  const [selected, setSelected] = useState<Record<string, number>>({});
  const [offset, setOffset] = useState(0);
  const [history, setHistory] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [statusError, setStatusError] = useState('');
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<Record<string, string>>({});
  const upload = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function poll() {
      try {
        const data = await request<Status>({ action: 'status', offset: history }, signal);
        if (!signal.aborted) {
          setStatus(data);
          setStatusError('');
        }
      } catch (e) {
        if (!signal.aborted) setStatusError(message(e));
      }
      if (!signal.aborted) timer = window.setTimeout(poll, 3500);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [history, revision]);
  useEffect(() => {
    if (!catalogOpen) return;
    const controller = new AbortController();
    const timer = setTimeout(
      () =>
        void request<{ items: Source[]; more: boolean }>(
          { action: 'search', q: query, offset, ...filter },
          controller.signal,
        )
          .then((data) => {
            if (!controller.signal.aborted) setResults(data);
          })
          .catch((e) => {
            if (!controller.signal.aborted) setError(message(e));
          }),
      250,
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [catalogOpen, query, offset, filter, revision, status?.total, status?.indexing]);
  async function run(body: object) {
    if (busy) return;
    setError('');
    setBusy(true);
    setNotice('');
    try {
      const data = await request<{ added?: number }>(body);
      if (data.added !== undefined) {
        setNotice(data.added ? data.added + ' pistas en cola' : 'Sin pistas nuevas disponibles');
        setSelected({});
        setHistory(0);
      }
      refresh((n) => n + 1);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function send(files: File[], metadata?: string) {
    if (!files.length) return;
    const controller = new AbortController();
    upload.current = controller;
    setBusy(true);
    setError('');
    let added = 0;
    try {
      for (const [i, file] of files.entries()) {
        setNotice('Subiendo ' + (i + 1) + ' de ' + files.length + ' · ' + file.name);
        if (file.size > 256 * 2 ** 20) throw new Error(file.name + ' supera 256 MiB');
        added += (await request<{ added: number }>(file, controller.signal, metadata)).added;
      }
    } catch (e) {
      setError(controller.signal.aborted ? 'Subida detenida' : message(e));
    } finally {
      upload.current = null;
      setNotice(added + ' archivos recibidos');
      setBusy(false);
      refresh((n) => n + 1);
    }
  }
  const ids = Object.keys(selected);
  const pages = (start: number, more: boolean, step: number, change: (offset: number) => void) =>
    (start > 0 || more) && (
      <div className="music-filters">
        <button className="music-button" disabled={!start} onClick={() => change(start - step)}>
          Anterior
        </button>
        <button className="music-button" disabled={!more} onClick={() => change(start + step)}>
          Siguiente
        </button>
      </div>
    );
  function focus(value: Record<string, string>) {
    setQuery('');
    setFilter(value);
    setOffset(0);
  }
  return (
    <section className="dk-import">
      <div className="music-panel-header">
        <h2>Incorporar música</h2>
        {status && <small>{size(status.free)} disponibles</small>}
      </div>
      <div className="music-filters">
        <label className="music-button primary">
          <Upload size={17} />
          Subir archivos
          <input
            className="visually-hidden"
            type="file"
            multiple
            disabled={busy}
            accept=".mp3,.flac,.m4a,.ogg,.opus,.wav,.mp4"
            onChange={(e) => {
              void send(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
        </label>
        {upload.current && (
          <button className="music-button" onClick={() => upload.current?.abort()}>
            Detener
          </button>
        )}
        <small>Solo archivos propios o autorizados. Se añaden a la biblioteca compartida.</small>
      </div>
      <SourceBrowser
        initial={initial}
        activity={JSON.stringify([
          status?.indexing,
          status?.total,
          status?.jobs[0]?.id,
          status?.jobs[0]?.status,
          revision,
        ])}
        request={request}
        send={send}
        onError={setError}
        disabled={busy || !!status?.indexing}
        added={(n) => {
          setError('');
          setNotice(n ? n + ' en cola' : 'Sin pistas nuevas');
          setHistory(0);
          refresh((x) => x + 1);
        }}
      />
      {(error || statusError) && (
        <p role="alert" className="music-alert">
          {error || statusError}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {status?.indexing && <p>Comprobando archivos de la biblioteca…</p>}
      <details onToggle={(event) => setCatalogOpen(event.currentTarget.open)}>
        <summary>Catálogo privado configurado</summary>
        <label className="dk-search">
          <Search size={18} />
          <input
            type="search"
            aria-label="Buscar en fuentes autorizadas"
            placeholder="Artista, álbum, lista o enlace"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOffset(0);
              setFilter({});
            }}
          />
        </label>
        {Object.keys(filter).length > 0 && (
          <div className="music-filters">
            <button className="music-button" onClick={() => focus({})}>
              {Object.values(filter).join(' · ')} <X size={14} />
            </button>
            <button
              disabled={busy || status?.indexing}
              className="music-button"
              onClick={() => void run({ action: 'enqueue', ...filter })}
            >
              Añadir todo lo que falta
            </button>
          </div>
        )}
        {catalogOpen && filter.artist && !filter.album && (
          <Discography
            key={filter.artist + revision}
            artist={filter.artist}
            onError={setError}
            revision={status?.total ?? 0}
            busy={busy || !!status?.indexing}
            open={(album) => focus({ ...filter, album })}
            add={(albums) => void run({ action: 'enqueue', artist: filter.artist, albums })}
          />
        )}
        {results?.items.length === 0 && (
          <p className="dk-empty">
            {query
              ? 'Sin coincidencias en las fuentes autorizadas.'
              : 'No hay fuentes configuradas. Puedes subir archivos de tu dispositivo.'}
          </p>
        )}
        {results && results.items.length > 0 && (
          <>
            <div className="music-filters">
              <button
                className="music-button"
                onClick={() =>
                  setSelected({
                    ...selected,
                    ...Object.fromEntries(
                      results.items
                        .filter((x) => x.state === 'available')
                        .map((x) => [x.id, x.size]),
                    ),
                  })
                }
              >
                Seleccionar disponibles
              </button>
              {ids.length > 0 && (
                <>
                  <button
                    className="music-button primary"
                    disabled={busy || status?.indexing}
                    onClick={() => void run({ action: 'enqueue', ids })}
                  >
                    <Plus size={16} /> Añadir {ids.length} ·{' '}
                    {size(Object.values(selected).reduce((a, b) => a + b, 0))}
                  </button>
                  <button className="music-button" onClick={() => setSelected({})}>
                    Limpiar
                  </button>
                </>
              )}
            </div>
            {results.items.map((item) => (
              <div className="music-row" key={item.id}>
                <input
                  aria-label={'Seleccionar ' + item.tags.title}
                  type="checkbox"
                  disabled={item.state !== 'available'}
                  checked={!!selected[item.id]}
                  onChange={() => {
                    const next = { ...selected };
                    if (next[item.id]) delete next[item.id];
                    else next[item.id] = item.size;
                    setSelected(next);
                  }}
                />
                <div className="dk-source">
                  <strong>{item.tags.title}</strong>
                  <div>
                    <button onClick={() => focus({ artist: item.tags.artist! })}>
                      {item.tags.artist}
                    </button>{' '}
                    ·{' '}
                    <button
                      onClick={() =>
                        focus({
                          album: item.tags.album!,
                          albumArtist: item.tags.albumartist || item.tags.artist!,
                        })
                      }
                    >
                      {item.tags.album}
                    </button>
                    {item.playlist && (
                      <>
                        {' '}
                        ·{' '}
                        <button onClick={() => focus({ playlist: item.playlist })}>
                          {item.playlist}
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <small>
                  {item.state === 'metadata'
                    ? 'Solo ficha'
                    : item.state === 'present'
                      ? 'En biblioteca'
                      : (item.license === 'own' ? 'Propio' : item.license) +
                        ' · ' +
                        size(item.size)}
                </small>
              </div>
            ))}
            {pages(offset, results.more, 40, setOffset)}
          </>
        )}
      </details>
      <h3>Actividad</h3>
      {status && (
        <>
          {status.total > 0 && (
            <div>
              <p>
                {status.total} en curso · {size(status.bytes)}
              </p>
              <progress
                aria-label="Progreso global"
                value={status.progress}
                max={100 * status.total}
              />
            </div>
          )}
          {!status.jobs.length && <small>Aún no hay incorporaciones.</small>}
          {status.jobs.map((job) => (
            <article key={job.id} className="dk-job">
              <div className="music-row">
                <div className="dk-source">
                  <strong>{job.name}</strong>
                  <small>
                    {states[job.status]} · {size(job.size)} ·{' '}
                    {new Date(job.created * 1000).toLocaleString('es')}{' '}
                    {job.attempts > 1 ? ' · Intento ' + job.attempts : ''}
                  </small>
                  {job.note && <small>{job.note}</small>}
                  {['running', 'publishing'].includes(job.status) && (
                    <progress
                      aria-label={'Progreso de ' + job.name}
                      value={job.progress}
                      max={100}
                    />
                  )}
                </div>
                {job.status === 'done' && (
                  <button
                    className="music-button"
                    onClick={() => onPublished(job.tags.title ?? job.name)}
                  >
                    <Check size={16} /> Buscar
                  </button>
                )}
                {job.status === 'queued' && (
                  <button
                    disabled={busy}
                    className="music-icon"
                    aria-label="Priorizar"
                    aria-pressed={!!job.priority}
                    onClick={() => void run({ action: 'priority', id: job.id })}
                  >
                    <ArrowUp size={17} />
                  </button>
                )}
                {job.status === 'failed' && (
                  <button
                    disabled={busy}
                    className="music-icon"
                    aria-label="Reintentar"
                    onClick={() => void run({ action: 'retry', id: job.id })}
                  >
                    <RotateCw size={17} />
                  </button>
                )}
                {['queued', 'running', 'failed', 'review', 'retry'].includes(job.status) && (
                  <button
                    disabled={busy}
                    className="music-icon"
                    aria-label={'Cancelar ' + job.name}
                    onClick={() => void run({ action: 'cancel', id: job.id })}
                  >
                    <X size={17} />
                  </button>
                )}
              </div>
              {job.status === 'review' && (
                <Review
                  job={job}
                  submit={(tags) => void run({ action: 'approve', id: job.id, tags })}
                />
              )}
            </article>
          ))}
          {pages(history, status.more, 30, setHistory)}
        </>
      )}
    </section>
  );
}
