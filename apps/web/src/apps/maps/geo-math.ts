import type { RadioCoordinate, RadioGeometry } from '@dkturbo/contracts/radio';

const rad = Math.PI / 180;
const radius = 6371008.8;
const delta = (a: number) => ((((a + 540) % 360) + 360) % 360) - 180;

export function distance(a: RadioCoordinate, b: RadioCoordinate) {
  const x =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((delta(b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * radius * Math.asin(Math.sqrt(Math.min(1, x)));
}

export function bearing(a: RadioCoordinate, b: RadioCoordinate) {
  const dl = delta(b.lon - a.lon) * rad;
  return (
    (Math.atan2(
      Math.sin(dl) * Math.cos(b.lat * rad),
      Math.cos(a.lat * rad) * Math.sin(b.lat * rad) -
        Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos(dl),
    ) /
      rad +
      360) %
    360
  );
}

export function area(points: RadioCoordinate[]) {
  return Math.abs(
    (points.reduce((sum, p, i) => {
      const n = points[(i + 1) % points.length]!;
      return sum + delta(n.lon - p.lon) * rad * (Math.sin(p.lat * rad) + Math.sin(n.lat * rad));
    }, 0) *
      radius ** 2) /
      2,
  );
}

export function geometryLines(shape: RadioGeometry) {
  return shape.type === 'point'
    ? [[shape.position]]
    : shape.type === 'route'
      ? [shape.points]
      : shape.segments;
}

export function routeStats(shape: RadioGeometry) {
  let total = 0,
    up = 0,
    down = 0,
    complete = true;
  const elevations: { metres: number; height: number }[][] = [];
  for (const line of geometryLines(shape)) {
    const segment: { metres: number; height: number }[] = [];
    for (const [i, p] of line.entries()) {
      const prior = line[i - 1];
      if (prior) {
        total += distance(prior, p);
        if (p.elevationM !== undefined && prior.elevationM !== undefined) {
          const change = p.elevationM - prior.elevationM;
          up += Math.max(0, change);
          down += Math.max(0, -change);
        }
      }
      if (p.elevationM !== undefined) segment.push({ metres: total, height: p.elevationM });
      else complete = false;
    }
    elevations.push(segment);
  }
  return { total, up, down, elevations: complete ? elevations : null };
}

export function maidenhead(point: RadioCoordinate) {
  const x = Math.min(359.999999, point.lon + 180);
  const y = Math.min(179.999999, point.lat + 90);
  return (
    String.fromCharCode(65 + Math.floor(x / 20), 65 + Math.floor(y / 10)) +
    Math.floor((x % 20) / 2) +
    Math.floor(y % 10) +
    String.fromCharCode(97 + Math.floor((x % 2) * 12), 97 + Math.floor((y % 1) * 24))
  );
}

export function gridBounds(grid: string) {
  if (!/^[A-R]{2}\d{2}[A-X]{2}$/i.test(grid)) return undefined;
  const [a, b, c, d, e, f] = grid.toUpperCase();
  const west = (a!.charCodeAt(0) - 65) * 20 - 180 + Number(c) * 2 + (e!.charCodeAt(0) - 65) / 12;
  const south = (b!.charCodeAt(0) - 65) * 10 - 90 + Number(d) + (f!.charCodeAt(0) - 65) / 24;
  return { west, south, east: west + 1 / 12, north: south + 1 / 24 };
}
