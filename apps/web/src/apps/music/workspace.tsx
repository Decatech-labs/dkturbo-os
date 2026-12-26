'use client';

import Image from 'next/image';
import {
  Activity,
  Check,
  ClipboardList,
  Download,
  Headphones,
  ChevronUp,
  ArrowUp,
  ListMusic,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  TvMinimal,
  X,
} from 'lucide-react';
import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';

import { checklist, firstManualResults } from './checklist';
import { openMusicLab, type CheckResult, type MusicLab } from './lab';
import { NavidromeLibrary, QueueSync } from './library';
import type { MusicPlayer } from './player';
import './workspace.css';
import './studio.css';

const sections = [
  ['Biblioteca', Music2],
  ['Descargas', Download],
  ['Diagnóstico', Activity],
  ['Validación', ClipboardList],
] as const;

type Section = (typeof sections)[number][0];

const time = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

function bytes(value: number | undefined) {
  if (value === undefined) return 'Sin estimación';
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KiB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MiB`;
  return `${(value / 1024 ** 3).toFixed(1)} GiB`;
}

const sourceLabels = { descarga: 'Archivo local', servidor: 'Servidor' } as const;

function Player({
  player,
  lab,
  expand,
}: {
  player: MusicPlayer;
  lab: MusicLab;
  expand?: () => void;
}) {
  const position = useSyncExternalStore(
    player.subscribePosition,
    player.positionSnapshot,
    player.positionSnapshot,
  );
  const { phase, duration, current, error, shuffle, repeat, source } = player.state;
  const track = player.current;
  if (!track) return null;
  const playing = phase === 'reproduciendo' || phase === 'cargando' || phase === 'en espera';
  const displayDuration = duration || track.duration;
  const repeatLabel = { off: 'Repetición desactivada', one: 'Repetir pista', all: 'Repetir cola' };

  return (
    <section className={'music-player' + (expand ? ' dk-mini' : '')} aria-label="Reproductor">
      <div className="music-now">
        {track.artwork ? (
          <Image
            src={track.artwork + (lab.navidrome ? (expand ? '?size=small' : '?size=large') : '')}
            alt=""
            width={192}
            height={192}
            unoptimized
            priority
            className="music-cover"
          />
        ) : (
          <Music2 size={54} aria-hidden />
        )}
        <div>
          {!lab.navidrome && (
            <p className="music-overline">
              <Headphones size={14} /> Reproductor
            </p>
          )}
          {expand ? (
            <button className="dk-expand" onClick={expand} aria-label="Ampliar reproductor">
              {track.title}
              <ChevronUp size={18} />
            </button>
          ) : (
            <h2>{track.title}</h2>
          )}
          <p>
            {track.artist} · {track.album}
          </p>
          {lab.navidrome && !expand && (
            <small>
              {track.format}
              {track.bitrate ? ' · ' + track.bitrate + ' kb/s' : ''} ·{' '}
            </small>
          )}
          <span className={source === 'descarga' ? 'music-tag local' : 'music-tag'}>
            {source
              ? sourceLabels[source]
              : lab.hasDownload(current)
                ? 'Disponible sin conexión'
                : lab.canStream()
                  ? track.format
                  : 'No disponible sin conexión'}
          </span>
        </div>
      </div>
      <div className="music-player-main">
        <div className="music-timeline">
          <span>{time(position)}</span>
          <input
            type="range"
            min="0"
            max={displayDuration}
            step="0.1"
            value={Math.min(position, displayDuration)}
            disabled={!duration}
            onChange={(event) => player.seek(event.currentTarget.valueAsNumber)}
            aria-label="Posición de reproducción"
            aria-valuetext={time(position)}
          />
          <span>{time(displayDuration)}</span>
        </div>
        <div className="music-controls">
          <button
            type="button"
            className="music-icon"
            aria-label="Reproducción aleatoria"
            aria-pressed={shuffle}
            onClick={() => player.toggleShuffle()}
          >
            <Shuffle />
          </button>
          <button
            type="button"
            className="music-icon"
            aria-label="Pista anterior"
            onClick={() => player.previousFromPlayer()}
          >
            <SkipBack />
          </button>
          <button
            type="button"
            className="music-icon music-play"
            aria-label={playing ? 'Pausar' : 'Reproducir'}
            disabled={!playing && !lab.canStream() && !lab.hasDownload(current)}
            onClick={() => (playing ? player.pause() : player.play())}
          >
            {playing ? <Pause /> : <Play />}
          </button>
          <button
            type="button"
            className="music-icon"
            aria-label="Pista siguiente"
            onClick={() => player.advance(1)}
          >
            <SkipForward />
          </button>
          <button
            type="button"
            className="music-icon"
            aria-label={repeatLabel[repeat]}
            aria-pressed={repeat !== 'off'}
            onClick={() => player.cycleRepeat()}
          >
            {repeat === 'one' ? <Repeat1 /> : <Repeat />}
          </button>
          {player.airPlayAvailable && (
            <button
              type="button"
              className="music-icon"
              aria-label="AirPlay"
              onClick={() => player.showAirPlay()}
            >
              <TvMinimal />
            </button>
          )}
        </div>
        {error && (
          <p className="music-alert" role="alert">
            {error}
          </p>
        )}
        {player.canTryCompatible && (
          <button type="button" className="music-button" onClick={() => player.playCompatible()}>
            Reproducir en MP3
          </button>
        )}
      </div>
    </section>
  );
}

function windowControls(length: number, start: number, change: (n: number) => void) {
  return (
    length > 50 && (
      <div className="music-filters">
        <button className="music-button" disabled={!start} onClick={() => change(start - 50)}>
          Anterior
        </button>
        <small>
          {start + 1}–{Math.min(length, start + 50)} de {length}
        </small>
        <button
          className="music-button"
          disabled={start + 50 >= length}
          onClick={() => change(start + 50)}
        >
          Siguiente
        </button>
      </div>
    )
  );
}

function Queue({ player, lab }: { player: MusicPlayer; lab: MusicLab }) {
  const { queue, current } = player.state;
  const [offset, setOffset] = useState(0);
  const start = Math.min(offset, Math.max(0, Math.floor((queue.length - 1) / 50) * 50));
  const byId = new Map(lab.tracks.map((t) => [t.id, t]));
  return (
    <section className="music-panel music-queue">
      <div className="music-panel-header">
        <h2>
          <ListMusic size={19} /> Cola
        </h2>
        <span className="music-tag">{queue.length} pistas</span>
      </div>
      {queue.length === 0 && <p>Reproduce una pista desde la biblioteca para añadirla.</p>}
      <ol className="music-list">
        {queue.slice(start, start + 50).map((id, index) => {
          const i = start + index;
          const track = byId.get(id);
          if (!track) return null;
          return (
            <li className="music-row" key={id} data-current={id === current}>
              {lab.navidrome && track.artwork && lab.canStream() && (
                <Image
                  className="music-thumbnail"
                  src={track.artwork + '?size=small'}
                  alt=""
                  width={42}
                  height={42}
                  unoptimized
                />
              )}
              <button
                type="button"
                className="music-track-name"
                aria-current={id === current ? 'true' : undefined}
                disabled={!lab.canStream() && !lab.hasDownload(id)}
                onClick={() => player.play(id)}
              >
                <Play size={14} /> {track.title}
              </button>
              {i > 0 && (
                <button
                  className="music-icon"
                  aria-label={'Subir ' + track.title}
                  onClick={() => {
                    const next = queue.slice();
                    next.splice(i, 1);
                    next.splice(i - 1, 0, id);
                    player.setQueue(next);
                  }}
                >
                  <ArrowUp size={16} />
                </button>
              )}
              <button
                type="button"
                className="music-icon"
                aria-label={`Quitar ${track.title} de la cola`}
                onClick={() => player.setQueue(queue.filter((entry) => entry !== id))}
              >
                <X size={15} />
              </button>
            </li>
          );
        })}
      </ol>
      {windowControls(queue.length, start, setOffset)}
      {lab.navidrome ? (
        <QueueSync lab={lab} player={player} />
      ) : (
        <button
          type="button"
          className="music-button"
          onClick={() => player.setQueue(lab.tracks.map(({ id }) => id))}
        >
          Restaurar colección
        </button>
      )}
    </section>
  );
}

function Library({ player, lab }: { player: MusicPlayer; lab: MusicLab }) {
  const [query, setQuery] = useState('');
  const [offline, setOffline] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const canStream = lab.canStream();
  const downloadsDisabled = lab.batchSize > 0 || !canStream;
  const downloaded = new Set(
    lab.records.filter(({ size, received }) => size === received).map(({ id }) => id),
  );
  const normalize = (value: string) =>
    value
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase();
  const tracks = lab.tracks.filter(
    (track) =>
      (!offline || downloaded.has(track.id)) &&
      normalize(`${track.title} ${track.artist} ${track.album} ${track.format}`).includes(
        normalize(query.trim()),
      ),
  );
  const selection = selected.filter((id) => !downloaded.has(id));

  return (
    <section className="music-panel">
      <div className="music-panel-header">
        <h2>Biblioteca experimental</h2>
        <button
          type="button"
          className="music-button"
          disabled={downloadsDisabled || downloaded.size === lab.tracks.length}
          onClick={() => void lab.download(lab.tracks.map(({ id }) => id))}
        >
          <Download size={16} /> Descargar colección
        </button>
      </div>
      <div className="music-filters">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Buscar pistas"
          aria-label="Buscar pistas"
        />
        <label>
          <input
            type="checkbox"
            checked={offline}
            onChange={(event) => setOffline(event.target.checked)}
          />{' '}
          Solo descargadas
        </label>
      </div>
      <ul className="music-list">
        {tracks.map((track) => (
          <li className="music-row" key={track.id}>
            <input
              type="checkbox"
              aria-label={`Seleccionar ${track.title}`}
              disabled={!canStream || downloaded.has(track.id)}
              checked={selection.includes(track.id)}
              onChange={(event) =>
                setSelected(
                  event.target.checked
                    ? [...selection, track.id]
                    : selection.filter((id) => id !== track.id),
                )
              }
            />
            <Image
              src={track.artwork}
              width={44}
              height={44}
              alt=""
              unoptimized
              className="music-thumbnail"
            />
            <button
              type="button"
              className="music-track-name"
              disabled={!canStream && !downloaded.has(track.id)}
              onClick={() => player.play(track.id)}
              aria-label={`Reproducir ${track.title}`}
            >
              <strong>{track.title}</strong>
              <small>
                {track.format}
                {track.bitrate ? ` · ${track.bitrate} kb/s` : ' · Sin pérdida'} ·{' '}
                {time(track.duration)}
                {!canStream && !downloaded.has(track.id) && ' · No disponible sin conexión'}
              </small>
            </button>
            {downloaded.has(track.id) ? (
              <span className="music-download-mark" title="Descargada" aria-label="Descargada">
                <Check size={18} />
              </span>
            ) : (
              <button
                type="button"
                className="music-icon"
                disabled={downloadsDisabled}
                aria-label={`Descargar ${track.title}`}
                onClick={() => void lab.download([track.id])}
              >
                <Download size={18} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {tracks.length === 0 && <p>No hay pistas que coincidan con el filtro.</p>}
      {selection.length > 0 && (
        <button
          type="button"
          className="music-button"
          disabled={downloadsDisabled}
          onClick={() => void lab.download(selection)}
        >
          <Download size={16} /> Descargar selección ({selection.length})
        </button>
      )}
    </section>
  );
}

function Downloads({ lab }: { lab: MusicLab }) {
  const [offset, setOffset] = useState(0);
  const records = new Map(lab.records.map((record) => [record.id, record]));
  const visible = lab.tracks.filter(({ id }) => lab.activeDownload === id || records.has(id));
  const start = Math.min(offset, Math.max(0, Math.floor((visible.length - 1) / 50) * 50));
  return (
    <section className="music-panel">
      <div className="music-panel-header">
        <h2>Descargas</h2>
        <span className="music-tag">
          {lab.downloadedCount} pistas · {bytes(lab.downloadedBytes)}
        </span>
      </div>
      {lab.batchSize > 0 && (
        <p>
          {lab.batchSize} en curso o en espera{' '}
          <button type="button" className="music-button" onClick={() => lab.cancelAll()}>
            Cancelar lote
          </button>
        </p>
      )}
      {visible.length === 0 && (
        <p>Descarga pistas desde la biblioteca para reproducirlas sin conexión.</p>
      )}
      <ul className="music-list">
        {visible.slice(start, start + 50).map((track) => {
          const record = records.get(track.id);
          const downloading = lab.activeDownload === track.id;
          const complete = record && record.received === record.size;
          const percentage = record ? Math.floor((record.received * 100) / record.size) : 0;
          return (
            <li className="music-row" key={track.id}>
              {lab.navidrome && track.artwork && lab.canStream() && (
                <Image
                  className="music-thumbnail"
                  src={track.artwork + '?size=small'}
                  alt=""
                  width={42}
                  height={42}
                  unoptimized
                />
              )}
              <div className="music-download-info">
                <strong>{track.title}</strong>
                <small>
                  {complete
                    ? 'Disponible sin conexión'
                    : downloading
                      ? 'Descargando'
                      : 'Interrumpida'}{' '}
                  · {bytes(record?.received ?? 0)}
                </small>
                {!complete && (
                  <progress
                    aria-label={`Progreso de ${track.title}`}
                    max={100}
                    value={percentage}
                  />
                )}
              </div>
              {complete && lab.navidrome && (
                <button
                  type="button"
                  className="music-icon"
                  aria-label={`Reproducir descarga de ${track.title}`}
                  onClick={() => lab.player?.play(track.id)}
                >
                  <Play size={16} />
                </button>
              )}
              {downloading ? (
                <button type="button" className="music-button" onClick={() => lab.cancelTrack()}>
                  Cancelar
                </button>
              ) : (
                !complete && (
                  <button
                    type="button"
                    className="music-button"
                    disabled={lab.batchSize > 0 || !lab.canStream()}
                    onClick={() => void lab.download([track.id])}
                  >
                    Reanudar
                  </button>
                )
              )}
              <button
                type="button"
                className="music-icon"
                disabled={lab.batchSize > 0}
                aria-label={`Eliminar descarga de ${track.title}`}
                onClick={() => void lab.remove(track.id)}
              >
                <Trash2 size={17} />
              </button>
            </li>
          );
        })}
      </ul>
      {windowControls(visible.length, start, setOffset)}
      {lab.records.length > 0 && (
        <button
          type="button"
          className="music-button"
          disabled={lab.batchSize > 0}
          onClick={() => {
            if (window.confirm('¿Eliminar todas las descargas de Música de este dispositivo?'))
              void lab.remove();
          }}
        >
          <Trash2 size={16} /> Borrar descargas
        </button>
      )}
    </section>
  );
}

function Diagnostics({ lab }: { lab: MusicLab }) {
  const player = lab.player;
  const source = player?.state.source;
  const verified = lab.verifiedDownloads;
  useEffect(() => {
    void lab.inspectShell();
    void lab.verifyDownloads();
  }, [lab]);
  const diagnostic = {
    'Sistema y navegador': `${lab.environment.os} · ${lab.environment.browser}`,
    Modo: lab.environment.mode,
    'Contexto seguro': isSecureContext ? 'Sí' : 'No',
    'Conectividad del dispositivo': lab.online
      ? 'En línea según el navegador'
      : 'Sin conexión según el navegador',
    'Servidor privado': lab.server,
    ...(lab.navidrome
      ? { Navidrome: lab.upstreamAvailable ? lab.upstreamVersion || 'Disponible' : 'No disponible' }
      : {}),
    'Última comprobación del servidor': lab.serverProbe,
    'Service Worker': lab.worker,
    'Control de esta página': lab.workerControlsMusic
      ? 'Worker de Música activo'
      : 'Sin controlar por Música',
    'Pantalla de recuperación offline': lab.shell,
    'Media Session': navigator.mediaSession ? 'Disponible' : 'No disponible',
    'Acciones multimedia registradas': player?.registeredMediaActions.join(', ') || 'Ninguna',
    IndexedDB: 'indexedDB' in window ? 'Disponible' : 'No disponible',
    OPFS: typeof navigator.storage?.getDirectory === 'function' ? 'Disponible' : 'No disponible',
    'Cuota estimada del origen': bytes(lab.quota),
    'Uso estimado del origen': bytes(lab.usage),
    'Persistencia del origen': lab.persistence,
    'Descargas de Música': `${lab.downloadedCount} · ${bytes(lab.downloadedBytes)}`,
    'Archivos locales legibles': verified
      ? `${verified.readable} de ${verified.total} descargas`
      : 'Sin comprobar',
    Reproductor: player?.state.phase ?? 'Inactivo',
    'Pista actual': player?.current?.title ?? 'Ninguna',
    'Fuente del audio': source ? sourceLabels[source] : 'Sin fuente',
    Cola:
      player?.state.queue
        .map((id) => lab.tracks.find((track) => track.id === id)?.title)
        .join(', ') || 'Vacía',
    'Error reciente': player?.state.error || lab.storageError || lab.warning || 'Ninguno',
  };

  function exportResults() {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            version: 1,
            exportedAt: new Date().toISOString(),
            diagnostic,
            checklist: { ...firstManualResults, ...lab.checks },
            events: lab.events,
          },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'dkturbo-musica-validacion.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  return (
    <section className="music-panel">
      <div className="music-panel-header">
        <h2>Diagnóstico</h2>
        <button type="button" className="music-button" onClick={exportResults}>
          <Download size={16} /> Exportar JSON
        </button>
      </div>
      <dl className="music-diagnostics">
        {Object.entries(diagnostic).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="music-filters">
        <button type="button" className="music-button" onClick={() => void lab.checkServer()}>
          Comprobar servidor
        </button>
        <button
          type="button"
          className="music-button"
          onClick={() => {
            void lab.inspectShell();
            void lab.verifyDownloads();
          }}
        >
          Verificar recursos locales
        </button>
        <button
          type="button"
          className="music-button"
          onClick={() => void lab.refreshStorage(true)}
        >
          Solicitar almacenamiento persistente
        </button>
      </div>
      <h3>Registro de eventos</h3>
      <ol className="music-events">
        {[...lab.events].reverse().map(({ at, event, detail, elapsedMs }, index) => (
          <li key={`${at}-${index}`}>
            <time dateTime={at}>{new Date(at).toLocaleTimeString()}</time>
            <span>
              <strong>{event}</strong>
              {detail === undefined ? '' : ` · ${detail}`}
              {elapsedMs === undefined ? '' : ` · ${elapsedMs} ms`}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

const outcomes = {
  pending: 'Pendiente',
  passed: 'Superada',
  partial: 'Parcial',
  failed: 'Fallida',
  unsupported: 'No compatible',
} as const;

function Validation({ lab }: { lab: MusicLab }) {
  const [test, setTest] = useState<string | null>(null);
  const saved = { ...firstManualResults, ...lab.checks };

  function record(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    lab.saveCheck(id, {
      device: String(data.get('device')),
      version: String(data.get('version')),
      mode: String(data.get('mode')),
      outcome: String(data.get('outcome')) as CheckResult['outcome'],
      notes: String(data.get('notes')),
    });
    setTest(null);
  }

  return (
    <section className="music-panel">
      <div className="music-panel-header">
        <h2>Validación en dispositivos</h2>
      </div>
      {checklist.map(({ label, cases }) => (
        <details className="music-check-group" key={label}>
          <summary>
            {label}{' '}
            <small>
              {cases.filter(([id]) => saved[id] && saved[id].outcome !== 'pending').length} /{' '}
              {cases.length}
            </small>
          </summary>
          <ul className="music-list">
            {cases.map(([id, title]) => (
              <li key={id}>
                <button
                  type="button"
                  className="music-check-title"
                  onClick={() => setTest(test === id ? null : id)}
                  aria-expanded={test === id}
                >
                  <span>{title}</span>{' '}
                  <small className="music-tag">{outcomes[saved[id]?.outcome ?? 'pending']}</small>
                </button>
                {test === id && (
                  <form className="music-check-form" onSubmit={(event) => record(event, id)}>
                    <label>
                      Dispositivo
                      <input
                        name="device"
                        defaultValue={saved[id]?.device}
                        placeholder="Modelo del dispositivo"
                        maxLength={100}
                      />
                    </label>
                    <label>
                      Versión del sistema
                      <input name="version" defaultValue={saved[id]?.version} maxLength={50} />
                    </label>
                    <label>
                      Modo
                      <select name="mode" defaultValue={saved[id]?.mode ?? lab.environment.mode}>
                        <option>Instalada</option>
                        <option>Navegador</option>
                        <option>Sin registrar</option>
                      </select>
                    </label>
                    <label>
                      Resultado
                      <select name="outcome" defaultValue={saved[id]?.outcome ?? 'pending'}>
                        {Object.entries(outcomes).map(([value, name]) => (
                          <option key={value} value={value}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="music-notes">
                      Observaciones
                      <textarea
                        name="notes"
                        defaultValue={saved[id]?.notes}
                        maxLength={1000}
                        rows={3}
                      />
                    </label>
                    <button type="submit" className="music-button">
                      Guardar resultado
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </section>
  );
}

function Workspace({ lab, importing }: { lab: MusicLab; importing: boolean }) {
  useSyncExternalStore(lab.subscribe, lab.snapshot, lab.snapshot);
  const [section, setSection] = useState<Section>('Biblioteca');
  if (!lab.ready || !lab.player || !lab.isAllowed()) {
    return (
      <section className="music-panel">
        <p role="status">
          {lab.server === 'Sin verificar'
            ? 'Verificando acceso a Música…'
            : `Hace falta verificar tu sesión. ${lab.server} · ${lab.serverProbe}.`}
        </p>
        {lab.server !== 'Sin verificar' && (
          <button type="button" className="music-button" onClick={() => void lab.checkServer()}>
            Volver a intentar
          </button>
        )}
      </section>
    );
  }
  if (lab.navidrome) {
    const player = lab.player;
    return (
      <>
        {(lab.warning || lab.storageError) && (
          <p className="music-alert" role="status">
            {lab.warning || lab.storageError}
          </p>
        )}
        <NavidromeLibrary
          lab={lab}
          player={player}
          importing={importing}
          now={(expand) => <Player player={player} lab={lab} expand={expand} />}
          expanded={<Player player={player} lab={lab} />}
          downloads={<Downloads lab={lab} />}
          queue={<Queue player={player} lab={lab} />}
          settings={
            <>
              <Diagnostics lab={lab} />
              <details className="music-panel music-check-group">
                <summary>Validación</summary>
                <Validation lab={lab} />
              </details>
            </>
          }
        />
      </>
    );
  }
  return (
    <>
      <Player player={lab.player} lab={lab} />
      <nav className="music-sections" aria-label="Música">
        {sections.map(([label, Icon]) => (
          <button
            type="button"
            key={label}
            aria-current={section === label ? 'page' : undefined}
            onClick={() => setSection(label)}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </nav>
      {lab.server === 'No accesible' && (
        <p className="music-alert" role="status">
          Servidor privado inaccesible. Puedes reproducir los archivos descargados.{' '}
          <button type="button" className="music-button" onClick={() => void lab.checkServer()}>
            Comprobar servidor
          </button>
        </p>
      )}
      {lab.warning && (
        <p className="music-alert" role="status">
          {lab.warning}
        </p>
      )}
      {lab.storageError && (
        <p className="music-alert" role="status">
          {lab.storageError}
        </p>
      )}
      {section === 'Biblioteca' && (
        <div className="music-library-layout">
          <Library player={lab.player} lab={lab} />
          <Queue player={lab.player} lab={lab} />
        </div>
      )}
      {section === 'Descargas' && <Downloads lab={lab} />}
      {section === 'Diagnóstico' && <Diagnostics lab={lab} />}
      {section === 'Validación' && <Validation lab={lab} />}
    </>
  );
}

export function MusicWorkspace({
  accountId,
  navidrome,
  importing = false,
}: {
  importing?: boolean;
  accountId: string;
  navidrome: boolean;
}) {
  const [lab, setLab] = useState<MusicLab>();
  useEffect(() => {
    setLab(openMusicLab(accountId, navidrome));
  }, [accountId, navidrome]);
  return lab?.accountId === accountId ? (
    <Workspace lab={lab} importing={importing} />
  ) : (
    <p role="status">Abriendo Música…</p>
  );
}
