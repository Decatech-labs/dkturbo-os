'use client';

import Link from 'next/link';

import { useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Edit3, Plus, Trash2, Upload } from 'lucide-react';
import {
  radioJsonLimit,
  radioOrigins,
  type GeoFeature,
  type RadioCoordinate,
  type RadioOverview,
  type RadioPage,
  type RadioRecord,
  type RadioRecordInput,
  type RadioRecordKind,
} from '@dkturbo/contracts/radio';
import { downloadRadioFile, radioApi, readRadioFile } from './api';
import {
  exportAdif,
  exportGeoJson,
  exportGpx,
  exportRadioJson,
  importAdif,
  importGeoJson,
  importGpx,
  importRadioJson,
  maidenheadDistance,
} from './formats';
import { MapView } from '../maps/map-view';
import { geometryLines } from '../maps/geo-math';
import { SpectrumPlot } from './plots';
import { catalogCategories, deviceTypes, modeFamilies, RecordEditor } from './record-editor';
import {
  deviceStates,
  displayHz,
  displayTime,
  Empty,
  Field,
  Notice,
  originNames,
  Section,
  useRadioResource,
} from './ui';
import styles from './radio.module.css';

const titles: Record<RadioRecordKind, string> = {
  station: 'Contactos y estaciones',
  device: 'Inventario de dispositivos',
  catalog: 'Catálogo',
  observation: 'Archivo de observaciones',
  qso: 'Libro de contactos',
  place: 'Elementos del mapa',
};
const newTitles: Record<RadioRecordKind, string> = {
  station: 'Añadir estación',
  device: 'Añadir equipo',
  catalog: 'Añadir entrada',
  observation: 'Registrar observación',
  qso: 'Registrar QSO',
  place: 'Añadir punto o ruta',
};
const emptyMessages: Record<RadioRecordKind, string> = {
  station: 'Todavía no hay contactos personales ni estaciones en el directorio.',
  device: 'No hay dispositivos en el inventario.',
  catalog: 'El catálogo está vacío. Añade frecuencias, bandas y modos con su procedencia.',
  observation:
    'Todavía no hay observaciones. Registra una señal o guarda una captura desde Espectro.',
  qso: 'Todavía no hay contactos. Registra un QSO o importa un archivo ADIF.',
  place: 'Todavía no hay elementos en el mapa. Añade un punto o importa GPX o GeoJSON.',
};

