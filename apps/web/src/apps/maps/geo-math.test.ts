import { describe, expect, it } from 'vitest';
import { area, bearing, distance, gridBounds, maidenhead, routeStats } from './geo-math';
import { exportGeoJson, importGeoJson } from '../radio/formats';
import type { GeoPlace } from '@dkturbo/contracts/radio';

describe('Mapas geometry', () => {
  it('measures shortest dateline distance and does not connect track segments', () => {
    const a = { lat: 0, lon: 179.9, elevationM: 200 };
    const b = { lat: 0, lon: -179.9, elevationM: 280 };
    expect(distance(a, b)).toBeCloseTo(22239, 0);
    expect(bearing(a, b)).toBeCloseTo(90, 4);
    const c = { lat: 44, lon: 12, elevationM: 400 };
    const stats = routeStats({
      type: 'track',
      segments: [
        [a, b],
        [c, { ...c, lon: 12.01, elevationM: 360 }],
      ],
    });
    expect(stats.total).toBeLessThan(24000);
    expect(stats.up).toBe(80);
    expect(stats.down).toBe(40);
    expect(stats.elevations).toHaveLength(2);
    expect(area([a, b, { lat: 0.1, lon: -179.9 }, { lat: 0.1, lon: 179.9 }])).toBeGreaterThan(
      240_000_000,
    );
  });
  it('preserves accuracy, labels and activity in a GeoJSON export', () => {
    const place: GeoPlace = {
      kind: 'place',
      id: '550e8400-e29b-41d4-a716-446655440000',
      name: 'Prueba',
      category: 'Geo',
      origin: { kind: 'manual', reference: 'Pruebas' },
      createdAt: '2026-12-26T00:00:00Z',
      updatedAt: '2026-12-26T00:00:00Z',
      details: { favorite: true, activity: 'hike', tags: ['control'] },
      geometry: {
        type: 'point',
        position: {
          lat: 40,
          lon: -1,
          elevationM: 500,
          accuracyM: 10,
          time: '2026-12-26T00:01:00Z',
        },
      },
    };
    expect(importGeoJson(exportGeoJson([place]))).toEqual([
      expect.objectContaining({ geometry: place.geometry, details: place.details }),
    ]);
  });
  it('keeps Maidenhead bounds approximate', () => {
    const box = gridBounds('IN90LC')!;
    expect(box.east - box.west).toBeCloseTo(1 / 12, 6);
    expect(maidenhead({ lat: (box.north + box.south) / 2, lon: (box.east + box.west) / 2 })).toBe(
      'IN90lc',
    );
  });
});
