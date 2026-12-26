'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Crosshair,
  Filter,
  Flag,
  Layers,
  MapPin,
  Menu,
  Plus,
  Route,
  Search,
  X,
} from 'lucide-react';
import {
  geoPlaceInput,
  radioRoutePointLimit,
  type GeoFeature,
  type GeoPlace,
  type GeoPlaceInput,
  type RadioCoordinate,
  type RadioGeometry,
} from '@dkturbo/contracts/radio';
import { downloadRadioFile, radioApi, readRadioFile } from '../radio/api';
import { exportGeoJson, exportGpx, importGeoJson, importGpx } from '../radio/formats';
import { area, bearing, distance, geometryLines, maidenhead, routeStats } from './geo-math';
import { mapApi, resolveSpain, searchSpain, type GeoPage, type SearchResult } from './map-api';
import { mapSources, regions, type MapSource } from './map-sources';
import { MapView } from './map-view';
import { useTrack } from './use-track';
import styles from './maps.module.css';

type Mode = 'browse' | 'point' | 'route' | 'measure';
type Draft = {
  record?: GeoPlace;
  point?: RadioCoordinate;
  vertices?: RadioCoordinate[];
  track?: RadioCoordinate[][];
};
const origin = { kind: 'manual', reference: 'DKTURBO OS Mapas' } as const;
const activities = {
  'road-bike': 'Bicicleta de carretera',
  'mountain-bike': 'Bicicleta de montaña',
  walk: 'A pie',
  hike: 'Senderismo',
  run: 'Running',
  custom: 'Personalizada',
} as const;
const categorySuggestions = [
  'Personal',
  'Campamento',
  'Agua',
  'Mirador',
  'Aparcamiento',
  'Infraestructura',
];
const fmt = (metres: number) =>
  metres < 1000 ? `${metres.toFixed(0)} m` : `${(metres / 1000).toFixed(2)} km`;
const coordinate = (p: RadioCoordinate) => `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`;

function Elevation({
  shape,
  activity,
}: {
  shape: RadioGeometry;
  activity?: NonNullable<GeoPlaceInput['details']>['activity'];
}) {
  if (shape.type === 'point') return null;
  const stats = routeStats(shape);
  const values = stats.elevations?.flatMap((line) => line.map((p) => p.height));
  const low = values?.reduce((a, b) => Math.min(a, b), Infinity) ?? 0;
  const high = values?.reduce((a, b) => Math.max(a, b), -Infinity) ?? 0;
  const speed = activity
    ? { 'road-bike': 20, 'mountain-bike': 12, walk: 4, hike: 3.5, run: 8, custom: 4 }[activity]
    : 4;
  return (
    <div className={styles.measure}>
      <strong>{fmt(stats.total)}</strong> · {Math.ceil((stats.total / 1000 / speed) * 60)} min
      estimados a {speed} km/h
      {stats.elevations && (
        <>
          <div>
            Ascenso {stats.up.toFixed(0)} m · descenso {stats.down.toFixed(0)} m
          </div>
          <svg viewBox="0 0 300 58" role="img" aria-label="Perfil de elevaciones registradas">
            {stats.elevations.map((segment, index) => (
              <polyline
                key={index}
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                points={segment
                  .map(
                    (p) =>
                      `${2 + (p.metres / Math.max(1, stats.total)) * 296},${54 - ((p.height - low) / Math.max(1, high - low)) * 50}`,
                  )
                  .join(' ')}
              />
            ))}
          </svg>
        </>
      )}
    </div>
  );
}

function Details({ place }: { place: GeoPlace }) {
  return (
    <div className={styles.context}>
      <h2>{place.name}</h2>
      <p>
        {place.category} · {place.origin.reference}
      </p>
      {place.geometry.type === 'point' && (
        <p className={styles.mono}>
          {coordinate(place.geometry.position)} · {maidenhead(place.geometry.position)}
          {place.geometry.position.elevationM !== undefined &&
            ` · ${place.geometry.position.elevationM} m`}
          {place.geometry.position.accuracyM !== undefined &&
            ` · ±${place.geometry.position.accuracyM.toFixed(0)} m`}
        </p>
      )}
      {place.details?.observedAt && <p>Observado {place.details.observedAt}</p>}
      {place.details?.reference && <p>{place.details.reference}</p>}
      {place.notes && <p>{place.notes}</p>}
      <Elevation shape={place.geometry} activity={place.details?.activity} />
    </div>
  );
}

