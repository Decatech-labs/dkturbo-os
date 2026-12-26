import { z } from 'zod';

export const mapsPermission = 'app.maps.access';
export const radioPermission = 'app.radio.access';
export const radioJsonLimit = 1024 * 1024;
export const radioBatchLimit = 100;
export const radioRoutePointLimit = 5000;
export const radioFftSize = 512;

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\0]+$/u);
const time = z.iso.datetime();
const frequency = z.number().int().min(1).max(1e12);
const locator = z.string().regex(/^[A-R]{2}(?:\d{2}(?:[A-X]{2}(?:\d{2})?)?)?$/i);
const notes = text(2000).optional();
export const radioCoordinate = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  elevationM: z.number().min(-12000).max(100000).optional(),
  time: time.optional(),
  accuracyM: z.number().min(0).max(100000).optional(),
});

export const radioOrigins = [
  'manual',
  'imported',
  'external',
  'synthetic',
  'simulation',
  'hardware',
] as const;
const origin = z.object({
  kind: z.enum(radioOrigins),
  reference: text(250),
});

export const radioSpectrumSettings = z.object({
  centerHz: z.number().int().min(0).max(1e12),
  sampleRateHz: z.number().int().min(1000).max(2e6),
  gainDb: z.number().min(-20).max(30),
  zoom: z.number().int().min(1).max(8),
  seed: z.number().int().min(0).max(0xffffffff),
});
export const defaultRadioSpectrumSettings: RadioSpectrumSettings = {
  centerHz: 0,
  sampleRateHz: 48000,
  gainDb: 0,
  zoom: 1,
  seed: 23017,
};

const catalog = z.discriminatedUnion('category', [
  z.object({ category: z.literal('frequency'), hz: frequency, mode: text(45).optional() }),
  z
    .object({
      category: z.enum(['band', 'allocation', 'band-plan']),
      startHz: frequency,
      endHz: frequency,
    })
    .refine((value) => value.endHz >= value.startHz, {
      path: ['endHz'],
      message: 'El límite superior debe ser igual o mayor que el inferior.',
    }),
  z.object({
    category: z.literal('mode'),
    family: z.enum(['modulation', 'protocol', 'voice', 'data', 'broadcast']),
  }),
]);

const base = {
  name: text(100),
  origin,
  notes,
};

const device = z.object({
  kind: z.literal('device'),
  ...base,
  deviceType: z.enum([
    'receiver',
    'transceiver',
    'microcontroller',
    'sensor',
    'interface',
    'antenna',
  ]),
  adapter: z.enum([
    'manual',
    'rtl-sdr',
    'soapysdr',
    'gnuradio',
    'wsjt-x',
    'dire-wolf',
    'dump1090',
    'satdump',
    'rtl-433',
    'meshtastic',
    'esp32',
    'hamlib',
  ]),
  manufacturer: text(80).optional(),
  model: text(80).optional(),
  connectivity: text(100).optional(),
  firmware: text(100).optional(),
  configuration: text(1000).optional(),
  limitations: text(500).optional(),
  capabilities: text(250).optional(),
  rx: z.boolean(),
  tx: z.boolean(),
});

const line = z.array(radioCoordinate).min(2).max(radioRoutePointLimit);
export const radioGeometry = z.discriminatedUnion('type', [
  z.object({ type: z.literal('point'), position: radioCoordinate }),
  z.object({ type: z.literal('route'), points: line }),
  z
    .object({ type: z.literal('track'), segments: z.array(line).min(1).max(100) })
    .refine(
      (track) =>
        track.segments.reduce((count, segment) => count + segment.length, 0) <=
        radioRoutePointLimit,
      'El recorrido admite hasta 5000 puntos.',
    ),
]);

const observation = z.object({
  kind: z.literal('observation'),
  ...base,
  observedAt: time,
  placeId: z.uuid().optional(),
  frequencyHz: frequency.optional(),
  bandwidthHz: frequency.optional(),
  modulation: text(60).optional(),
  powerDb: z.number().min(-300).max(100).optional(),
  receiver: text(100).optional(),
  antenna: text(100).optional(),
  position: radioCoordinate.optional(),
  tags: z.array(text(30)).max(12),
  confidence: z.enum(['unknown', 'low', 'medium', 'high']),
  capture: z
    .object({
      algorithm: z.literal('demo-v1'),
      settings: radioSpectrumSettings,
      frame: z.number().int().min(0).max(0xffffffff),
      binsDbfs: z.array(z.number().min(-160).max(100)).length(radioFftSize),
    })
    .optional(),
});

