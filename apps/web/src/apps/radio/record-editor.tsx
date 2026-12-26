'use client';

import { useState, type FormEvent } from 'react';
import {
  radioRecordInput,
  radioOrigins,
  type RadioCoordinate,
  type RadioGeometry,
  type RadioRecord,
  type RadioRecordKind,
} from '@dkturbo/contracts/radio';
import { radioApi } from './api';
import type { GeoPage } from '../maps/map-api';
import { Field, Notice, originNames, useRadioResource } from './ui';
import styles from './radio.module.css';

export const catalogCategories = {
  frequency: 'Frecuencia',
  band: 'Banda personal',
  mode: 'Modo',
  allocation: 'Atribución normativa',
  'band-plan': 'Plan de bandas',
} as const;
export const modeFamilies = {
  modulation: 'Modulación',
  protocol: 'Protocolo',
  voice: 'Voz digital',
  data: 'Datos',
  broadcast: 'Radiodifusión digital',
} as const;
export const deviceTypes = {
  receiver: 'Receptor',
  transceiver: 'Transceptor',
  microcontroller: 'Microcontrolador',
  sensor: 'Sensor',
  interface: 'Interfaz',
  antenna: 'Antena',
} as const;
const adapters = {
  manual: 'Inventario manual',
  'rtl-sdr': 'RTL-SDR',
  soapysdr: 'SoapySDR',
  gnuradio: 'GNU Radio',
  'wsjt-x': 'WSJT-X',
  'dire-wolf': 'Dire Wolf',
  dump1090: 'dump1090',
  satdump: 'SatDump',
  'rtl-433': 'rtl_433',
  meshtastic: 'Meshtastic',
  esp32: 'ESP32',
  hamlib: 'CAT/Hamlib',
} as const;
const confidences = { unknown: 'Sin evaluar', low: 'Baja', medium: 'Media', high: 'Alta' } as const;
const geometries = { point: 'Punto', route: 'Ruta', track: 'Recorrido' } as const;

function options(values: Record<string, string>) {
  return Object.entries(values).map(([key, label]) => (
    <option value={key} key={key}>
      {label}
    </option>
  ));
}

function TextField({
  name,
  label,
  value,
  max = 100,
  required = false,
}: {
  name: string;
  label: string;
  value?: string | undefined;
  max?: number;
  required?: boolean;
}) {
  return (
    <Field label={label}>
      <input name={name} defaultValue={value} maxLength={max} required={required} />
    </Field>
  );
}

function NumberField({
  name,
  label,
  value,
  min = 1,
  max = 1e12,
  step = '1',
  required = false,
}: {
  name: string;
  label: string;
  value?: number | undefined;
  min?: number;
  max?: number;
  step?: string;
  required?: boolean;
}) {
  return (
    <Field label={label}>
      <input
        name={name}
        type="number"
        defaultValue={value}
        min={min}
        max={max}
        step={step}
        required={required}
      />
    </Field>
  );
}

function PositionFields({
  position,
  required,
}: {
  position?: RadioCoordinate | undefined;
  required?: boolean;
}) {
  return (
    <>
      <NumberField
        name="lat"
        label="Latitud (°)"
        value={position?.lat}
        min={-90}
        max={90}
        step="any"
        required={required ?? false}
      />
      <NumberField
        name="lon"
        label="Longitud (°)"
        value={position?.lon}
        min={-180}
        max={180}
        step="any"
        required={required ?? false}
      />
      <NumberField
        name="elevationM"
        label="Elevación (m)"
        value={position?.elevationM}
        min={-12000}
        max={100000}
        step="any"
      />
    </>
  );
}

function geometryText(geometry: RadioGeometry | undefined) {
  const format = (p: RadioCoordinate) =>
    [p.lat, p.lon, p.elevationM ?? '', p.time ?? ''].join(',').replace(/,+$/, '');
  if (geometry?.type === 'route') return geometry.points.map(format).join('\n');
  if (geometry?.type === 'track')
    return geometry.segments.map((line) => line.map(format).join('\n')).join('\n\n');
  return '';
}

