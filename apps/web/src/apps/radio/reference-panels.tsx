'use client';
import { useState } from 'react';
import Link from 'next/link';
import { MapPin, Star } from 'lucide-react';
import type {
  RadioReference,
  RadioReferenceFrequency,
  RadioRepeater,
} from '@dkturbo/contracts/radio';
import { distance, gridBounds } from '../maps/geo-math';
import { radioApi } from './api';
import { displayHz, Empty, Field, Notice, Section } from './ui';
import styles from './radio.module.css';

const classifications: Record<RadioReferenceFrequency['classification'], string> = {
  allocation: 'Atribución / rango publicado',
  'band-plan': 'Plan de bandas',
  calling: 'Llamada',
  data: 'Datos',
  downlink: 'Bajada',
  channel: 'Canal',
  convention: 'Uso habitual',
  protocol: 'Referencia de protocolo',
  personal: 'Configuración aportada',
};
const freqLink = (tab: string, hz: number) => `/radio?vista=${tab}&hz=${hz}`;

function Source({ data }: { data: RadioReferenceFrequency['source'] }) {
  return (
    <>
      {data.url ? (
        <a href={data.url} target="_blank" rel="noreferrer">
          {data.title}
        </a>
      ) : (
        data.title
      )}
      {data.url && ` · consulta ${data.consulted}`}
    </>
  );
}

