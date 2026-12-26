'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  Archive,
  AudioLines,
  BookOpen,
  Cable,
  FlaskConical,
  Gauge,
  Globe2,
  MapPinned,
  Radio as RadioIcon,
  Satellite,
  Signal,
  Plane,
  Network,
} from 'lucide-react';
import type {
  RadioOverview,
  RadioPage,

  RadioPreferences,
  RadioRecord,
  RadioReference,
} from '@dkturbo/contracts/radio';
import { radioApi } from './api';
import { Laboratory } from './laboratory';
import { RadioMap, type MapFeature } from '../maps/overview-map';
import { Records } from './records';
import { ReferenceCatalog, RepeaterDirectory, RadioGuide, RadioMemories } from './reference-panels';
import { Space } from './space';
import { Spectrum } from './spectrum';
import {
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

const tabs = [
  { id: 'operaciones', label: 'Operaciones', icon: Gauge },
  { id: 'espectro', label: 'Espectro', icon: Activity },
  { id: 'recepcion', label: 'Recepción', icon: AudioLines },
  { id: 'mapas', label: 'Mapas', icon: MapPinned },
  { id: 'radioaficion', label: 'Radioafición', icon: BookOpen },
  { id: 'laboratorio', label: 'Laboratorio', icon: FlaskConical },
  { id: 'archivo', label: 'Archivo', icon: Archive },
  { id: 'dispositivos', label: 'Dispositivos', icon: Cable },
  { id: 'integraciones', label: 'Integraciones', icon: Globe2 },
] as const;
const receptionTabs = {
  recepcion: 'Fuentes y grabaciones',
  catalogo: 'Catálogo',
  memorias: 'Memorias',
  repetidores: 'Repetidores',
} as const;
const amateurTabs = {
  radioaficion: 'QSO',
  estaciones: 'Contactos y estaciones',
  guia: 'Guía rápida',
} as const;
export type RadioTab =
  (typeof tabs)[number]['id'] | keyof typeof receptionTabs | keyof typeof amateurTabs | 'espacio';
const href = (tab: RadioTab) => (tab === 'operaciones' ? '/radio' : `/radio?vista=${tab}`);

function bytes(size: number) {
  if (size >= 1024 * 1024)
    return `${(size / (1024 * 1024)).toLocaleString('es-ES', { maximumFractionDigits: 2 })} MiB`;
  if (size >= 1024)
    return `${(size / 1024).toLocaleString('es-ES', { maximumFractionDigits: 1 })} KiB`;
  return `${size} B`;
}

function Operations({
  overview,
  loading,
}: {
  overview: RadioOverview | undefined;
  loading: boolean;
}) {
  const devices = overview?.devices ?? [];
  const operational = devices.filter((device) => device.state === 'operational').length;
  const connected = devices.filter(
    (device) => device.state === 'connected' || device.state === 'operational',
  ).length;
  const features: MapFeature[] = (overview?.positions ?? []).map((point) => ({
    ...point,
    geometry: { type: 'point', position: point.position },
    observation: Boolean(point.date),
  }));
  const [picked, setPicked] = useState<RadioCoordinateSelection>();
  return (
    <div className={styles.stack}>
      <Section
        title="Estado operativo"
        actions={
          <span className={styles.badge} data-tone={operational ? 'live' : 'warm'}>
            <Signal size={14} />{' '}
            {loading
              ? 'Consultando estado'
              : !overview
                ? 'Estado no disponible'
                : operational
                  ? 'Recepción disponible'
                  : 'Sin receptores operativos'}
          </span>
        }
      >
        <div className={styles.metrics}>
          <div>
            <span>Inventario</span>
            <strong>{overview?.counts.device ?? '—'}</strong>
          </div>
          <div>
            <span>Conectados / operativos</span>
            <strong>{overview ? `${connected} / ${operational}` : '—'}</strong>
          </div>
          <div>
            <span>Sesiones de recepción</span>
            <strong>{overview?.services.sessions ?? '—'}</strong>
          </div>
          <div>
            <span>Observaciones / QSO</span>
            <strong>
              {overview ? `${overview.counts.observation} / ${overview.counts.qso}` : '—'}
            </strong>
          </div>
        </div>
        <dl className={styles.states}>
          <div>
            <dt>Archivo y ajustes</dt>
            <dd>{overview ? 'PostgreSQL disponible' : 'Pendiente de consulta'}</dd>
          </div>
          <div>
            <dt>Adaptadores activos</dt>
            <dd>{overview ? overview.services.adapters.join(', ') || 'Ninguno' : '—'}</dd>
          </div>
          <div>
            <dt>Transmisión</dt>
            <dd>Deshabilitada</dd>
          </div>
          <div>
            <dt>Sincronización</dt>
            <dd>{overview ? 'Almacenamiento central disponible' : 'Estado sin verificar'}</dd>
          </div>
          <div>
            <dt>Uso de la cuenta</dt>
            <dd>
              {overview
                ? `${bytes(overview.storage.bytes)} / ${bytes(overview.storage.limitBytes)}`
                : '—'}
            </dd>
          </div>
          <div>
            <dt>Retención FFT</dt>
            <dd>{overview ? `${overview.storage.captureDays} días` : '—'}</dd>
          </div>
        </dl>
        {overview && (
          <meter
            className={styles.meter}
            min={0}
            max={overview.storage.limitBytes}
            value={overview.storage.bytes}
            aria-label="Almacenamiento usado"
          />
        )}
        <div className={styles.actions}>
          <Link className={styles.primary} href={href('espectro')}>
            <Activity size={17} /> Abrir espectro
          </Link>
          <Link className={styles.button} href={href('laboratorio')}>
            <FlaskConical size={17} /> Abrir laboratorio
          </Link>
          <Link className={styles.button} href={href('dispositivos')}>
            <Cable size={17} /> Gestionar dispositivos
          </Link>
        </div>
      </Section>
      <div className={styles.overviewGrid}>
        <Section
          title="Actividad georreferenciada"
          actions={<Link href={href('mapas')}>Abrir mapa</Link>}
        >
          <RadioMap features={features} selected={picked} onSelect={setPicked} compact />
          {overview && !features.length && (
            <p className={styles.muted}>No hay puntos ni observaciones con coordenadas.</p>
          )}
        </Section>
        <Section
          title="Últimas observaciones"
          actions={<Link href={href('archivo')}>Abrir archivo</Link>}
        >
          {overview && !overview.recent.length && (
            <Empty>Aún no hay observaciones guardadas.</Empty>
          )}
          {overview && (
            <ul className={styles.recordList}>
              {overview.recent.map(
                (record: RadioRecord) =>
                  record.kind === 'observation' && (
                    <li key={record.id} className={styles.summaryRow}>
                      <strong>{record.name}</strong>
                      <span className={styles.badge}>{originNames[record.origin.kind]}</span>
                      <span>
                        {displayTime(record.observedAt)}
                        {record.frequencyHz ? ` · ${displayHz(record.frequencyHz)}` : ''}
                      </span>
                    </li>
                  ),
              )}
            </ul>
          )}
        </Section>
      </div>
    </div>
  );
}

type RadioCoordinateSelection = NonNullable<RadioOverview['positions'][number]['position']>;

const technologies = [
  ['Modulación y telegrafía', 'AM, FM, NFM, SSB (USB/LSB), CW'],
  ['Voz digital', 'DMR, D-STAR, C4FM'],
  ['Protocolos y modos de datos', 'RTTY, PSK31, FT8, JS8Call, APRS, SSTV'],
  ['Radiodifusión digital', 'DAB+'],
];

function Reception({ hz }: { hz?: number | undefined }) {
  const url = useRef('');
  const [source, setSource] = useState<{ url: string; name: string }>();
  const [playbackError, setPlaybackError] = useState(false);
  useEffect(
    () => () => {
      if (url.current) URL.revokeObjectURL(url.current);
    },
    [],
  );
  return (
    <div className={styles.stack}>
      <Section
        title="Fuentes de recepción"
        actions={<span className={styles.badge}>Sin fuente en directo</span>}
      >
        <p className={styles.muted}>
          Conecta un adaptador de recepción en el servidor para habilitar fuentes de radio. Puedes
          reproducir grabaciones propias o autorizadas desde este equipo.
        </p>
        {hz !== undefined && (
          <Notice>
            Frecuencia seleccionada · {displayHz(hz)}. La sintonía física requiere un receptor
            compatible.
          </Notice>
        )}
        <Field label="Grabación local">
          <input
            type="file"
            accept="audio/*"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              setPlaybackError(false);
              if (url.current) URL.revokeObjectURL(url.current);
              url.current = URL.createObjectURL(file);
              setSource({ url: url.current, name: file.name });
            }}
          />
        </Field>
        {source && (
          <div className={styles.stackSmall}>
            <div className={styles.plotLabel}>
              {source.name} <span>Archivo local importado</span>
            </div>
            <audio
              key={source.url}
              controls
              preload="metadata"
              src={source.url}
              onError={() => setPlaybackError(true)}
            />
          </div>
        )}
        {playbackError && (
          <Notice error>El navegador no pudo reproducir este archivo de audio.</Notice>
        )}
        <div className={styles.actions}>
          <Link className={styles.button} href={href('laboratorio')}>
            Analizar muestras CSV
          </Link>
          <Link className={styles.button} href={href('dispositivos')}>
            Ver dispositivos
          </Link>
        </div>
      </Section>
      <Section title="Modos y tecnologías">
        <dl className={styles.states}>
          {technologies.map(([name, modes]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{modes}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </div>
  );
}

function Integrations({ version }: { version: number }) {
  const inventory = useRadioResource<RadioPage>('/records?kind=device&limit=100', version);
  const nodes =
    inventory.data?.records.filter(
      (item) =>
        item.kind === 'device' &&
        (item.deviceType === 'microcontroller' ||
          item.adapter === 'meshtastic' ||
          item.adapter === 'dire-wolf' ||
          item.adapter === 'esp32'),
    ) ?? [];
  const integrations = [
    {
      name: 'AIR · Aviación',
      icon: Plane,
      data: 'Recepción ADS‑B propia',
      detail:
        'Vista reservada para posiciones, altura y trayectorias entregadas por un receptor local compatible con dump1090.',
    },
    {
      name: 'SPACE · Espacio',
      icon: Satellite,
      data: 'Elementos orbitales y pases',
      detail: 'Importación de TLE documentados y cálculo SGP4 de pases, azimut y elevación.',
    },
    {
      name: 'Comunicaciones',
      icon: Network,
      data: 'Nodos y mensajería',
      detail:
        'Inventario manual para APRS, LoRa y Meshtastic. Los enlaces y la mensajería requieren adaptadores.',
    },
  ];
  return (
    <Section title="Integraciones de Radio">
      <ul className={styles.integrationList}>
        {integrations.map(({ name, icon: Icon, data, detail }) => (
          <li key={name}>
            <Icon aria-hidden size={22} />
            <div>
              <h3>{name}</h3>
              <span>{data}</span>
              <p>{detail}</p>
            </div>
            {name.startsWith('SPACE') ? (
              <Link className={styles.button} href={href('espacio')}>
                Predicción orbital
              </Link>
            ) : (
              <span className={styles.badge}>Pendiente de integración</span>
            )}
          </li>
        ))}
      </ul>
      <h3>Nodos registrados manualmente</h3>
      {inventory.error && <Notice error>{inventory.error}</Notice>}
      {inventory.data && !nodes.length && (
        <Empty>No hay nodos configurados en el inventario.</Empty>
      )}
      <ul className={styles.recordList}>
        {nodes.map((node) => (
          <li key={node.id} className={styles.summaryRow}>
            <strong>{node.name}</strong>
            <span>Inventario · sin sesión de comunicaciones</span>
          </li>
        ))}
      </ul>
      <div className={styles.actions}>
        <Link className={styles.button} href={href('dispositivos')}>
          Gestionar dispositivos
        </Link>
        <Link className={styles.button} href={href('mapas')}>
          Abrir mapa
        </Link>
      </div>
    </Section>
  );
}

export function RadioWorkspace({
  tab,
  hz,
  owner,
  hasMaps,
  station,
}: {
  tab: RadioTab;
  hz?: number | undefined;
  owner: boolean;
  hasMaps: boolean;
  station?: string | undefined;
}) {
  const [version, setVersion] = useState(0);
  const [settingsVersion, setSettingsVersion] = useState(0);
  const navigation = useRef<HTMLElement>(null);
  const [savedPreferences, setSavedPreferences] = useState<RadioPreferences>();
  const preferences = useRadioResource<RadioPreferences>('/settings', settingsVersion);
  const overview = useRadioResource<RadioOverview>('/overview', version);
  const receptionActive = tab in receptionTabs;
  const amateurActive = tab in amateurTabs;
  const referenceNeeded =
    tab === 'catalogo' ||
    tab === 'memorias' ||
    tab === 'repetidores' ||
    tab === 'guia' ||
    tab === 'espectro';
  const baseReference = useRadioResource<RadioReference>(referenceNeeded ? '/reference' : null, 0);
  const [updatedReference, setUpdatedReference] = useState<RadioReference>();
  const reference = updatedReference ?? baseReference.data;
  async function saveReference(patch: { favorites?: string[]; notes?: string }) {
    setUpdatedReference(await radioApi<RadioReference>('/reference', 'PATCH', patch));
  }
  const currentPrefs = savedPreferences ?? preferences.data;
  useEffect(() => {
    const nav = navigation.current;
    const active = nav?.querySelector<HTMLElement>('[aria-current]');
    if (!nav || !active) return;
    const outer = nav.getBoundingClientRect();
    const inner = active.getBoundingClientRect();
    if (inner.right > outer.right) nav.scrollLeft += inner.right - outer.right + 8;
    if (inner.left < outer.left) nav.scrollLeft -= outer.left - inner.left + 8;
  }, [tab]);
  const changed = () => setVersion((current) => current + 1);
  async function save(patch: Partial<RadioPreferences>) {
    if (!currentPrefs) throw new Error('Los ajustes todavía no están disponibles.');
    const updated = await radioApi<RadioPreferences>('/settings', 'PATCH', patch);
    setSavedPreferences(updated);
  }
  return (
    <>
      <nav ref={navigation} className={styles.nav} aria-label="Módulo Radio">
        {tabs.map(({ id, label, icon: Icon }) => (
          <Link
            key={id}
            href={href(id)}
            scroll={false}
            aria-current={
              id === tab ||
              (id === 'recepcion' && receptionActive) ||
              (id === 'radioaficion' && amateurActive) ||
              (id === 'integraciones' && tab === 'espacio')
                ? 'page'
                : undefined
            }
          >
            <Icon size={16} aria-hidden />
            {label}
          </Link>
        ))}
      </nav>
      {(receptionActive || amateurActive) && (
        <nav className={styles.nav} aria-label={receptionActive ? 'Recepción' : 'Radioafición'}>
          {Object.entries(receptionActive ? receptionTabs : amateurTabs).map(([id, label]) => (
            <Link
              href={href(id as RadioTab)}
              key={id}
              aria-current={id === tab ? 'page' : undefined}
              scroll={false}
            >
              {label}
            </Link>
          ))}
        </nav>
      )}
      {referenceNeeded &&
        !reference &&
        (baseReference.error ? (
          <Notice error>{baseReference.error}</Notice>
        ) : (
          <Empty>Cargando referencias…</Empty>
        ))}
      {overview.error && (
        <Notice error>
          {overview.error} <button onClick={changed}>Volver a consultar</button>
        </Notice>
      )}
      {tab === 'operaciones' && <Operations overview={overview.data} loading={overview.loading} />}
      {tab === 'recepcion' && <Reception hz={hz} />}
      {tab === 'catalogo' && (
        <>
          {reference && (
            <ReferenceCatalog
              data={reference}
              change={(favorites) => saveReference({ favorites })}
            />
          )}
          <Records
            key="catalog"
            kind="catalog"
            version={version}
            overview={overview.data}
            changed={changed}
          />
        </>
      )}
      {tab === 'memorias' && reference && (
        <RadioMemories
          data={reference}
          owner={owner}
          imported={(data) => {
            setUpdatedReference(data);
            changed();
          }}
        />
      )}
      {tab === 'repetidores' && reference && (
        <RepeaterDirectory
          data={reference}
          hasMaps={hasMaps}
          change={(favorites) => saveReference({ favorites })}
        />
      )}
      {tab === 'estaciones' && (
        <Records
          key="station"
          kind="station"
          linkedStation={station}
          version={version}
          overview={overview.data}
          changed={changed}
        />
      )}
      {tab === 'guia' && reference && (
        <RadioGuide data={reference} save={(notes) => saveReference({ notes })} />
      )}
      {tab === 'espacio' && <Space />}
      {tab === 'espectro' && currentPrefs && (
        <Spectrum
          key={hz ?? 'default-spectrum'}
          initial={
            hz === undefined ? currentPrefs.spectrum : { ...currentPrefs.spectrum, centerHz: hz }
          }
          reference={reference}
          save={(spectrum) => save({ spectrum })}
          overview={overview.data}
          changed={changed}
        />
      )}
      {tab === 'laboratorio' && currentPrefs && (
        <Laboratory initial={currentPrefs.laboratory} save={(laboratory) => save({ laboratory })} />
      )}
      {(tab === 'espectro' || tab === 'laboratorio') &&
        !currentPrefs &&
        (preferences.error ? (
          <Notice error>
            {preferences.error}{' '}
            <button onClick={() => setSettingsVersion((current) => current + 1)}>Reintentar</button>
          </Notice>
        ) : (
          <Empty>Cargando ajustes…</Empty>
        ))}
      {tab === 'mapas' && (
        <Records
          key="place"
          kind="place"
          hasMaps={hasMaps}
          overview={overview.data}
          version={version}
          changed={changed}
        />
      )}
      {tab === 'radioaficion' && (
        <Records
          key="qso"
          kind="qso"
          linkedStation={station}
          overview={overview.data}
          version={version}
          changed={changed}
        />
      )}
      {tab === 'archivo' && (
        <Records
          key="observation"
          kind="observation"
          hasMaps={hasMaps}
          overview={overview.data}
          version={version}
          changed={changed}
        />
      )}
      {tab === 'dispositivos' && (
        <Records
          key="device"
          kind="device"
          overview={overview.data}
          version={version}
          changed={changed}
        />
      )}
      {tab === 'integraciones' && <Integrations version={version} />}
      <footer className={styles.footer}>
        <RadioIcon size={15} aria-hidden /> DKTURBO OS Radio
      </footer>
    </>
  );
}
