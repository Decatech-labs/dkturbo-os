import {
  degreesToRadians,
  ecfToLookAngles,
  eciToEcf,
  gstime,
  propagate,
  radiansToDegrees,
  twoline2satrec,
} from 'satellite.js';

const checksum = (line: string) =>
  Array.from(line.slice(0, 68)).reduce(
    (sum, c) => sum + (c === '-' ? 1 : /\d/.test(c) ? Number(c) : 0),
    0,
  ) % 10;
export function parseTle(text: string) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim());
  const entries: { name: string; id: string; epoch: Date; line1: string; line2: string }[] = [];
  for (let i = 0; i < lines.length;) {
    const header = lines[i]!;
    const name = header.startsWith('1 ') ? undefined : lines[i++]?.replace(/^0 /, '').trim();
    const line1 = lines[i++] ?? '';
    const line2 = lines[i++] ?? '';
    if (
      line1.length !== 69 ||
      line2.length !== 69 ||
      !line1.startsWith('1 ') ||
      !line2.startsWith('2 ') ||
      line1.slice(2, 7) !== line2.slice(2, 7) ||
      !/\d/.test(line1[68]!) ||
      !/\d/.test(line2[68]!) ||
      checksum(line1) !== Number(line1[68]) ||
      checksum(line2) !== Number(line2[68])
    ) {
      throw new Error('TLE inválido: comprueba pares, número de catálogo y suma de control.');
    }
    const id = line1.slice(2, 7).trim();
    const epochField = line1.slice(18, 32);
    if (!/^\d{5}\.\d{8}$/.test(epochField)) throw new Error('Época TLE inválida.');
    const year = Number(epochField.slice(0, 2));
    const day = Number(epochField.slice(2));
    if (day < 1 || day >= 367) throw new Error('Época TLE inválida.');
    const epoch = new Date(
      Date.UTC(year < 57 ? 2000 + year : 1900 + year, 0, 1) + (day - 1) * 86400000,
    );
    entries.push({ name: name || `NORAD ${id}`, id, epoch, line1, line2 });
    if (entries.length > 100) throw new Error('Limita el archivo a 100 satélites de interés.');
  }
  if (!entries.length) throw new Error('Selecciona un archivo TLE con elementos orbitales.');
  return entries;
}

export function predictPasses(
  entry: ReturnType<typeof parseTle>[number],
  lat: number,
  lon: number,
  altitudeM: number,
  now: Date,
  hours: number,
) {
  const sat = twoline2satrec(entry.line1, entry.line2);
  const position = {
    latitude: degreesToRadians(lat),
    longitude: degreesToRadians(lon),
    height: altitudeM / 1000,
  };
  const get = (date: Date) => {
    const state = propagate(sat, date);
    if (!state || !state.position) throw new Error('SGP4 no pudo propagar este conjunto orbital.');
    const { azimuth, elevation, rangeSat } = ecfToLookAngles(
      position,
      eciToEcf(state.position, gstime(date)),
    );
    return {
      azimuth: (radiansToDegrees(azimuth) + 360) % 360,
      elevation: radiansToDegrees(elevation),
      range: rangeSat,
    };
  };
  const current = get(now);
  const passes: {
    start: Date;
    end: Date;
    maximum: number;
    azimuth: number;
    openAtStart: boolean;
    openAtEnd: boolean;
  }[] = [];
  let crossing: { start: Date; maximum: number; azimuth: number; openAtStart: boolean } | undefined;
  const last = now.getTime() + hours * 3600000;
  let previous = current;
  for (let t = now.getTime(); t <= last; t += 30000) {
    const date = new Date(t);
    const look = get(date);
    if (look.elevation >= 0) {
      if (!crossing) {
        const openAtStart = t === now.getTime();
        const rise = openAtStart
          ? t
          : t - 30000 * (look.elevation / (look.elevation - previous.elevation));
        crossing = {
          start: new Date(rise),
          maximum: look.elevation,
          azimuth: look.azimuth,
          openAtStart,
        };
      }
      if (look.elevation > crossing.maximum) {
        crossing.maximum = look.elevation;
        crossing.azimuth = look.azimuth;
      }
    } else if (crossing) {
      const end = t - 30000 * (-look.elevation / (previous.elevation - look.elevation));
      passes.push({ ...crossing, end: new Date(end), openAtEnd: false });
      crossing = undefined;
    }
    previous = look;
  }
  if (crossing) passes.push({ ...crossing, end: new Date(last), openAtEnd: true });
  return { current, passes };
}