export function ReferenceCatalog({
  data,
  change,
}: {
  data: RadioReference;
  change: (favorites: string[]) => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [only, setOnly] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const filtered = data.catalog.filter(
    (record) =>
      (!kind || record.classification === kind) &&
      (!only || data.settings.favorites.includes(record.id)) &&
      `${record.name} ${record.mode} ${record.scope} ${record.hz ?? ''} ${record.hz ? displayHz(record.hz) : ''}`
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  function toggle(id: string) {
    setBusy(true);
    setError('');
    const favorites = data.settings.favorites;
    void change(
      favorites.includes(id) ? favorites.filter((item) => item !== id) : [...favorites, id],
    )
      .catch((failure: Error) => setError(failure.message))
      .finally(() => setBusy(false));
  }
  return (
    <Section
      title="Catálogo documentado"
      actions={<span className={styles.badge}>{filtered.length} referencias</span>}
    >
      <div className={styles.tuning}>
        <Field label="Buscar frecuencia, banda o modo">
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
        </Field>
        <Field label="Tipo documental">
          <select value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="">Todos</option>
            {Object.entries(classifications).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={only}
            onChange={(event) => setOnly(event.target.checked)}
          />{' '}
          Favoritos
        </label>
      </div>
      {error && <Notice error>{error}</Notice>}
      {!filtered.length && <Empty>No hay referencias con estos filtros.</Empty>}
      <ul className={styles.recordList}>
        {filtered.map((record) => (
          <li className={styles.record} key={record.id}>
            <div className={styles.recordText}>
              <div className={styles.recordTitle}>
                <strong>{record.name}</strong>
                <span className={styles.badge}>{classifications[record.classification]}</span>
              </div>
              <p>
                {record.hz ? displayHz(record.hz) : record.range?.map(displayHz).join(' – ')} ·{' '}
                {record.mode} · {record.scope}
              </p>
              <details>
                <summary>Procedencia y condiciones</summary>
                <div>{record.conditions}</div>
                <div>
                  <Source data={record.source} />
                </div>
              </details>
            </div>
            <div className={styles.recordActions}>
              {record.hz && (
                <>
                  <Link className={styles.button} href={freqLink('espectro', record.hz)}>
                    Espectro
                  </Link>
                  <Link className={styles.button} href={freqLink('recepcion', record.hz)}>
                    Recepción
                  </Link>
                </>
              )}
              <button
                disabled={busy}
                aria-label={`Favorito: ${record.name}`}
                aria-pressed={data.settings.favorites.includes(record.id)}
                onClick={() => toggle(record.id)}
              >
                <Star
                  size={15}
                  fill={data.settings.favorites.includes(record.id) ? 'currentColor' : 'none'}
                />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function RadioMemories({
  data,
  owner,
  imported,
}: {
  data: RadioReference;
  owner: boolean;
  imported: (data: RadioReference) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [section, setSection] = useState('');
  const frequencies = new Map(data.catalog.map((item) => [item.id, item]));
  const [selectedBand, setSelectedBand] = useState(false);
  const bank = data.profile?.bank;
  return (
    <div className={styles.stack}>
      <Section title="Perfil de equipo y memorias">
        {error && <Notice error>{error}</Notice>}
        {!bank && <Empty>Esta cuenta no ha incorporado el banco de memorias del UV‑5R.</Empty>}
        {!bank && owner && (
          <div className={styles.actions}>
            <button
              className={styles.primary}
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setError('');
                void radioApi<RadioReference>('/reference/import-personal', 'POST')
                  .then(imported, (failure: Error) => setError(failure.message))
                  .finally(() => setBusy(false));
              }}
            >
              Incorporar perfil y memorias personales
            </button>
          </div>
        )}
        {bank && (
          <>
            <p className={styles.muted}>
              Baofeng UV‑5R · {data.profile?.callSign} · configuración aportada por el propietario ·
              sin conexión con el equipo.
            </p>
            <div className={styles.tuning}>
              <Field label="Bloque de memoria">
                <select value={section} onChange={(event) => setSection(event.target.value)}>
                  <option value="">Todos los bloques</option>
                  {bank.sections.map((entry) => (
                    <option key={entry.start} value={entry.start}>
                      {String(entry.start).padStart(3, '0')}–{String(entry.end).padStart(3, '0')} ·{' '}
                      {entry.name}
                    </option>
                  ))}
                </select>
              </Field>
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={selectedBand}
                  onChange={(event) => setSelectedBand(event.target.checked)}
                />{' '}
                Mostrar ranuras vacías
              </label>
            </div>
            {bank.sections
              .filter((entry) => !section || String(entry.start) === section)
              .map((entry) => {
                const rows = Array.from({ length: entry.end - entry.start + 1 }, (_, i) => ({
                  index: entry.start + i,
                  slot: bank.slots.find((slot) => slot.index === entry.start + i),
                })).filter((row) => row.slot || selectedBand);
                return (
                  <details
                    key={entry.start}
                    open={section !== '' || Boolean(rows.some((row) => row.slot))}
                  >
                    <summary>
                      {String(entry.start).padStart(3, '0')}–{String(entry.end).padStart(3, '0')} ·{' '}
                      {entry.name}
                    </summary>
                    {entry.offsetNote && (
                      <p className={styles.muted}>
                        {entry.offsetNote} Confirma cada repetidor por separado.
                      </p>
                    )}
                    {rows.length === 0 && <p className={styles.muted}>Sin memorias registradas.</p>}
                    <ul className={styles.recordList}>
                      {rows.map(({ index, slot }) => {
                        const record = slot ? frequencies.get(slot.frequencyId) : undefined;
                        return (
                          <li className={styles.record} key={index}>
                            <div className={styles.recordText}>
                              <strong>
                                {String(index).padStart(3, '0')} · {slot?.label ?? 'Vacío'}
                              </strong>
                              {record?.hz && (
                                <p>
                                  {displayHz(record.hz)}
                                  {slot?.receiveOnly && ' · Solo recepción'}
                                  {slot?.note && ` · ${slot.note}`}
                                </p>
                              )}
                            </div>
                            {record?.hz && (
                              <Link
                                className={styles.button}
                                href={freqLink('espectro', record.hz)}
                              >
                                Espectro
                              </Link>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </details>
                );
              })}
          </>
        )}
      </Section>
      {bank && (
        <Section title="Menú del UV‑5R · anotaciones">
          <dl className={styles.states}>
            {bank.menu.map(([index, name, value]) => (
              <div key={index}>
                <dt>
                  {index} · {name}
                </dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
    </div>
  );
}

function repeaterPoint(record: RadioRepeater) {
  if (record.position) return record.position;
  const box = record.grid && gridBounds(record.grid);
  return box ? { lat: (box.south + box.north) / 2, lon: (box.west + box.east) / 2 } : undefined;
}

export function RepeaterDirectory({
  data,
  change,
  hasMaps,
}: {
  data: RadioReference;
  change: (favorites: string[]) => Promise<void>;
  hasMaps: boolean;
}) {
  const [search, setSearch] = useState('');
  const [region, setRegion] = useState('');
  const [province, setProvince] = useState('');
  const [band, setBand] = useState('');
  const [mode, setMode] = useState('');
  const [status, setStatus] = useState('');
  const [favorites, setFavorites] = useState(false);
  const [position, setPosition] = useState<{ lat: number; lon: number }>();
  const [radius, setRadius] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const options = (values: string[]) =>
    [...new Set(values)].sort().map((item) => <option key={item}>{item}</option>);
  const result = data.repeaters
    .flatMap((item) => {
      if (
        (region && item.region !== region) ||
        (province && item.province !== province) ||
        (band && item.band !== band) ||
        (mode && (item.mode ?? 'Sin verificar') !== mode) ||
        (status && item.operational !== status) ||
        (favorites && !data.settings.favorites.includes(item.id))
      )
        return [];
      if (
        !`${item.call} ${item.name} ${item.municipality ?? ''} ${item.outputHz} ${displayHz(item.outputHz)} ${item.grid ?? ''}`
          .toLowerCase()
          .includes(search.toLowerCase().trim())
      )
        return [];
      const point = repeaterPoint(item);
      const km = position && point ? distance(position, point) / 1000 : undefined;
      return radius && position && (km === undefined || km > Number(radius)) ? [] : [{ item, km }];
    })
    .sort(
      (a, b) => (a.km ?? Infinity) - (b.km ?? Infinity) || a.item.call.localeCompare(b.item.call),
    );
  return (
    <Section
      title="Directorio de repetidores"
      actions={<span className={styles.badge}>{result.length} instalaciones</span>}
    >
      <div className={styles.tuning}>
        <Field label="Indicativo, municipio o frecuencia">
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
        </Field>
        <Field label="Comunidad">
          <select
            value={region}
            onChange={(event) => {
              setRegion(event.target.value);
              setProvince('');
            }}
          >
            <option value="">Todas</option>
            {options(data.repeaters.map((item) => item.region))}
          </select>
        </Field>
        <Field label="Provincia">
          <select value={province} onChange={(event) => setProvince(event.target.value)}>
            <option value="">Todas</option>
            {options(
              data.repeaters
                .filter((item) => !region || item.region === region)
                .map((item) => item.province),
            )}
          </select>
        </Field>
        <Field label="Banda">
          <select value={band} onChange={(event) => setBand(event.target.value)}>
            <option value="">Todas</option>
            <option>VHF</option>
            <option>UHF</option>
          </select>
        </Field>
        <Field label="Modo">
          <select value={mode} onChange={(event) => setMode(event.target.value)}>
            <option value="">Todos</option>
            {options(data.repeaters.map((item) => item.mode ?? 'Sin verificar'))}
          </select>
        </Field>
        <Field label="Estado">
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">Todos</option>
            <option value="unknown">Sin verificar</option>
            <option value="active">Activo documentado</option>
            <option value="inactive">Inactivo documentado</option>
          </select>
        </Field>
        {position && (
          <Field label="Radio desde mi posición (km)">
            <input
              type="number"
              value={radius}
              min={0}
              onChange={(event) => setRadius(event.target.value)}
            />
          </Field>
        )}
      </div>
      <div className={styles.actions}>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={favorites}
            onChange={(event) => setFavorites(event.target.checked)}
          />{' '}
          Favoritos
        </label>
        <button
          onClick={() => {
            if (!window.isSecureContext || !navigator.geolocation) {
              setFeedback('La ubicación requiere HTTPS o localhost.');
              return;
            }
            navigator.geolocation.getCurrentPosition(
              ({ coords }) => {
                setPosition({ lat: coords.latitude, lon: coords.longitude });
                setFeedback('');
              },
              (error) => setFeedback(error.message),
              { timeout: 10000 },
            );
          }}
        >
          <MapPin size={16} /> Ordenar por distancia
        </button>
      </div>
      {feedback && <Notice error>{feedback}</Notice>}
      {!result.length && <Empty>No hay instalaciones con esos criterios.</Empty>}
      <ul className={styles.recordList}>
        {result.map(({ item, km }) => (
          <li className={styles.record} key={item.id}>
            <div className={styles.recordText}>
              <div className={styles.recordTitle}>
                <strong>
                  {item.call} · {displayHz(item.outputHz)}
                </strong>
                <span className={styles.badge}>
                  {item.evidence === 'corroborated'
                    ? 'Ubicación contrastada documentalmente'
                    : 'Importado de configuración personal'}
                </span>
              </div>
              <p>
                {item.province} · {item.name} · {item.band}
                {item.grid && ` · cuadrícula ${item.grid}`}
                {km !== undefined && ` · ≈ ${km.toFixed(1)} km`}
              </p>
              <details>
                <summary>Verificación y procedencia</summary>
                <div>Estado operativo sin verificar.</div>
                {item.inputHz !== undefined && <div>Entrada · {displayHz(item.inputHz)}</div>}
                {item.offsetHz !== undefined && (
                  <div>Desplazamiento documentado · {displayHz(item.offsetHz)}</div>
                )}
                {item.mode && <div>Modo · {item.mode}</div>}
                {item.toneHz !== undefined && <div>CTCSS publicado · {item.toneHz} Hz</div>}
                {item.personalNote && <div>Anotación personal · {item.personalNote}</div>}
                {item.source && (
                  <div>
                    <Source data={item.source} />
                  </div>
                )}
              </details>
            </div>
            <div className={styles.recordActions}>
              {hasMaps && (item.grid || item.position) && (
                <Link className={styles.button} href={`/mapas?radio=${item.id}`}>
                  Ver en Mapas
                </Link>
              )}
              <button
                disabled={busy}
                aria-label={`Favorito: ${item.call}`}
                aria-pressed={data.settings.favorites.includes(item.id)}
                onClick={() => {
                  const list = data.settings.favorites;
                  setBusy(true);
                  void change(
                    list.includes(item.id)
                      ? list.filter((id) => id !== item.id)
                      : [...list, item.id],
                  )
                    .catch((error: Error) => setFeedback(error.message))
                    .finally(() => setBusy(false));
                }}
              >
                <Star
                  size={15}
                  fill={data.settings.favorites.includes(item.id) ? 'currentColor' : 'none'}
                />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function RadioGuide({
  data,
  save,
}: {
  data: RadioReference;
  save: (notes: string) => Promise<void>;
}) {
  const [notes, setNotes] = useState(data.settings.notes);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const abbreviations = {
    QSO: 'Contacto',
    CQ: 'Llamada general',
    QRZ: 'Quién me llama',
    QTH: 'Ubicación de estación',
    QSY: 'Cambiar de frecuencia',
    QSL: 'Confirmación',
    QRM: 'Interferencias',
    QRN: 'Ruido atmosférico',
    QRP: 'Baja potencia',
    '73': 'Saludos',
  };
  return (
    <div className={styles.stack}>
      <Section title="Guía de referencia">
        <dl className={styles.states}>
          {Object.entries(abbreviations).map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <p className={styles.muted}>
          Simplex usa una frecuencia común. En un repetidor, la salida es la frecuencia de escucha y
          la entrada pertenece al enlace ascendente. Offset es la diferencia entre ambas. CTCSS es
          un tono de acceso o de apertura de silenciamiento.
        </p>
        <p className={styles.muted}>
          RS informa legibilidad (1–5) y señal (1–9). RST añade tono (1–9) en telegrafía. Los modos
          de voz y datos requieren su configuración específica. Consulta las condiciones vigentes de
          identificación y operación portable o móvil en la reglamentación.
        </p>
        <div className={styles.actions}>
          <a
            href="https://www.boe.es/buscar/act.php?id=BOE-A-2013-7624"
            target="_blank"
            rel="noreferrer"
          >
            Reglamento de radioaficionados
          </a>
          <Link href="/radio?vista=catalogo">Bandas, llamadas y favoritos</Link>
          <Link href="/radio?vista=repetidores">Repetidores</Link>
          <Link href="/radio?vista=memorias">Mis equipos y memorias</Link>
        </div>
      </Section>
      <Section title="Mi referencia">
        <Field label="Notas privadas">
          <textarea
            rows={7}
            maxLength={8000}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </Field>
        <div className={styles.actions}>
          <button
            className={styles.primary}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void save(notes)
                .then(
                  () => setNotice({ text: 'Referencia guardada.' }),
                  (error: Error) => setNotice({ text: error.message, error: true }),
                )
                .finally(() => setBusy(false));
            }}
          >
            Guardar notas
          </button>
        </div>
        {notice && <Notice error={notice.error ?? false}>{notice.text}</Notice>}
      </Section>
    </div>
  );
}