function parseRoute(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [lat, lon, elevation, time, extra] = line.split(',').map((part) => part.trim());
      if (!lat || !lon || extra !== undefined)
        throw new Error('Cada punto requiere latitud y longitud separadas por coma.');
      return {
        lat: Number(lat),
        lon: Number(lon),
        ...(elevation ? { elevationM: Number(elevation) } : {}),
        ...(time ? { time } : {}),
      };
    });
}

export function RecordEditor({
  kind,
  record,
  point,
  cancel,
  saved,
  hasMaps = false,
}: {
  kind: RadioRecordKind;
  record?: RadioRecord | undefined;
  point?: RadioCoordinate | undefined;
  cancel: () => void;
  saved: (record: RadioRecord) => void;
  hasMaps?: boolean;
}) {
  const catalog = record?.kind === 'catalog' ? record : undefined;
  const device = record?.kind === 'device' ? record : undefined;
  const observation = record?.kind === 'observation' ? record : undefined;
  const qso = record?.kind === 'qso' ? record : undefined;
  const station = record?.kind === 'station' ? record : undefined;
  const place = record?.kind === 'place' ? record : undefined;
  const [category, setCategory] = useState(catalog?.entry.category ?? 'frequency');
  const [shape, setShape] = useState(place?.geometry.type ?? 'point');
  const [origin, setOrigin] = useState(record?.origin.kind ?? 'manual');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const oldPosition =
    place?.geometry.type === 'point' ? place.geometry.position : observation?.position;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const get = (key: string) => String(data.get(key) ?? '').trim();
    const optional = (key: string) => get(key) || undefined;
    const number = (key: string) => (get(key) === '' ? undefined : Number(get(key)));
    const time = (key: string) => {
      const value = get(key);
      return value ? `${value}${value.length === 16 ? ':00' : ''}Z` : undefined;
    };
    setPending(true);
    setError('');
    try {
      const base = {
        kind,
        name: get('name'),
        notes: optional('notes'),
        origin: { kind: origin, reference: get('reference') || originNames.manual },
      };
      const position = () => {
        if (
          number('lat') === undefined &&
          number('lon') === undefined &&
          number('elevationM') === undefined
        )
          return undefined;
        return {
          lat: number('lat'),
          lon: number('lon'),
          elevationM: number('elevationM'),
          time: oldPosition?.time,
          accuracyM: oldPosition?.accuracyM,
        };
      };
      let input;
      switch (kind) {
        case 'catalog': {
          const entry =
            category === 'frequency'
              ? { category, hz: number('hz'), mode: optional('mode') }
              : category === 'mode'
                ? { category, family: get('family') }
                : { category, startHz: number('startHz'), endHz: number('endHz') };
          input = { ...base, entry, favorite: data.has('favorite') };
          break;
        }
        case 'device':
          input = {
            ...base,
            deviceType: get('deviceType'),
            adapter: get('adapter'),
            manufacturer: optional('manufacturer'),
            model: optional('model'),
            connectivity: optional('connectivity'),
            firmware: optional('firmware'),
            configuration: optional('configuration'),
            limitations: optional('limitations'),
            capabilities: optional('capabilities'),
            rx: data.has('rx'),
            tx: data.has('tx'),
          };
          break;
        case 'observation':
          input = {
            ...base,
            observedAt: time('observedAt'),
            placeId: hasMaps ? optional('placeId') : observation?.placeId,
            frequencyHz: number('frequencyHz'),
            bandwidthHz: number('bandwidthHz'),
            modulation: optional('modulation'),
            powerDb: number('powerDb'),
            receiver: optional('receiver'),
            antenna: optional('antenna'),
            position: position(),
            confidence: get('confidence'),
            tags: get('tags')
              .split(',')
              .map((tag) => tag.trim())
              .filter(Boolean),
          };
          break;
        case 'qso':
          input = {
            ...base,
            call: get('call'),
            contactedAt: time('contactedAt'),
            stationId: optional('stationId'),
            mode: get('mode'),
            submode: optional('submode'),
            frequencyHz: number('frequencyHz'),
            band: optional('band'),
            powerW: number('powerW'),
            grid: optional('grid'),
            ownGrid: optional('ownGrid'),
            antenna: optional('antenna'),
            location: optional('location'),
          };
          break;
        case 'station':
          input = {
            ...base,
            call: get('call'),
            stationType: get('stationType'),
            location: optional('location'),
            bands: optional('bands'),
            modes: optional('modes'),
            contact: optional('contact'),
            favorite: data.has('favorite'),
          };
          break;
        case 'place': {
          const geometry =
            shape === 'point'
              ? { type: shape, position: position() }
              : shape === 'route'
                ? { type: shape, points: parseRoute(get('line')) }
                : {
                    type: shape,
                    segments: get('line')
                      .split(/\r?\n\s*\r?\n/)
                      .map(parseRoute),
                  };
          input = { ...base, category: get('category'), geometry, details: place?.details };
          break;
        }
      }
      const parsed = radioRecordInput.safeParse(input);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new Error(
          issue ? `${issue.path.join('.')} · ${issue.message}` : 'Revisa los valores del registro.',
        );
      }
      saved(
        await radioApi<RadioRecord>(
          record ? `/records/${record.id}` : '/records',
          record ? 'PUT' : 'POST',
          parsed.data,
          undefined,
          place?.updatedAt,
        ),
      );
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <form className={styles.editor} onSubmit={(event) => void submit(event)}>
      <h3>{record ? 'Editar registro' : kind === 'qso' ? 'Nuevo contacto' : 'Nuevo registro'}</h3>
      <div className={styles.tuning}>
        <TextField
          name="name"
          label={kind === 'qso' ? 'Nombre o indicativo' : 'Nombre'}
          value={record?.name}
          required
        />
        <Field label="Procedencia">
          <select
            value={origin}
            onChange={(event) => setOrigin(event.target.value as typeof origin)}
            disabled={Boolean(observation?.capture) || origin === 'hardware'}
          >
            {radioOrigins
              .filter((value) => value !== 'hardware' || origin === 'hardware')
              .map((value) => (
                <option value={value} key={value}>
                  {originNames[value]}
                </option>
              ))}
          </select>
        </Field>
        <TextField
          name="reference"
          label="Referencia de origen"
          value={record?.origin.reference}
          max={250}
          required={origin !== 'manual' || category === 'allocation' || category === 'band-plan'}
        />
        {kind === 'catalog' && (
          <>
            <Field label="Tipo de entrada">
              <select
                value={category}
                onChange={(event) => setCategory(event.target.value as typeof category)}
              >
                {options(catalogCategories)}
              </select>
            </Field>
            {category === 'frequency' && (
              <>
                <NumberField
                  name="hz"
                  label="Frecuencia (Hz)"
                  value={catalog?.entry.category === 'frequency' ? catalog.entry.hz : undefined}
                  required
                />
                <TextField
                  name="mode"
                  label="Modo"
                  value={catalog?.entry.category === 'frequency' ? catalog.entry.mode : undefined}
                  max={45}
                />
              </>
            )}
            {category === 'mode' && (
              <Field label="Familia">
                <select
                  name="family"
                  defaultValue={
                    catalog?.entry.category === 'mode' ? catalog.entry.family : undefined
                  }
                >
                  {options(modeFamilies)}
                </select>
              </Field>
            )}
            {category !== 'frequency' && category !== 'mode' && (
              <>
                <NumberField
                  name="startHz"
                  label="Inicio (Hz)"
                  value={
                    catalog?.entry.category === category && 'startHz' in catalog.entry
                      ? catalog.entry.startHz
                      : undefined
                  }
                  required
                />
                <NumberField
                  name="endHz"
                  label="Fin (Hz)"
                  value={
                    catalog?.entry.category === category && 'endHz' in catalog.entry
                      ? catalog.entry.endHz
                      : undefined
                  }
                  required
                />
              </>
            )}
            <label className={styles.check}>
              <input name="favorite" type="checkbox" defaultChecked={catalog?.favorite} /> Favorita
            </label>
          </>
        )}
        {kind === 'device' && (
          <>
            <Field label="Tipo de equipo">
              <select name="deviceType" defaultValue={device?.deviceType}>
                {options(deviceTypes)}
              </select>
            </Field>
            <Field label="Adaptador previsto">
              <select name="adapter" defaultValue={device?.adapter}>
                {options(adapters)}
              </select>
            </Field>
            <TextField
              name="manufacturer"
              label="Fabricante"
              value={device?.manufacturer}
              max={80}
            />
            <TextField name="model" label="Modelo" value={device?.model} max={80} />
            <TextField
              name="connectivity"
              label="Conectividad prevista"
              value={device?.connectivity}
            />
            <TextField name="firmware" label="Firmware" value={device?.firmware} />
            <TextField
              name="capabilities"
              label="Capacidades declaradas"
              value={device?.capabilities}
              max={250}
            />
            <TextField
              name="limitations"
              label="Limitaciones"
              value={device?.limitations}
              max={500}
            />
            <label className={styles.check}>
              <input name="rx" type="checkbox" defaultChecked={device?.rx} /> Recepción declarada
            </label>
            <label className={styles.check}>
              <input name="tx" type="checkbox" defaultChecked={device?.tx} /> Transmisión declarada
            </label>
          </>
        )}
        {(kind === 'qso' || kind === 'observation') && (
          <>
            <Field label="Fecha y hora (UTC)">
              <input
                type="datetime-local"
                step="1"
                name={kind === 'qso' ? 'contactedAt' : 'observedAt'}
                defaultValue={new Date(qso?.contactedAt ?? observation?.observedAt ?? Date.now())
                  .toISOString()
                  .slice(0, 19)}
                required
              />
            </Field>
            <NumberField
              name="frequencyHz"
              label="Frecuencia (Hz)"
              value={qso?.frequencyHz ?? observation?.frequencyHz}
            />
            <TextField name="antenna" label="Antena" value={qso?.antenna ?? observation?.antenna} />
          </>
        )}
        {kind === 'station' && (
          <div className={styles.tuning}>
            <TextField name="call" label="Indicativo" value={station?.call} max={24} required />
            <Field label="Tipo">
              <select name="stationType" defaultValue={station?.stationType ?? 'personal'}>
                <option value="personal">Contacto personal</option>
                <option value="known">Estación conocida</option>
              </select>
            </Field>
            <TextField name="location" label="Localización compartida" value={station?.location} />
            <TextField name="bands" label="Bandas habituales" value={station?.bands} max={120} />
            <TextField name="modes" label="Modos" value={station?.modes} />
            <TextField
              name="contact"
              label="Datos de contacto autorizados"
              value={station?.contact}
              max={120}
            />
            <label className={styles.check}>
              <input name="favorite" type="checkbox" defaultChecked={station?.favorite} /> Favorito
            </label>
          </div>
        )}
        {kind === 'observation' && hasMaps && <PlaceLink id={observation?.placeId} />}
        {kind === 'qso' && <StationLink id={qso?.stationId} />}
        {kind === 'observation' && (
          <>
            <NumberField
              name="bandwidthHz"
              label="Ancho de banda (Hz)"
              value={observation?.bandwidthHz}
            />
            <NumberField
              name="powerDb"
              label="Potencia relativa (dB)"
              value={observation?.powerDb}
              min={-300}
              max={100}
              step="any"
            />
            <TextField
              name="modulation"
              label="Modulación"
              value={observation?.modulation}
              max={60}
            />
            <TextField name="receiver" label="Receptor" value={observation?.receiver} />
            <TextField
              name="tags"
              label="Etiquetas separadas por coma"
              value={observation?.tags.join(', ')}
              max={380}
            />
            <Field label="Confianza">
              <select name="confidence" defaultValue={observation?.confidence}>
                {options(confidences)}
              </select>
            </Field>
            <PositionFields position={oldPosition} />
          </>
        )}
        {kind === 'qso' && (
          <>
            <TextField name="call" label="Indicativo" value={qso?.call} max={24} required />
            <TextField name="mode" label="Modo ADIF" value={qso?.mode} max={45} required />
            <TextField name="submode" label="Submodo ADIF" value={qso?.submode} max={45} />
            <TextField name="band" label="Banda" value={qso?.band} max={30} />
            <NumberField
              name="powerW"
              label="Potencia (W)"
              value={qso?.powerW}
              min={0}
              max={1e6}
              step="any"
            />
            <TextField name="ownGrid" label="Maidenhead propio" value={qso?.ownGrid} max={8} />
            <TextField name="grid" label="Maidenhead del contacto" value={qso?.grid} max={8} />
            <TextField name="location" label="Localización" value={qso?.location} />
          </>
        )}
        {kind === 'place' && (
          <>
            <TextField
              name="category"
              label="Categoría de mapa"
              value={place?.category ?? 'Personal'}
              max={60}
              required
            />
            <Field label="Geometría">
              <select
                value={shape}
                onChange={(event) => setShape(event.target.value as typeof shape)}
              >
                {options(geometries)}
              </select>
            </Field>
            {shape === 'point' && <PositionFields position={oldPosition ?? point} required />}
          </>
        )}
      </div>
      {kind === 'place' && shape !== 'point' && (
        <Field
          label={
            shape === 'route'
              ? 'Puntos · latitud,longitud,altura opcional,hora ISO opcional'
              : 'Puntos · latitud,longitud,altura opcional,hora ISO opcional · separa segmentos con una línea vacía'
          }
        >
          <textarea
            name="line"
            rows={5}
            defaultValue={geometryText(place?.geometry)}
            maxLength={450000}
            required
          />
        </Field>
      )}
      {kind === 'device' && (
        <Field label="Configuración de referencia">
          <textarea
            name="configuration"
            defaultValue={device?.configuration}
            maxLength={1000}
            rows={2}
          />
        </Field>
      )}
      <Field label="Notas">
        <textarea name="notes" defaultValue={record?.notes} maxLength={2000} rows={2} />
      </Field>
      {error && <Notice error>{error}</Notice>}
      <div className={styles.actions}>
        <button className={styles.primary} disabled={pending}>
          {pending ? 'Guardando…' : 'Guardar registro'}
        </button>
        <button type="button" disabled={pending} onClick={cancel}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

function PlaceLink({ id }: { id?: string | undefined }) {
  const [query, setQuery] = useState('');
  const [term, setTerm] = useState('');
  const list = useRadioResource<GeoPage>(
    '/places?' + new URLSearchParams({ limit: '40', q: query }),
    0,
    '/api/control-plane/maps',
  );
  const geographies = list.data?.records ?? [];
  return (
    <div className={styles.tuning}>
      <Field label="Buscar punto para vincular">
        <input
          type="search"
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          onBlur={() => setQuery(term.trim())}
        />
      </Field>
      <Field label="Vínculo con Mapas">
        <select name="placeId" defaultValue={id ?? ''}>
          <option value="">Sin vínculo</option>
          {id && !geographies.some((p) => p.id === id) && (
            <option value={id}>Vínculo existente</option>
          )}
          {geographies
            .filter((p) => p.geometry.type === 'point')
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
      </Field>
    </div>
  );
}

function StationLink({ id }: { id?: string | undefined }) {
  const list = useRadioResource<{ records: RadioRecord[] }>('/records?kind=station&limit=100', 0);
  const stations = (list.data?.records ?? []).filter((record) => record.kind === 'station');
  return (
    <Field label="Estación del directorio">
      <select name="stationId" defaultValue={id ?? ''}>
        <option value="">Sin vínculo</option>
        {id && !stations.some((s) => s.id === id) && <option value={id}>Vínculo existente</option>}
        {stations.map((station) => (
          <option key={station.id} value={station.id}>
            {station.call} · {station.name}
          </option>
        ))}
      </select>
    </Field>
  );
}