function formatRecord(record: RadioRecord, overview: RadioOverview | undefined) {
  switch (record.kind) {
    case 'device': {
      const current = overview?.devices.find((device) => device.deviceId === record.id);
      return {
        label: deviceStates[current?.state ?? 'configured'],
        tone: current?.state === 'operational' ? 'live' : undefined,
        meta: [
          deviceTypes[record.deviceType],
          record.manufacturer,
          record.model,
          record.rx ? 'RX declarado' : '',
          record.tx ? 'TX declarado' : '',
          record.connectivity,
        ]
          .filter(Boolean)
          .join(' · '),
        details: [
          `Adaptador previsto: ${record.adapter}`,
          record.firmware && `Firmware: ${record.firmware}`,
          record.capabilities,
          record.limitations,
          record.configuration,
          current?.services.length ? current.services.join(', ') : 'Sin servicios registrados',
          current?.lastSeenAt ? displayTime(current.lastSeenAt) : 'Sin comunicación registrada',
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'catalog': {
      const entry = record.entry;
      const meta =
        entry.category === 'frequency'
          ? [displayHz(entry.hz), entry.mode].filter(Boolean).join(' · ')
          : entry.category === 'mode'
            ? modeFamilies[entry.family]
            : `${displayHz(entry.startHz)} a ${displayHz(entry.endHz)}`;
      return {
        label: catalogCategories[entry.category],
        meta: record.favorite ? `${meta} · Favorita` : meta,
      };
    }
    case 'observation':
      return {
        label: originNames[record.origin.kind],
        tone: ['synthetic', 'simulation'].includes(record.origin.kind) ? 'warm' : undefined,
        meta: [
          displayTime(record.observedAt),
          record.frequencyHz && displayHz(record.frequencyHz),
          record.modulation,
          record.capture ? 'FFT guardada' : undefined,
        ]
          .filter(Boolean)
          .join(' · '),
        details: [
          record.bandwidthHz && `Banda: ${displayHz(record.bandwidthHz)}`,
          record.powerDb !== undefined && `${record.powerDb} dB relativos`,
          record.receiver,
          record.antenna,
          record.position && `${record.position.lat}°, ${record.position.lon}°`,
          record.tags.length > 0 && record.tags.join(', '),
          `Confianza: ${{ unknown: 'sin evaluar', low: 'baja', medium: 'media', high: 'alta' }[record.confidence]}`,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'qso':
      return {
        label: record.mode + (record.submode ? ` · ${record.submode}` : ''),
        meta: [
          record.call,
          displayTime(record.contactedAt),
          record.band,
          record.frequencyHz && displayHz(record.frequencyHz),
        ]
          .filter(Boolean)
          .join(' · '),
        details: [
          record.powerW !== undefined && `${record.powerW} W`,
          record.location,
          record.ownGrid,
          record.grid,
          record.ownGrid &&
            record.grid &&
            `≈ ${maidenheadDistance(record.ownGrid, record.grid).toFixed(0)} km`,
          record.antenna,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'station':
      return {
        label: record.stationType === 'personal' ? 'Contacto personal' : 'Estación conocida',
        meta: [record.call, record.location, record.favorite ? 'Favorita' : '']
          .filter(Boolean)
          .join(' · '),
        details: [record.bands, record.modes, record.contact].filter(Boolean).join(' · '),
      };
    case 'place':
      return {
        label: record.category,
        meta:
          record.geometry.type === 'point'
            ? `${record.geometry.position.lat.toFixed(5)}°, ${record.geometry.position.lon.toFixed(5)}°`
            : record.geometry.type === 'route'
              ? `Ruta · ${record.geometry.points.length} puntos`
              : `Recorrido · ${record.geometry.segments.length} segmentos`,
      };
  }
}

function fileFormats(kind: RadioRecordKind) {
  if (kind === 'place') return ['GeoJSON', 'GPX', 'JSON'];
  if (kind === 'qso') return ['ADIF', 'JSON'];
  return ['JSON'];
}

function exportPage(format: string, records: RadioRecord[], kind: RadioRecordKind) {
  if (format === 'GPX')
    return downloadRadioFile('radio-mapa.gpx', exportGpx(records), 'application/gpx+xml');
  if (format === 'GeoJSON')
    return downloadRadioFile('radio-mapa.geojson', exportGeoJson(records), 'application/geo+json');
  if (format === 'ADIF')
    return downloadRadioFile('radio-contactos.adi', exportAdif(records), 'text/plain');
  return downloadRadioFile(`radio-${kind}.json`, exportRadioJson(records), 'application/json');
}

export function Records({
  kind,
  version,
  overview,
  changed,
  hasMaps = false,
  linkedStation,
}: {
  kind: RadioRecordKind;
  version: number;
  overview: RadioOverview | undefined;
  changed: () => void;
  hasMaps?: boolean;
  linkedStation?: string | undefined;
}) {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [origin, setOrigin] = useState('');
  const [pages, setPages] = useState<string[]>([]);
  const [editor, setEditor] = useState<{ record?: RadioRecord; point?: RadioCoordinate }>();
  const [selected, setSelected] = useState<RadioCoordinate>();
  const [active, setActive] = useState<{ id: string; step: number }>();
  const [preview, setPreview] = useState<RadioRecord>();
  const [layers, setLayers] = useState({
    points: true,
    routes: true,
    observations: true,
    repeaters: true,
  });
  const radioLayer = useRadioResource<GeoFeature[]>(
    kind === 'place' ? '/geo-layer' : null,
    version,
  );
  const related = useRadioResource<RadioRecord>(
    linkedStation ? '/records/' + linkedStation : null,
    version,
  );
  const [mapFocus, setMapFocus] = useState<{ id: number; points: RadioCoordinate[] }>();
  const [format, setFormat] = useState(fileFormats(kind)[0]!);
  const [draftImport, setDraftImport] = useState<{
    reference: string;
    records: RadioRecordInput[];
  }>();
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const filters = new URLSearchParams({ kind, limit: kind === 'place' ? '8' : '20' });
  if (kind === 'qso' && linkedStation) filters.set('stationId', linkedStation);
  if (q) filters.set('q', q);
  if (origin) filters.set('origin', origin);
  const cursor = pages.at(-1);
  if (cursor) filters.set('cursor', cursor);
  const result = useRadioResource<RadioPage>('/records?' + filters, version);
  const records = result.data?.records ?? [];
  const activePlace = records.find(
    (item): item is Extract<RadioRecord, { kind: 'place' }> =>
      item.id === active?.id && item.kind === 'place',
  );

  async function load(file: File) {
    setFeedback(undefined);
    setDraftImport(undefined);
    setBusy(true);
    try {
      const text = await readRadioFile(file);
      const name = file.name.toLowerCase();
      const entries =
        kind === 'qso' && /\.(adi|adif)$/.test(name)
          ? importAdif(text)
          : kind === 'place' && name.endsWith('.gpx')
            ? importGpx(text)
            : kind === 'place' &&
                /\.(geojson|json)$/.test(name) &&
                !text.includes('"dkturbo-radio-v1"')
              ? importGeoJson(text)
              : importRadioJson(text, kind);
      const payload = { reference: file.name.slice(0, 120), records: entries };
      if (new TextEncoder().encode(JSON.stringify(payload)).length > radioJsonLimit) {
        throw new Error(
          'Los datos normalizados superan 1 MiB. Divide el archivo en archivos más pequeños.',
        );
      }
      setDraftImport(payload);
    } catch (error) {
      setFeedback({ text: (error as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function confirmImport() {
    if (!draftImport) return;
    setBusy(true);
    try {
      const { count, skipped } = await radioApi<{ count: number; skipped?: number }>(
        '/imports',
        'POST',
        draftImport,
      );
      setPages([]);
      setDraftImport(undefined);
      setFeedback({
        text: `Importación guardada · ${count} registros${skipped ? ` · ${skipped} duplicados omitidos` : ''}.`,
      });
      changed();
    } catch (error) {
      setFeedback({ text: (error as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function remove(record: RadioRecord) {
    if (!window.confirm(`¿Eliminar «${record.name}» de Radio?`)) return;
    setBusy(true);
    try {
      await radioApi(
        `/records/${record.id}`,
        'DELETE',
        undefined,
        undefined,
        record.kind === 'place' ? record.updatedAt : undefined,
      );
      if (records.length === 1) setPages((current) => current.slice(0, -1));
      if (active?.id === record.id) setActive(undefined);
      if (preview?.id === record.id) setPreview(undefined);
      setFeedback({ text: 'Registro eliminado.' });
      changed();
    } catch (error) {
      setFeedback({ text: (error as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  }

  const features: GeoFeature[] = records.flatMap((item) =>
    item.kind === 'place' && (item.geometry.type === 'point' ? layers.points : layers.routes)
      ? [{ id: item.id, name: item.name, geometry: item.geometry }]
      : [],
  );
  if (kind === 'place' && Array.isArray(radioLayer.data))
    features.push(
      ...radioLayer.data.filter(
        (entry) =>
          (entry.layer === 'observations' && layers.observations) ||
          (entry.layer === 'repeaters' && layers.repeaters),
      ),
    );
  if (selected)
    features.push({
      id: 'selected-point',
      name: 'Coordenadas seleccionadas',
      geometry: { type: 'point', position: selected },
      color: 'amber',
    });

  return (
    <div className={styles.stack}>
      {kind === 'place' && (
        <Section
          title="Mapa de actividad"
          actions={
            selected && (
              <button className={styles.primary} onClick={() => setEditor({ point: selected })}>
                <Plus size={16} /> Guardar coordenadas
              </button>
            )
          }
        >
          <MapView
            source="streets"
            features={features}
            focus={mapFocus}
            onPick={setSelected}
            activeId={activePlace?.id}
            compact
          />
          {selected && (
            <p className={styles.muted}>
              {selected.lat.toFixed(6)}, {selected.lon.toFixed(6)}
            </p>
          )}
          {hasMaps && <Link href="/mapas">Abrir el visor completo de Mapas</Link>}
          <div className={styles.actions}>
            {Object.entries({
              points: 'Puntos',
              routes: 'Rutas y recorridos',
              observations: 'Observaciones recientes',
              repeaters: 'Repetidores',
            }).map(([key, label]) => {
              const layer = key as keyof typeof layers;
              return (
                <label className={styles.check} key={key}>
                  <input
                    type="checkbox"
                    checked={layers[layer]}
                    onChange={(event) => setLayers({ ...layers, [layer]: event.target.checked })}
                  />
                  {label}
                </label>
              );
            })}
          </div>
          <p className={styles.muted}>
            El mapa muestra los elementos de la página y las observaciones georreferenciadas
            recientes. Toca el mapa para seleccionar coordenadas.
          </p>
        </Section>
      )}
      <Section
        title={titles[kind]}
        actions={
          <button className={styles.primary} onClick={() => setEditor({})}>
            <Plus size={17} />
            {newTitles[kind]}
          </button>
        }
      >
        {kind === 'device' && (
          <p className={styles.muted}>
            El inventario guarda las capacidades declaradas. La detección, conexión y operación
            requieren telemetría de un adaptador registrado.
          </p>
        )}
        {kind === 'catalog' && (
          <div className={styles.references}>
            <a
              href="https://boe.es/buscar/act.php?id=BOE-A-2026-15661"
              target="_blank"
              rel="noreferrer"
            >
              CNAF · atribuciones oficiales (BOE)
            </a>
            <a
              href="https://www.iaru-r1.org/on-the-air/band-plans/"
              target="_blank"
              rel="noreferrer"
            >
              IARU Región 1 · recomendaciones operativas
            </a>
          </div>
        )}
        {linkedStation && related.data?.kind === 'station' && (
          <Notice>
            {related.data.call} · {related.data.name}
          </Notice>
        )}
        {editor && (
          <RecordEditor
            key={editor.record?.id ?? String(editor.point?.lat) + String(editor.point?.lon)}
            kind={kind}
            record={editor.record}
            point={editor.point}
            hasMaps={hasMaps}
            cancel={() => setEditor(undefined)}
            saved={(record) => {
              if (!editor.record) setPages([]);
              if (preview?.id === record.id) setPreview(record);
              setEditor(undefined);
              setFeedback({ text: 'Registro guardado.' });
              changed();
            }}
          />
        )}
        {feedback && <Notice error={feedback.error ?? false}>{feedback.text}</Notice>}
        <div className={styles.recordsToolbar}>
          <form
            className={styles.search}
            onSubmit={(event) => {
              event.preventDefault();
              setQ(search.trim());
              setPages([]);
            }}
          >
            <input
              type="search"
              aria-label="Buscar registros"
              placeholder="Buscar por nombre, datos o etiquetas"
              maxLength={100}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                if (!event.target.value) {
                  setQ('');
                  setPages([]);
                }
              }}
            />
            <button>Buscar</button>
          </form>
          <select
            aria-label="Filtrar por procedencia"
            value={origin}
            onChange={(event) => {
              setOrigin(event.target.value);
              setPages([]);
            }}
          >
            <option value="">Todas las procedencias</option>
            {radioOrigins.map((value) => (
              <option value={value} key={value}>
                {originNames[value]}
              </option>
            ))}
          </select>
        </div>
        {result.loading && <Empty>Cargando registros…</Empty>}
        {result.error && (
          <Notice error>
            {result.error} <button onClick={changed}>Reintentar</button>
          </Notice>
        )}
        {result.data && !records.length && (
          <Empty>{q || origin ? 'La búsqueda no tiene coincidencias.' : emptyMessages[kind]}</Empty>
        )}
        {records.length > 0 && (
          <ul className={styles.recordList}>
            {records.map((record) => {
              const info = formatRecord(record, overview);
              return (
                <li key={record.id} className={styles.record}>
                  <div className={styles.recordText}>
                    <div className={styles.recordTitle}>
                      <strong>{record.name}</strong>
                      <span className={styles.badge} data-tone={info.tone}>
                        {info.label}
                      </span>
                    </div>
                    <p>{info.meta}</p>
                    <details>
                      <summary>Detalles</summary>
                      <div>
                        {originNames[record.origin.kind]} · {record.origin.reference}
                      </div>
                      {info.details && <div>{info.details}</div>}
                      {record.notes && <div>{record.notes}</div>}
                      {hasMaps && record.kind === 'observation' && record.placeId && (
                        <Link href={`/mapas?lugar=${record.placeId}`}>Lugar vinculado</Link>
                      )}
                      {record.kind === 'qso' && record.stationId && (
                        <Link href={`/radio?vista=estaciones&estacion=${record.stationId}`}>
                          Estación vinculada
                        </Link>
                      )}
                    </details>
                  </div>
                  <div className={styles.recordActions}>
                    {record.kind === 'station' && (
                      <Link
                        className={styles.button}
                        href={`/radio?vista=radioaficion&estacion=${record.id}`}
                      >
                        Historial QSO
                      </Link>
                    )}
                    {record.kind === 'place' && (
                      <button
                        onClick={() => {
                          setActive((current) => ({
                            id: record.id,
                            step: (current?.step ?? 0) + 1,
                          }));
                          setMapFocus((current) => ({
                            id: (current?.id ?? 0) + 1,
                            points: geometryLines(record.geometry).flat(),
                          }));
                        }}
                      >
                        Centrar
                      </button>
                    )}
                    {record.kind === 'observation' && record.capture && (
                      <button
                        onClick={() => setPreview(preview?.id === record.id ? undefined : record)}
                      >
                        {preview?.id === record.id ? 'Cerrar FFT' : 'Ver FFT'}
                      </button>
                    )}
                    <button
                      disabled={busy}
                      aria-label={`Editar ${record.name}`}
                      title="Editar"
                      onClick={() => setEditor({ record })}
                    >
                      <Edit3 size={16} />
                    </button>
                    <button
                      disabled={busy}
                      aria-label={`Eliminar ${record.name}`}
                      title="Eliminar"
                      onClick={() => void remove(record)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {preview?.kind === 'observation' && preview.capture && (
          <div className={styles.stackSmall}>
            <div className={styles.plotLabel}>
              {preview.name} <span>Histórico · {originNames[preview.origin.kind]}</span>
            </div>
            <SpectrumPlot bins={preview.capture.binsDbfs} settings={preview.capture.settings} />
            {preview.captureExpiresAt && (
              <p className={styles.muted}>
                Retención de la FFT hasta {displayTime(preview.captureExpiresAt)}.
              </p>
            )}
          </div>
        )}
        {(pages.length > 0 || result.data?.next) && (
          <div className={styles.actions}>
            <button
              disabled={!pages.length}
              onClick={() => setPages((current) => current.slice(0, -1))}
            >
              <ChevronLeft size={16} /> Anterior
            </button>
            <span className={styles.muted}>Página {pages.length + 1}</span>
            <button
              disabled={!result.data?.next}
              onClick={() => {
                const next = result.data?.next;
                if (next) setPages((current) => [...current, next]);
              }}
            >
              Siguiente <ChevronRight size={16} />
            </button>
          </div>
        )}
        <div className={styles.transfer}>
          <Field label="Formato de exportación">
            <select value={format} onChange={(event) => setFormat(event.target.value)}>
              {fileFormats(kind).map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </Field>
          <button disabled={!records.length} onClick={() => exportPage(format, records, kind)}>
            <Download size={16} /> Exportar página
          </button>
          <label className={styles.upload}>
            <Upload size={16} /> Importar archivo
            <input
              type="file"
              aria-label="Importar archivo"
              disabled={busy}
              accept={
                kind === 'place'
                  ? '.json,.geojson,.gpx'
                  : kind === 'qso'
                    ? '.json,.adi,.adif'
                    : '.json'
              }
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void load(file);
                event.target.value = '';
              }}
            />
          </label>
        </div>
        {draftImport && (
          <Notice>
            <span>
              {draftImport.reference} · {draftImport.records.length} registros listos
            </span>
            <button className={styles.primary} disabled={busy} onClick={() => void confirmImport()}>
              Confirmar importación
            </button>
            <button disabled={busy} onClick={() => setDraftImport(undefined)}>
              Cancelar
            </button>
          </Notice>
        )}
      </Section>
    </div>
  );
}