export function MapsWorkspace({
  showRadio,
  initialId,
  initialRadio,
}: {
  showRadio: boolean;
  initialId?: string | undefined;
  initialRadio?: string | undefined;
}) {
  const [source, setSource] = useState<MapSource>('streets');
  const [panel, setPanel] = useState(true);
  const [layerMenu, setLayerMenu] = useState(false);
  const [layers, setLayers] = useState({
    personal: true,
    sport: true,
    observations: false,
    repeaters: Boolean(initialRadio),
  });
  const [mode, setMode] = useState<Mode>('browse');
  const [places, setPlaces] = useState<GeoPlace[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [selected, setSelected] = useState<GeoPlace>();
  const [radioSelection, setRadioSelection] = useState<GeoFeature>();
  const [rf, setRf] = useState<GeoFeature[]>([]);
  const [draft, setDraft] = useState<Draft>();
  const [picked, setPicked] = useState<RadioCoordinate>();
  const [position, setPosition] = useState<RadioCoordinate>();
  const [measuring, setMeasuring] = useState<RadioCoordinate[]>([]);
  const [focus, setFocus] = useState<{ id: number; points: RadioCoordinate[]; zoom?: number }>();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [favorites, setFavorites] = useState(false);
  const [nearby, setNearby] = useState(false);
  const [radius, setRadius] = useState('');
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [searching, setSearching] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const [external, setExternal] = useState<SearchResult[]>();
  const [pendingImport, setPendingImport] = useState<{
    reference: string;
    places: GeoPlaceInput[];
  }>();
  const sequence = useRef(0);
  const searchRequest = useRef<AbortController | null>(null);
  const track = useTrack();
  const showLayers = layers.observations || layers.repeaters;

  function centre(points: RadioCoordinate[], zoom?: number) {
    setFocus({ id: ++sequence.current, points, ...(zoom === undefined ? {} : { zoom }) });
  }
  function fail(error: unknown) {
    setMessage({
      text: error instanceof Error ? error.message : 'No se pudo completar la operación.',
      error: true,
    });
  }

  useEffect(() => {
    const request = new AbortController();
    const params = new URLSearchParams({ q, limit: '20' });
    void mapApi<GeoPage>('/places?' + params, { signal: request.signal }).then(
      (page) => {
        if (!request.signal.aborted) {
          setPlaces(page.records);
          setNext(page.next);
          setLoading(false);
        }
      },
      (error) => {
        if (!request.signal.aborted) {
          fail(error);
          setLoading(false);
        }
      },
    );
    return () => request.abort();
  }, [q, version]);
  useEffect(() => {
    if (!initialId) return;
    const request = new AbortController();
    void mapApi<GeoPlace>('/places/' + encodeURIComponent(initialId), {
      signal: request.signal,
    }).then(
      (place) => {
        if (!request.signal.aborted) {
          setSelected(place);
          centre(geometryLines(place.geometry).flat());
        }
      },
      (error) => {
        if (!request.signal.aborted) fail(error);
      },
    );
    return () => request.abort();
  }, [initialId]);
  useEffect(() => {
    if (!showRadio || !showLayers) return;
    const request = new AbortController();
    void radioApi<GeoFeature[]>('/geo-layer', 'GET', undefined, request.signal).then(
      (records) => {
        if (!request.signal.aborted) {
          setRf(records);
          const wanted = records.find((item) => item.id === initialRadio);
          if (wanted) {
            setRadioSelection(wanted);
            centre(geometryLines(wanted.geometry).flat());
          }
        }
      },
      (error) => {
        if (!request.signal.aborted) {
          setRf([]);
          fail(error);
        }
      },
    );
    return () => request.abort();
  }, [showRadio, showLayers, initialRadio]);
  useEffect(() => () => searchRequest.current?.abort(), []);

  const shown = useMemo(() => {
    const records = places.filter(
      (item) => (!category || item.category === category) && (!favorites || item.details?.favorite),
    );
    if (!position || !nearby) return records;
    const value = (item: GeoPlace) => distance(position, geometryLines(item.geometry)[0]![0]!);
    return records
      .filter((item) => !radius || value(item) <= Number(radius) * 1000)
      .sort((a, b) => value(a) - value(b));
  }, [places, category, favorites, position, nearby, radius]);

  const features: GeoFeature[] = shown.flatMap((place) => {
    const layer = place.details?.activity ? 'sport' : 'personal';
    if (!layers[layer] || place.id === draft?.record?.id) return [];
    return [
      {
        id: place.id,
        name: place.name,
        geometry: place.geometry,
        layer,
        ...(place.details?.color ? { color: place.details.color } : {}),
        ...(place.details?.icon ? { icon: place.details.icon } : {}),
      },
    ];
  });
  features.push(
    ...rf.filter(
      (feature) =>
        (feature.layer === 'observations' && layers.observations) ||
        (feature.layer === 'repeaters' && layers.repeaters),
    ),
  );
  if (position)
    features.push({
      id: 'position',
      name: 'Mi posición',
      geometry: { type: 'point', position },
      color: 'blue',
    });
  if (picked && !draft)
    features.push({
      id: 'selection',
      name: coordinate(picked),
      geometry: { type: 'point', position: picked },
      color: 'amber',
    });
  const draw = draft?.vertices ?? measuring;
  if (draw.length >= 2)
    features.push({
      id: 'draft',
      name: mode === 'measure' ? 'Medición' : 'Ruta en edición',
      geometry: { type: 'route', points: draw },
      color: 'amber',
    });
  for (const [index, line] of track.segments.entries())
    if (line.length >= 2 && track.state !== 'idle') {
      features.push({
        id: `track-${index}`,
        name: 'GPS · recorrido en curso',
        geometry: { type: 'route', points: line },
        color: 'rose',
      });
    }

  function choose(place: GeoPlace) {
    setRadioSelection(undefined);
    setSelected(place);
    setPanel(true);
    centre(geometryLines(place.geometry).flat());
  }
  function pick(point: RadioCoordinate) {
    setPicked(point);
    if (mode === 'measure') {
      setMeasuring((line) => (line.length < 100 ? [...line, point] : line));
      return;
    }
    if (mode === 'route') {
      setDraft((current) => ({
        ...current,
        vertices:
          (current?.vertices?.length ?? 0) < radioRoutePointLimit
            ? [...(current?.vertices ?? []), point]
            : (current?.vertices ?? []),
      }));
      return;
    }
    if (mode === 'point') {
      setDraft((current) => ({ ...current, point }));
    }
  }
  function edit(place: GeoPlace) {
    const shape = place.geometry;
    setDraft({
      record: place,
      ...(shape.type === 'point'
        ? { point: shape.position }
        : shape.type === 'route'
          ? { vertices: shape.points }
          : { track: shape.segments }),
    });
    setMode(shape.type === 'point' ? 'point' : shape.type === 'route' ? 'route' : 'browse');
    setPanel(true);
  }
  function newDraft(nextMode: Mode) {
    setSelected(undefined);
    setRadioSelection(undefined);
    setPanel(true);
    setMode(nextMode);
    setDraft(
      nextMode === 'point'
        ? picked
          ? { point: picked }
          : {}
        : nextMode === 'route'
          ? { vertices: [] }
          : undefined,
    );
    if (nextMode === 'measure') setMeasuring([]);
  }

  async function save(form: FormData) {
    if (!draft) return;
    const value = (key: string) => String(form.get(key) ?? '').trim();
    const number = (key: string) => (value(key) === '' ? NaN : Number(value(key)));
    let geometry: RadioGeometry;
    if (draft.track) geometry = { type: 'track', segments: draft.track };
    else if (draft.vertices) geometry = { type: 'route', points: draft.vertices };
    else
      geometry = {
        type: 'point',
        position: {
          ...(draft.point?.lat === number('lat') && draft.point?.lon === number('lon')
            ? draft.point
            : {}),
          lat: number('lat'),
          lon: number('lon'),
          ...(value('elevation') &&
          ((draft.point?.lat === number('lat') && draft.point?.lon === number('lon')) ||
            draft.point?.elevationM !== number('elevation'))
            ? { elevationM: number('elevation') }
            : {}),
        },
      };
    const previous = draft.record;
    const date = value('observedAt');
    const input = geoPlaceInput.safeParse({
      kind: 'place',
      name: value('name'),
      category: value('category'),
      notes: value('notes') || undefined,
      origin:
        previous?.origin ??
        (draft.track ? { kind: 'manual', reference: 'GPS del navegador' } : origin),
      geometry,
      details: {
        ...previous?.details,
        color: value('color'),
        icon: value('icon'),
        status: value('status'),
        activity: value('activity') || undefined,
        favorite: form.has('favorite'),
        tags: value('tags')
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
        reference: value('reference') || undefined,
        observedAt: date ? `${date}:00Z` : previous?.details?.observedAt,
        method: previous?.details?.method ?? (draft.track ? 'gps' : 'drawn'),
      },
    });
    if (!input.success) {
      setMessage({
        text: 'Revisa las coordenadas, el nombre y la geometría. Una ruta requiere dos puntos.',
        error: true,
      });
      return;
    }
    setSaving(true);
    try {
      const result = await mapApi<GeoPlace>(previous ? '/places/' + previous.id : '/places', {
        method: previous ? 'PUT' : 'POST',
        headers: {
          'content-type': 'application/json',
          ...(previous ? { 'if-match': previous.updatedAt } : {}),
        },
        body: JSON.stringify(input.data),
      });
      setDraft(undefined);
      setMode('browse');
      choose(result);
      setVersion(version + 1);
      if (track.state === 'finished') track.clear();
      setMessage({ text: 'Guardado en Mapas.' });
    } catch (error) {
      fail(error);
    } finally {
      setSaving(false);
    }
  }
  async function erase(place: GeoPlace) {
    if (!window.confirm(`¿Eliminar «${place.name}»?`)) return;
    try {
      await mapApi('/places/' + place.id, {
        method: 'DELETE',
        headers: { 'if-match': place.updatedAt },
      });
      setSelected(undefined);
      setVersion(version + 1);
    } catch (error) {
      fail(error);
    }
  }
  async function searchExternal() {
    const text = search.trim();
    if (text.length < 3) return;
    searchRequest.current?.abort();
    const request = new AbortController();
    searchRequest.current = request;
    setSearching(true);
    setExternal(undefined);
    try {
      setExternal(await searchSpain(text, request.signal));
    } catch (error) {
      if (!request.signal.aborted) fail(error);
    } finally {
      if (!request.signal.aborted) setSearching(false);
    }
  }
  function searchLocal() {
    const text = search.trim();
    const parts = /^(-?\d+(?:\.\d+)?)\s*[,;]\s*(-?\d+(?:\.\d+)?)$/.exec(text);
    if (parts) {
      const lat = Number(parts[1]),
        lon = Number(parts[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
        const point = { lat, lon };
        pick(point);
        centre([point], 13);
        return;
      }
    }
    if (q !== text) {
      setQ(text);
      setLoading(true);
    }
  }
  async function openResult(item: SearchResult) {
    searchRequest.current?.abort();
    const request = new AbortController();
    searchRequest.current = request;
    setSearching(true);
    try {
      const point = await resolveSpain(item, request.signal);
      if (!request.signal.aborted) {
        pick(point);
        centre([point], 13);
      }
    } catch (error) {
      if (!request.signal.aborted) fail(error);
    } finally {
      if (!request.signal.aborted) setSearching(false);
    }
  }
  async function importFile(file: File) {
    setPendingImport(undefined);
    try {
      const raw = await readRadioFile(file);
      const records = file.name.toLowerCase().endsWith('.gpx')
        ? importGpx(raw)
        : importGeoJson(raw);
      setPendingImport({
        reference: file.name.slice(0, 120),
        places: records.filter((item) => item.kind === 'place'),
      });
    } catch (error) {
      fail(error);
    }
  }
  async function confirmImport() {
    if (!pendingImport) return;
    setSaving(true);
    try {
      const payload = await mapApi<{ count: number; skipped: number }>('/imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(pendingImport),
      });
      setPendingImport(undefined);
      setVersion(version + 1);
      setMessage({
        text: `${payload.count} incorporados · ${payload.skipped} duplicados omitidos.`,
      });
    } catch (error) {
      fail(error);
    } finally {
      setSaving(false);
    }
  }
  function exportFile(format: 'gpx' | 'geojson', records: GeoPlace[]) {
    downloadRadioFile(
      'dkturbo-mapas.' + format,
      format === 'gpx' ? exportGpx(records) : exportGeoJson(records),
      format === 'gpx' ? 'application/gpx+xml' : 'application/geo+json',
    );
  }
  function locate(near = false) {
    track.locate((point) => {
      setPosition(point);
      centre([point]);
      if (near) setNearby(true);
    });
  }
  const vertices = draft?.vertices;
  const editPoints =
    mode === 'measure'
      ? measuring
      : (vertices ?? (mode === 'point' && draft?.point ? [draft.point] : undefined));
  const measure =
    measuring.length >= 2 ? routeStats({ type: 'route', points: measuring }) : undefined;

  return (
    <main className={styles.page}>
      <div className={styles.top}>
        <Link aria-label="Volver a Inicio" href="/" className="system-back">
          <ArrowLeft />
        </Link>
        <h1>Mapas</h1>
        <form
          className={styles.search}
          onSubmit={(event) => {
            event.preventDefault();
            searchLocal();
          }}
        >
          <input
            aria-label="Buscar lugares o coordenadas"
            placeholder="Lugares guardados o latitud, longitud"
            value={search}
            maxLength={100}
            onChange={(event) => setSearch(event.target.value)}
          />
          <button aria-label="Buscar en mis datos">
            <Search size={18} />
          </button>
        </form>
        <button onClick={() => setLayerMenu(!layerMenu)} aria-expanded={layerMenu}>
          <Layers size={17} /> <span>Capas</span>
        </button>
        <button onClick={() => locate()} aria-label="Mi posición">
          <Crosshair size={19} />
        </button>
        <button
          onClick={() => setPanel(!panel)}
          aria-label={panel ? 'Cerrar panel' : 'Abrir panel'}
          aria-expanded={panel}
        >
          <Menu size={19} />
        </button>
      </div>
      <div className={styles.body}>
        <MapView
          source={source}
          features={features}
          focus={focus}
          activeId={selected?.id}
          editPoints={editPoints}
          onPick={pick}
          onEdit={(index, point) => {
            if (mode === 'measure') {
              setMeasuring(measuring.map((p, i) => (i === index ? point : p)));
              return;
            }
            if (vertices) {
              setDraft({
                ...draft,
                vertices: vertices.map((p, i) => (i === index ? point : p)),
              });
              return;
            }
            if (draft) setDraft({ ...draft, point });
          }}
          onSelect={(feature) => {
            const place = places.find((item) => item.id === feature.id);
            if (place) choose(place);
            else if (feature.layer === 'observations' || feature.layer === 'repeaters') {
              setSelected(undefined);
              setRadioSelection(feature);
              setPanel(true);
            }
          }}
        />
        <div className={styles.mapActions}>
          <button aria-pressed={mode === 'point'} onClick={() => newDraft('point')}>
            <MapPin size={16} /> <span>Punto</span>
          </button>
          <button aria-pressed={mode === 'route'} onClick={() => newDraft('route')}>
            <Route size={16} /> <span>Ruta</span>
          </button>
          <button aria-pressed={mode === 'measure'} onClick={() => newDraft('measure')}>
            <Flag size={16} /> <span>Medir</span>
          </button>
        </div>
        {layerMenu && (
          <section className={styles.layers} aria-label="Capas del mapa">
            <h2>Mapa base</h2>
            {Object.entries(mapSources).map(([id, item]) => (
              <label key={id}>
                <input
                  name="basemap"
                  type="radio"
                  checked={source === id}
                  onChange={() => setSource(id as MapSource)}
                />
                {item.name}
              </label>
            ))}
            <h2>Capas de datos</h2>
            {Object.entries({
              personal: 'Puntos y rutas personales',
              sport: 'Deporte',
              ...(showRadio ? { observations: 'Observaciones RF', repeaters: 'Repetidores' } : {}),
            }).map(([id, label]) => (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={layers[id as keyof typeof layers]}
                  onChange={(event) => setLayers({ ...layers, [id]: event.target.checked })}
                />
                {label}
              </label>
            ))}
            <div className={styles.buttons}>
              {Object.entries({ Spain: 'España', Aragon: 'Aragón', Valencia: 'Valencia' }).map(
                ([key, label]) => (
                  <button
                    key={key}
                    onClick={() => {
                      const region = regions[key as keyof typeof regions];
                      centre([region], region.zoom);
                    }}
                  >
                    {label}
                  </button>
                ),
              )}
            </div>
          </section>
        )}
        {panel && (
          <aside className={styles.panel} aria-label="Herramientas y elementos de Mapas">
            <header>
              <h2>
                {draft
                  ? draft.record
                    ? 'Editar elemento'
                    : 'Nuevo elemento'
                  : mode === 'measure'
                    ? 'Medición'
                    : radioSelection
                      ? 'Capa Radio'
                      : 'Mis lugares'}
              </h2>
              <button onClick={() => setPanel(false)} aria-label="Cerrar panel lateral">
                <X size={17} />
              </button>
            </header>
            {message && (
              <p
                className={message.error ? styles.error : styles.notice}
                role={message.error ? 'alert' : 'status'}
              >
                {message.text}
              </p>
            )}
            {track.error && (
              <p className={styles.error} role="alert">
                {track.error}
              </p>
            )}
            {mode === 'measure' && (
              <div className={styles.context}>
                <p>
                  Selecciona puntos sobre el mapa. Arrastra los vértices para ajustar la medida.
                </p>
                {measure && (
                  <p>
                    {fmt(measure.total)} · rumbo inicial{' '}
                    {bearing(measuring[0]!, measuring[1]!).toFixed(1)}°
                    {measuring.length > 2 && ` · área ${(area(measuring) / 1e6).toFixed(3)} km²`}
                  </p>
                )}
                <button
                  onClick={() => setMeasuring(measuring.slice(0, -1))}
                  disabled={!measuring.length}
                >
                  Quitar último
                </button>
              </div>
            )}
            {radioSelection && (
              <div className={styles.context}>
                <h2>{radioSelection.name}</h2>
                <p>{radioSelection.details}</p>
                <Link href="/radio?vista=repetidores">Abrir Radio</Link>
              </div>
            )}
            {selected && !draft && (
              <>
                <Details place={selected} />
                <div className={styles.buttons}>
                  <button onClick={() => edit(selected)}>Editar</button>
                  <button
                    onClick={() => {
                      const {
                        id: _id,
                        createdAt: _created,
                        updatedAt: _updated,
                        ...input
                      } = selected;
                      void mapApi<GeoPlace>('/places', {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({
                          ...input,
                          name: (input.name + ' (copia)').slice(0, 100),
                        }),
                      }).then((copy) => {
                        choose(copy);
                        setVersion(version + 1);
                      }, fail);
                    }}
                  >
                    Duplicar
                  </button>
                  <button onClick={() => void erase(selected)}>Eliminar</button>
                  <button onClick={() => exportFile('gpx', [selected])}>GPX</button>
                  <button onClick={() => exportFile('geojson', [selected])}>GeoJSON</button>
                </div>
              </>
            )}
            {draft && (
              <form
                key={draft.record?.id ?? 'new'}
                className={styles.editor}
                onSubmit={(event) => {
                  event.preventDefault();
                  void save(new FormData(event.currentTarget));
                }}
              >
                {vertices && (
                  <>
                    <p>Añade vértices en el mapa. La línea dibujada es una planificación manual.</p>
                    <ol className={styles.vertices}>
                      {vertices.slice(0, 120).map((point, index) => (
                        <li key={index}>
                          <span>{coordinate(point)}</span>
                          <button
                            type="button"
                            aria-label={`Subir punto ${index + 1}`}
                            disabled={!index}
                            onClick={() => {
                              const points = [...vertices];
                              [points[index - 1], points[index]] = [
                                points[index]!,
                                points[index - 1]!,
                              ];
                              setDraft({ ...draft, vertices: points });
                            }}
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            type="button"
                            aria-label={`Bajar punto ${index + 1}`}
                            disabled={index >= vertices.length - 1}
                            onClick={() => {
                              const points = [...vertices];
                              [points[index], points[index + 1]] = [
                                points[index + 1]!,
                                points[index]!,
                              ];
                              setDraft({ ...draft, vertices: points });
                            }}
                          >
                            <ArrowDown size={13} />
                          </button>
                          <button
                            type="button"
                            aria-label={`Quitar punto ${index + 1}`}
                            onClick={() =>
                              setDraft({
                                ...draft,
                                vertices: vertices.filter((_, i) => i !== index),
                              })
                            }
                          >
                            <X size={13} />
                          </button>
                        </li>
                      ))}
                    </ol>
                    {vertices.length > 120 && (
                      <p>
                        Se muestran los primeros 120 vértices para editar. El archivo conserva todos
                        los puntos.
                      </p>
                    )}
                    {vertices.length > 1 && (
                      <Elevation shape={{ type: 'route', points: vertices }} />
                    )}
                  </>
                )}
                {draft.track && <Elevation shape={{ type: 'track', segments: draft.track }} />}
                <label>
                  Nombre
                  <input name="name" maxLength={100} required defaultValue={draft.record?.name} />
                </label>
                {!vertices && !draft.track && (
                  <div
                    className={styles.fields}
                    key={draft.point ? coordinate(draft.point) : 'manual'}
                  >
                    <label>
                      Latitud
                      <input
                        name="lat"
                        type="number"
                        step="any"
                        min={-90}
                        max={90}
                        required
                        defaultValue={draft.point?.lat}
                      />
                    </label>
                    <label>
                      Longitud
                      <input
                        name="lon"
                        type="number"
                        step="any"
                        min={-180}
                        max={180}
                        required
                        defaultValue={draft.point?.lon}
                      />
                    </label>
                    <label>
                      Altitud (m)
                      <input
                        name="elevation"
                        type="number"
                        step="any"
                        defaultValue={draft.point?.elevationM}
                      />
                    </label>
                  </div>
                )}
                <div className={styles.fields}>
                  <label>
                    Categoría
                    <input
                      name="category"
                      list="map-categories"
                      defaultValue={draft.record?.category ?? 'Personal'}
                      maxLength={60}
                      required
                    />
                  </label>
                  <datalist id="map-categories">
                    {categorySuggestions.map((item) => (
                      <option key={item}>{item}</option>
                    ))}
                  </datalist>
                  <label>
                    Estado
                    <select name="status" defaultValue={draft.record?.details?.status ?? 'saved'}>
                      <option value="saved">Guardado</option>
                      <option value="planned">Pendiente</option>
                      <option value="visited">Visitado</option>
                    </select>
                  </label>
                  <label>
                    Color
                    <select name="color" defaultValue={draft.record?.details?.color ?? 'mint'}>
                      <option value="mint">Verde</option>
                      <option value="amber">Ámbar</option>
                      <option value="blue">Azul</option>
                      <option value="rose">Rosa</option>
                    </select>
                  </label>
                  <label>
                    Icono
                    <select name="icon" defaultValue={draft.record?.details?.icon ?? 'pin'}>
                      {Object.entries({
                        pin: 'Punto',
                        flag: 'Bandera',
                        water: 'Agua',
                        camp: 'Campamento',
                        mountain: 'Montaña',
                        parking: 'Aparcamiento',
                      }).map(([id, label]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {(vertices || draft.track) && (
                    <label>
                      Modalidad
                      <select name="activity" defaultValue={draft.record?.details?.activity ?? ''}>
                        <option value="">Sin modalidad</option>
                        {Object.entries(activities).map(([id, label]) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
                <label>
                  Fecha de observación (UTC)
                  <input
                    name="observedAt"
                    type="datetime-local"
                    defaultValue={draft.record?.details?.observedAt?.slice(0, 16)}
                  />
                </label>
                <label>
                  Etiquetas
                  <input
                    name="tags"
                    maxLength={360}
                    defaultValue={draft.record?.details?.tags?.join(', ')}
                  />
                </label>
                <label>
                  Notas
                  <textarea name="notes" maxLength={2000} defaultValue={draft.record?.notes} />
                </label>
                <label>
                  Referencia de archivo o fuente
                  <input
                    name="reference"
                    maxLength={250}
                    defaultValue={draft.record?.details?.reference}
                  />
                </label>
                <label className={styles.check}>
                  <input
                    name="favorite"
                    type="checkbox"
                    defaultChecked={draft.record?.details?.favorite}
                  />{' '}
                  Favorito
                </label>
                <div className={styles.buttons}>
                  <button className={styles.primary} disabled={saving}>
                    Guardar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDraft(undefined);
                      setMode('browse');
                    }}
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            )}
            {!draft && (
              <>
                <div className={styles.buttons}>
                  <button
                    onClick={() => void searchExternal()}
                    disabled={search.trim().length < 3 || searching}
                  >
                    Buscar en CartoCiudad
                  </button>
                  {position && (
                    <button
                      onClick={() => {
                        newDraft('point');
                        setDraft({ point: position });
                      }}
                    >
                      Guardar mi posición
                    </button>
                  )}
                </div>
                {external && (
                  <ul className={styles.items}>
                    {external.length ? (
                      external.map((item, index) => (
                        <li key={index}>
                          <button onClick={() => void openResult(item)} disabled={searching}>
                            {item.address}
                          </button>
                        </li>
                      ))
                    ) : (
                      <li>Sin resultados.</li>
                    )}
                  </ul>
                )}
                <details className={styles.filters}>
                  <summary>
                    <Filter size={15} /> Filtros de la lista
                  </summary>
                  <label>
                    Categoría{' '}
                    <select value={category} onChange={(event) => setCategory(event.target.value)}>
                      <option value="">Todas</option>
                      {[...new Set(places.map((place) => place.category))].sort().map((name) => (
                        <option key={name}>{name}</option>
                      ))}
                    </select>
                  </label>
                  <label className={styles.check}>
                    <input
                      type="checkbox"
                      checked={favorites}
                      onChange={(event) => setFavorites(event.target.checked)}
                    />{' '}
                    Favoritos
                  </label>
                  <label className={styles.check}>
                    <input
                      type="checkbox"
                      checked={nearby}
                      onChange={(event) =>
                        event.target.checked && !position
                          ? locate(true)
                          : setNearby(event.target.checked)
                      }
                    />{' '}
                    Ordenar por distancia
                  </label>
                  {nearby && (
                    <label>
                      Radio máximo (km)
                      <input
                        type="number"
                        value={radius}
                        min="0"
                        onChange={(event) => setRadius(event.target.value)}
                      />
                    </label>
                  )}
                </details>
                <ul className={styles.items}>
                  {loading && <li>Cargando…</li>}
                  {!loading && !shown.length && <li>No hay elementos con estos filtros.</li>}
                  {shown.map((place) => (
                    <li key={place.id}>
                      <button
                        aria-current={selected?.id === place.id}
                        onClick={() => choose(place)}
                      >
                        <strong>
                          {place.details?.favorite ? '★ ' : ''}
                          {place.name}
                        </strong>
                        <small>
                          {place.category} ·{' '}
                          {place.geometry.type === 'point'
                            ? 'Punto'
                            : place.geometry.type === 'route'
                              ? 'Ruta manual'
                              : 'Recorrido'}
                          {position &&
                            nearby &&
                            ` · ${fmt(distance(position, geometryLines(place.geometry)[0]![0]!))}`}
                        </small>
                      </button>
                    </li>
                  ))}
                </ul>
                {next && (
                  <button
                    onClick={() =>
                      void mapApi<GeoPage>(
                        '/places?' + new URLSearchParams({ q, cursor: next, limit: '20' }),
                      ).then((page) => {
                        setPlaces((old) => [
                          ...new Map(
                            [...old, ...page.records].map((record) => [record.id, record]),
                          ).values(),
                        ]);
                        setNext(page.next);
                      }, fail)
                    }
                  >
                    Cargar más
                  </button>
                )}
              </>
            )}
            <details className={styles.filters}>
              <summary>
                <Route size={15} /> Registro GPS
              </summary>
              <p>Registro en primer plano. Mantén Mapas visible mientras grabas.</p>
              <p>
                {track.segments.reduce((count, segment) => count + segment.length, 0)} puntos
                registrados
              </p>
              <div className={styles.buttons}>
                {(track.state === 'idle' || track.state === 'paused') && (
                  <button onClick={track.start}>
                    {track.state === 'idle' ? 'Iniciar' : 'Reanudar'}
                  </button>
                )}
                {track.state === 'recording' && <button onClick={track.pause}>Pausar</button>}
                {track.state !== 'idle' && (
                  <button
                    onClick={() => {
                      const segments = track.finish();
                      if (!segments.length) {
                        setMessage({
                          text: 'Desplázate para registrar al menos dos puntos en un segmento.',
                          error: true,
                        });
                        return;
                      }
                      setDraft({ track: segments });
                      setPanel(true);
                      setMode('browse');
                    }}
                  >
                    {track.state === 'finished' ? 'Preparar guardado' : 'Finalizar'}
                  </button>
                )}
                {track.state === 'finished' && (
                  <button onClick={track.start}>Añadir segmento</button>
                )}
              </div>
            </details>
            <details className={styles.filters}>
              <summary>Importación y exportación</summary>
              <label className={styles.file}>
                Importar GPX o GeoJSON
                <input
                  type="file"
                  accept=".gpx,.geojson,.json"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void importFile(file);
                    event.target.value = '';
                  }}
                />
              </label>
              {pendingImport && (
                <div className={styles.buttons}>
                  <span>{pendingImport.places.length} elementos listos</span>
                  <button disabled={saving} onClick={() => void confirmImport()}>
                    Confirmar
                  </button>
                  <button onClick={() => setPendingImport(undefined)}>Cancelar</button>
                </div>
              )}
              <div className={styles.buttons}>
                <button disabled={!shown.length} onClick={() => exportFile('gpx', shown)}>
                  Exportar lista GPX
                </button>
                <button disabled={!shown.length} onClick={() => exportFile('geojson', shown)}>
                  Exportar lista GeoJSON
                </button>
              </div>
            </details>
          </aside>
        )}
        <span className={styles.coordinate}>
          {picked ? `${coordinate(picked)} · ${maidenhead(picked)}` : 'WGS 84'}
        </span>
        {!panel && (
          <button className={styles.openPanel} onClick={() => setPanel(true)}>
            <Plus size={16} /> Abrir herramientas
          </button>
        )}
      </div>
    </main>
  );
}
