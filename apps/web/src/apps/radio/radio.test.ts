import { describe, expect, it } from 'vitest';
import {
  defaultRadioPreferences,
  defaultRadioSpectrumSettings,
  type RadioRecord,
} from '@dkturbo/contracts/radio';
import { analogLink, crc8, demoSpectrum, digitalLink, fftDbfs } from './dsp';
import {
  exportAdif,
  exportGeoJson,
  importAdif,
  importGeoJson,
  maidenheadDistance,
} from './formats';

const settings = defaultRadioPreferences.laboratory;
const meta = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  createdAt: '2026-03-19T13:03:00Z',
  updatedAt: '2026-03-19T13:03:00Z',
  origin: { kind: 'manual', reference: 'Prueba' } as const,
};

describe('instrumentos Radio', () => {
  it('localiza un tono IQ, preserva su amplitud y desplaza DC al centro', () => {
    const size = 512;
    const real = Float64Array.from(
      { length: size },
      (_, i) => 0.5 * Math.cos((2 * Math.PI * 37 * i) / size),
    );
    const imag = Float64Array.from(
      { length: size },
      (_, i) => 0.5 * Math.sin((2 * Math.PI * 37 * i) / size),
    );
    const bins = fftDbfs(real, imag);
    expect(bins.indexOf(Math.max(...bins))).toBe(256 + 37);
    expect(bins[293]).toBeCloseTo(-6.02, 2);
    expect(fftDbfs(new Float64Array(size).fill(1))[256]).toBeCloseTo(0);
  });

  it('genera tramas reproducibles y aplica ganancia relativa', () => {
    const first = demoSpectrum(defaultRadioSpectrumSettings, 3);
    const same = demoSpectrum(defaultRadioSpectrumSettings, 3);
    expect(same).toEqual(first);
    expect(demoSpectrum(defaultRadioSpectrumSettings, 4)).not.toEqual(first);
    const gained = demoSpectrum({ ...defaultRadioSpectrumSettings, gainDb: 10 }, 3);
    expect(gained[256]! - first[256]!).toBeCloseTo(10, 4);
  });

  it.each(['ASK', 'FSK', 'BPSK', 'QPSK', '16-QAM', 'Chirp'] as const)(
    'recupera UTF-8 y verifica CRC en %s',
    (mode) => {
      const result = digitalLink({ ...settings, mode, message: 'RF ñ', snrDb: 40 });
      expect(result.message).toBe('RF ñ');
      expect(result.errors).toBe(0);
      expect(result.crcOk).toBe(true);
      expect(result.snr).toBeCloseTo(40, 0);
    },
  );

  it('detecta errores sobre un canal reproducible y usa el vector de comprobación CRC-8', () => {
    expect(crc8(new TextEncoder().encode('123456789'))).toBe(0xf4);
    const result = digitalLink({ ...settings, mode: '16-QAM', snrDb: -12 });
    expect(result.errors).toBeGreaterThan(0);
    expect(result.crcOk).toBe(false);
  });

  it.each(['AM', 'FM'] as const)('demodula el tono analógico en %s', (mode) => {
    const result = analogLink({ ...settings, mode, snrDb: 40 }, 96);
    expect(result.rmse).toBeLessThan(0.13);
  });
});

describe('intercambio de datos de Radio', () => {
  it('conserva MHz, UTC, campos opcionales y delimitadores dentro de los valores ADIF', () => {
    const qso: RadioRecord = {
      ...meta,
      kind: 'qso',
      name: 'Contacto',
      call: 'EA4TEST',
      contactedAt: meta.createdAt,
      mode: 'MFSK',
      submode: 'FT8',
      frequencyHz: 14074000,
      band: '20m',
      powerW: 3.5,
      notes: 'Texto con <EOR> interno',
      grid: 'IN80',
      ownGrid: 'IN81',
      antenna: 'Dipolo',
    };
    expect(importAdif(exportAdif([qso]))).toEqual([
      expect.objectContaining({
        kind: 'qso',
        call: qso.call,
        contactedAt: qso.contactedAt,
        frequencyHz: qso.frequencyHz,
        submode: qso.submode,
        notes: qso.notes,
        antenna: qso.antenna,
      }),
    ]);
    expect(maidenheadDistance('IN80', 'IN80')).toBe(0);
    expect(maidenheadDistance('IN80', 'IN81')).toBeCloseTo(111.195, 2);
    expect(() => importAdif('<CALL:30>A<EOR>')).toThrow();
  });

  it('preserva orden WGS 84, segmentos, elevación y marcas de tiempo al intercambiar GeoJSON', () => {
    const place: RadioRecord = {
      ...meta,
      kind: 'place',
      name: 'Recorrido',
      category: 'Campo',
      geometry: {
        type: 'track',
        segments: [
          [
            { lat: 40, lon: -3, elevationM: 600, time: meta.createdAt },
            { lat: 41, lon: -3.2 },
          ],
          [
            { lat: 42, lon: -3 },
            { lat: 42.1, lon: -3.1 },
          ],
        ],
      },
    };
    const exported = exportGeoJson([place]);
    expect(JSON.parse(exported).features[0].geometry.coordinates[0][0]).toEqual([-3, 40, 600]);
    expect(importGeoJson(exported)).toEqual([
      expect.objectContaining({ geometry: place.geometry }),
    ]);
    expect(() => importGeoJson('{"type":"Point","coordinates":[0,91]}')).toThrow();
  });
});