export const geoPlaceInput = z.object({
  kind: z.literal('place'),
  ...base,
  category: text(60),
  geometry: radioGeometry,
  details: z
    .object({
      color: z.enum(['mint', 'amber', 'blue', 'rose']).optional(),
      icon: z.enum(['pin', 'flag', 'water', 'camp', 'mountain', 'parking']).optional(),
      status: z.enum(['saved', 'planned', 'visited']).optional(),
      favorite: z.boolean().optional(),
      tags: z.array(text(30)).max(12).optional(),
      observedAt: time.optional(),
      reference: text(250).optional(),
      activity: z.enum(['road-bike', 'mountain-bike', 'walk', 'hike', 'run', 'custom']).optional(),
      method: z.enum(['drawn', 'imported', 'gps']).optional(),
    })
    .optional(),
});

const stationCall = z
  .string()
  .trim()
  .regex(/^[A-Z0-9/]{1,24}$/i)
  .transform((value) => value.toUpperCase());
const radioStationInput = z.object({
  kind: z.literal('station'),
  ...base,
  call: stationCall,
  stationType: z.enum(['personal', 'known']),
  location: text(100).optional(),
  bands: text(120).optional(),
  modes: text(100).optional(),
  contact: text(120).optional(),
  favorite: z.boolean(),
});

export type GeoPlaceInput = z.infer<typeof geoPlaceInput>;
export type GeoPlace = GeoPlaceInput & { id: string; createdAt: string; updatedAt: string };
export type GeoFeature = {
  id: string;
  name: string;
  geometry: RadioGeometry;
  color?: 'mint' | 'amber' | 'blue' | 'rose';
  icon?: NonNullable<GeoPlaceInput['details']>['icon'];
  layer?: 'personal' | 'observations' | 'repeaters' | 'sport';
  approximate?: boolean;
  details?: string;
};
export const geoRevision = z.iso.datetime();
// Stable device-assigned IDs and expected revisions are preserved by a future uploader.
export const geoFieldEnvelope = z.object({
  id: z.uuid(),
  recordedAt: time,
  deviceRef: text(100),
  expectedRevision: geoRevision.optional(),
  resource: z.discriminatedUnion('type', [
    z.object({ type: z.literal('waypoint'), point: radioCoordinate }),
    z.object({ type: z.literal('track'), geometry: radioGeometry, activity: text(60).optional() }),
    z.object({
      type: z.enum(['rf', 'environment', 'lora', 'network', 'telemetry', 'attachment']),
      point: radioCoordinate.optional(),
      metric: text(60),
      value: z.number().optional(),
      unit: text(20).optional(),
      reference: text(250).optional(),
    }),
  ]),
});

export const radioRecordInput = z.discriminatedUnion('kind', [
  device,
  z.object({ kind: z.literal('catalog'), ...base, favorite: z.boolean(), entry: catalog }),
  observation,
  z.object({
    kind: z.literal('qso'),
    ...base,
    call: z
      .string()
      .trim()
      .regex(/^[A-Z0-9/]{1,24}$/i)
      .transform((value) => value.toUpperCase()),
    contactedAt: time,
    stationId: z.uuid().optional(),
    frequencyHz: frequency.optional(),
    band: text(30).optional(),
    mode: text(45),
    submode: text(45).optional(),
    powerW: z.number().min(0).max(1e6).optional(),
    grid: locator.optional(),
    ownGrid: locator.optional(),
    antenna: text(100).optional(),
    location: text(100).optional(),
  }),
  geoPlaceInput,
  radioStationInput,
]);

export const radioRecordKinds = [
  'device',
  'catalog',
  'observation',
  'qso',
  'place',
  'station',
] as const;
export type RadioRecordKind = (typeof radioRecordKinds)[number];
export type RadioRecordInput = z.infer<typeof radioRecordInput>;
export type RadioRecord = RadioRecordInput & {
  id: string;
  createdAt: string;
  updatedAt: string;
  captureExpiresAt?: string;
};
export type RadioCoordinate = z.infer<typeof radioCoordinate>;
export type RadioGeometry = z.infer<typeof radioGeometry>;
export type RadioSpectrumSettings = z.infer<typeof radioSpectrumSettings>;
export type RadioAdapterId = z.infer<typeof device>['adapter'];

export const radioModulations = [
  'AM',
  'FM',
  'ASK',
  'FSK',
  'BPSK',
  'QPSK',
  '16-QAM',
  'Chirp',
] as const;
export const radioPreferences = z.object({
  spectrum: radioSpectrumSettings,
  laboratory: z.object({
    mode: z.enum(radioModulations),
    message: z
      .string()
      .min(1)
      .max(12)
      .regex(/^[^\0]+$/u),
    snrDb: z.number().min(-12).max(40),
    toneHz: z.number().int().min(16).max(240).default(96),
    seed: z.number().int().min(0).max(0xffffffff),
    crc: z.boolean(),
  }),
});
export type RadioPreferences = z.infer<typeof radioPreferences>;
export type RadioModulation = (typeof radioModulations)[number];
export const defaultRadioPreferences: RadioPreferences = {
  spectrum: defaultRadioSpectrumSettings,
  laboratory: { mode: 'BPSK', message: 'RADIO', snrDb: 10, toneHz: 96, seed: 23017, crc: true },
};

export type RadioDeviceStatus = {
  deviceId: string;
  state: 'configured' | 'detected' | 'connected' | 'operational';
  lastSeenAt: string | null;
  services: string[];
};
export type RadioOverview = {
  counts: Record<RadioRecordKind, number>;
  recent: RadioRecord[];
  positions: { id: string; name: string; position: RadioCoordinate; date?: string }[];
  devices: RadioDeviceStatus[];
  storage: { bytes: number; limitBytes: number; recordLimit: number; captureDays: number };
  services: {
    storage: 'online';
    adapters: RadioAdapterId[];
    sessions: number;
    transmission: 'disabled';
  };
};
export type RadioPage = { records: RadioRecord[]; next: string | null };

export type RadioDocument = { title: string; url: string; consulted: string };
export type RadioReferenceFrequency = {
  id: string;
  name: string;
  scope: string;
  classification:
    | 'allocation'
    | 'band-plan'
    | 'calling'
    | 'data'
    | 'downlink'
    | 'channel'
    | 'convention'
    | 'protocol'
    | 'personal';
  source: RadioDocument;
  hz?: number;
  range?: [number, number];
  mode: string;
  conditions: string;
};
export type RadioRepeater = {
  id: string;
  call: string;
  name: string;
  region: string;
  province: string;
  municipality?: string;
  grid?: string;
  radius?: number;
  position?: RadioCoordinate;
  outputHz: number;
  inputHz?: number;
  offsetHz?: number;
  band: 'VHF' | 'UHF';
  mode?: string;
  toneHz?: number;
  digital?: string;
  operational: 'unknown' | 'active' | 'inactive';
  evidence: 'personal' | 'corroborated';
  source?: RadioDocument;
  personalNote: string;
};
export const radioReferenceSettings = z.object({
  favorites: z
    .array(z.string().regex(/^[a-z0-9-]{1,80}$/))
    .max(150)
    .default([]),
  notes: z.string().max(8000).default(''),
  bankVersion: z.literal(1).optional(),
});
export type RadioReferenceSettings = z.infer<typeof radioReferenceSettings>;
export type RadioBank = {
  sections: { start: number; end: number; name: string; offsetNote?: string }[];
  slots: { index: number; frequencyId: string; label: string; receiveOnly?: true; note?: string }[];
  menu: [string, string, string][];
};
export type RadioReference = {
  catalog: RadioReferenceFrequency[];
  repeaters: RadioRepeater[];
  settings: RadioReferenceSettings;
  profile: { callSign: string | null; deviceId: string | null; bank: RadioBank } | null;
};
