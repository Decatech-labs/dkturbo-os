import {
  radioRecordInput,
  radioBatchLimit,
  type RadioCoordinate,
  type RadioGeometry,
  type RadioRecord,
  type RadioRecordInput,
} from '@dkturbo/contracts/radio';

const imported = (reference: string) => ({ kind: 'imported', reference }) as const;

export function validateRadioImport(entries: unknown[], kind: RadioRecordInput['kind']) {
  if (!entries.length || entries.length > radioBatchLimit) {
    throw new Error(`Selecciona un archivo con entre 1 y ${radioBatchLimit} registros.`);
  }
  return entries.map((entry, index) => {
    const parsed = radioRecordInput.safeParse(entry);
    if (!parsed.success || parsed.data.kind !== kind) {
      const issue = parsed.success ? undefined : parsed.error.issues[0];
      throw new Error(
        `Registro ${index + 1} inválido${issue ? ` (${issue.path.join('.')} · ${issue.message})` : ''}.`,
      );
    }
    return parsed.data;
  });
}

export function importRadioJson(text: string, kind: RadioRecordInput['kind']) {
  const data = JSON.parse(text);
  if (!data || data.format !== 'dkturbo-radio-v1' || !Array.isArray(data.records)) {
    throw new Error('Selecciona un archivo JSON exportado por Radio.');
  }
  return validateRadioImport(data.records, kind);
}

export function exportRadioJson(records: RadioRecord[]) {
  return JSON.stringify({ format: 'dkturbo-radio-v1', records }, null, 2);
}

function coordinate(raw: unknown): RadioCoordinate {
  if (
    !Array.isArray(raw) ||
    raw.length < 2 ||
    raw.length > 3 ||
    raw.some((value) => typeof value !== 'number')
  ) {
    throw new Error('Se esperaba una posición GeoJSON [longitud, latitud, altitud opcional].');
  }
  return { lon: raw[0], lat: raw[1], ...(raw.length === 3 ? { elevationM: raw[2] } : {}) };
}

export function importGeoJson(text: string) {
  const data = JSON.parse(text);
  const features: unknown[] =
    data?.type === 'FeatureCollection' && Array.isArray(data.features)
      ? data.features
      : [data?.type === 'Feature' ? data : { geometry: data }];
  const entries = features.map((entry, index) => {
    const feature = entry as {
      geometry?: { type: string; coordinates: unknown };
      properties?: Record<string, unknown>;
    };
    const geometry = feature?.geometry;
    let shape: RadioGeometry;
    if (geometry?.type === 'Point') {
      shape = { type: 'point', position: coordinate(geometry.coordinates) };
    } else if (geometry?.type === 'LineString' && Array.isArray(geometry.coordinates)) {
      shape = { type: 'route', points: geometry.coordinates.map(coordinate) };
    } else if (geometry?.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) {
      shape = {
        type: 'track',
        segments: geometry.coordinates.map((segment) => {
          if (!Array.isArray(segment)) throw new Error('Segmento GeoJSON inválido.');
          return segment.map(coordinate);
        }),
      };
    } else {
      throw new Error(
        `Geometría ${index + 1} no compatible. Usa Point, LineString o MultiLineString.`,
      );
    }
    const props = feature.properties;
    if (shape.type === 'point') {
      if (typeof props?.time === 'string') shape.position.time = props.time;
      if (typeof props?.accuracyM === 'number') shape.position.accuracyM = props.accuracyM;
    }
    const restore = (points: RadioCoordinate[], times: unknown, accuracies: unknown) => {
      points.forEach((point, index) => {
        if (Array.isArray(times) && typeof times[index] === 'string') point.time = times[index];
        if (Array.isArray(accuracies) && typeof accuracies[index] === 'number')
          point.accuracyM = accuracies[index];
      });
    };
    if (shape.type === 'route') restore(shape.points, props?.times, props?.accuraciesM);
    if (shape.type === 'track') {
      const times = Array.isArray(props?.times) ? props.times : [];
      const accuracies = Array.isArray(props?.accuraciesM) ? props.accuraciesM : [];
      shape.segments.forEach((segment, index) => restore(segment, times[index], accuracies[index]));
    }
    return {
      kind: 'place',
      name: typeof props?.name === 'string' ? props.name : `Elemento ${index + 1}`,
      category: typeof props?.category === 'string' ? props.category : 'Importación',
      ...(typeof props?.description === 'string' ? { notes: props.description } : {}),
      ...(props?.dkturbo === undefined ? {} : { details: props.dkturbo }),
      origin: imported('GeoJSON'),
      geometry: shape,
    };
  });
  return validateRadioImport(entries, 'place');
}

export function exportGeoJson(records: RadioRecord[]) {
  const position = (point: RadioCoordinate) => [
    point.lon,
    point.lat,
    ...(point.elevationM === undefined ? [] : [point.elevationM]),
  ];
  return JSON.stringify({
    type: 'FeatureCollection',
    features: records.flatMap((record) => {
      if (record.kind !== 'place') return [];
      const shape = record.geometry;
      let geometry;
      let timestamps;
      if (shape.type === 'point') {
        geometry = { type: 'Point', coordinates: position(shape.position) };
        timestamps = { time: shape.position.time, accuracyM: shape.position.accuracyM };
      } else if (shape.type === 'route') {
        geometry = { type: 'LineString', coordinates: shape.points.map(position) };
        timestamps = {
          times: shape.points.map((point) => point.time ?? null),
          accuraciesM: shape.points.map((p) => p.accuracyM ?? null),
        };
      } else {
        geometry = {
          type: 'MultiLineString',
          coordinates: shape.segments.map((line) => line.map(position)),
        };
        timestamps = {
          times: shape.segments.map((line) => line.map((point) => point.time ?? null)),
          accuraciesM: shape.segments.map((line) => line.map((p) => p.accuracyM ?? null)),
        };
      }
      return [
        {
          type: 'Feature',
          id: record.id,
          properties: {
            name: record.name,
            category: record.category,
            description: record.notes,
            dkturbo: record.details,
            ...timestamps,
          },
          geometry,
        },
      ];
    }),
  });
}

const gpxNs = 'http://www.topografix.com/GPX/1/1';
const dkNs = 'https://dkturbo.local/ns/maps/1';
function gpxExtension(node: Element, field: string) {
  const block = Array.from(node.children).find(
    (child) => child.namespaceURI === gpxNs && child.localName === 'extensions',
  );
  return (
    block &&
    Array.from(block.children).find(
      (child) => child.namespaceURI === dkNs && child.localName === field,
    )?.textContent
  );
}

function xmlText(node: Element, field: string) {
  return (
    Array.from(node.children)
      .find((child) => child.namespaceURI === gpxNs && child.localName === field)
      ?.textContent?.trim() || undefined
  );
}

export function importGpx(text: string) {
  if (/<!DOCTYPE/i.test(text))
    throw new Error('El archivo GPX contiene una declaración no admitida.');
  const document = new DOMParser().parseFromString(text, 'application/xml');
  const root = document.documentElement;
  if (
    root.localName !== 'gpx' ||
    root.namespaceURI !== gpxNs ||
    root.getAttribute('version') !== '1.1'
  ) {
    throw new Error('Selecciona un GPX 1.1 válido.');
  }
  const children = (node: Element, tag: string) =>
    Array.from(node.children).filter(
      (child) => child.namespaceURI === gpxNs && child.localName === tag,
    );
  const point = (node: Element): RadioCoordinate => {
    const lat = node.getAttribute('lat');
    const lon = node.getAttribute('lon');
    if (!lat?.trim() || !lon?.trim()) throw new Error('Un punto GPX no tiene coordenadas válidas.');
    const elevation = xmlText(node, 'ele');
    const time = xmlText(node, 'time');
    const accuracy = gpxExtension(node, 'accuracyM');
    return {
      lat: Number(lat),
      lon: Number(lon),
      ...(elevation === undefined ? {} : { elevationM: Number(elevation) }),
      ...(time ? { time: new Date(time).toISOString() } : {}),
      ...(accuracy ? { accuracyM: Number(accuracy) } : {}),
    };
  };
  const entry = (node: Element, index: number, geometry: RadioGeometry) => ({
    kind: 'place',
    name: xmlText(node, 'name') ?? `Elemento ${index + 1}`,
    category: xmlText(node, 'type') ?? 'Importación',
    notes: xmlText(node, 'desc'),
    origin: imported('GPX 1.1'),
    details: JSON.parse(gpxExtension(node, 'details') ?? 'null') ?? undefined,
    geometry,
  });
  return validateRadioImport(
    [
      ...children(root, 'wpt').map((node, index) =>
        entry(node, index, { type: 'point', position: point(node) }),
      ),
      ...children(root, 'rte').map((node, index) =>
        entry(node, index, {
          type: 'route',
          points: children(node, 'rtept').map(point),
        }),
      ),
      ...children(root, 'trk').map((node, index) =>
        entry(node, index, {
          type: 'track',
          segments: children(node, 'trkseg').map((seg) => children(seg, 'trkpt').map(point)),
        }),
      ),
    ],
    'place',
  );
}

const escapeXml = (text: string) =>
  text.replace(
    /[<>&"']/g,
    (char) =>
      ({
        '<': '&lt;',
        '>': '&gt;',
        '&': '&amp;',
        '"': '&quot;',
        "'": '&apos;',
      })[char]!,
  );
const xmlField = (tag: string, value: string | undefined) =>
  value === undefined ? '' : `<${tag}>${escapeXml(value)}</${tag}>`;

export function exportGpx(records: RadioRecord[]) {
  const points: string[] = [];
  const routes: string[] = [];
  const tracks: string[] = [];
  const extension = (content: string) => (content ? `<extensions>${content}</extensions>` : '');
  function point(tag: string, position: RadioCoordinate, fields = '', meta = '') {
    return (
      `<${tag} lat="${position.lat}" lon="${position.lon === 180 ? -180 : position.lon}">` +
      xmlField('ele', position.elevationM?.toString()) +
      xmlField('time', position.time) +
      fields +
      extension(meta + xmlField('dk:accuracyM', position.accuracyM?.toString())) +
      `</${tag}>`
    );
  }
  for (const record of records) {
    if (record.kind !== 'place') continue;
    const fields =
      xmlField('name', record.name) +
      xmlField('desc', record.notes) +
      xmlField('type', record.category);
    const geometry = record.geometry;
    const meta = xmlField(
      'dk:details',
      record.details ? JSON.stringify(record.details) : undefined,
    );
    if (geometry.type === 'point') points.push(point('wpt', geometry.position, fields, meta));
    if (geometry.type === 'route')
      routes.push(
        `<rte>${fields}${extension(meta)}${geometry.points.map((pos) => point('rtept', pos)).join('')}</rte>`,
      );
    if (geometry.type === 'track')
      tracks.push(
        `<trk>${fields}${extension(meta)}${geometry.segments
          .map(
            (segment) => `<trkseg>${segment.map((pos) => point('trkpt', pos)).join('')}</trkseg>`,
          )
          .join('')}</trk>`,
      );
  }
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="DKTURBO OS" xmlns="${gpxNs}" xmlns:dk="${dkNs}">\n` +
    [...points, ...routes, ...tracks].join('\n') +
    '\n</gpx>'
  );
}

const adiFields = new Set([
  'CALL',
  'NAME',
  'QSO_DATE',
  'TIME_ON',
  'FREQ',
  'BAND',
  'MODE',
  'SUBMODE',
  'TX_PWR',
  'GRIDSQUARE',
  'MY_GRIDSQUARE',
  'QTH',
  'COMMENT',
  'APP_DKTURBO_ANTENNA',
]);

export function importAdif(text: string) {
  const records = [];
  const normalized = text.replace(/^\uFEFF/, '');
  const header = normalized.trimStart().startsWith('<')
    ? 0
    : (/<EOH>/i.exec(normalized)?.index ?? -5) + 5;
  let offset = header;
  let fields: Record<string, string> = {};
  let unfinished = false;
  while (offset < normalized.length) {
    const start = normalized.indexOf('<', offset);
    if (start < 0) break;
    const end = normalized.indexOf('>', start + 1);
    if (end < 0) throw new Error('Campo ADIF incompleto.');
    const tag = normalized.slice(start + 1, end).toUpperCase();
    offset = end + 1;
    if (tag === 'EOH') {
      fields = {};
      unfinished = false;
      continue;
    }
    if (tag === 'EOR') {
      const date = fields.QSO_DATE ?? '';
      const time = fields.TIME_ON ?? '';
      if (!/^\d{8}$/.test(date) || !/^\d{4}(\d{2})?$/.test(time))
        throw new Error('QSO sin fecha u hora ADIF válida.');
      const qsoTime = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}T${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4) || '00'}Z`;
      records.push({
        kind: 'qso',
        name: fields.NAME || fields.CALL,
        call: fields.CALL,
        contactedAt: qsoTime,
        mode: fields.MODE,
        submode: fields.SUBMODE,
        band: fields.BAND,
        frequencyHz: fields.FREQ ? Math.round(Number(fields.FREQ) * 1e6) : undefined,
        powerW: fields.TX_PWR ? Number(fields.TX_PWR) : undefined,
        grid: fields.GRIDSQUARE,
        ownGrid: fields.MY_GRIDSQUARE,
        location: fields.QTH,
        notes: fields.COMMENT,
        antenna: fields.APP_DKTURBO_ANTENNA,
        origin: imported('ADIF'),
      });
      if (records.length > radioBatchLimit)
        throw new Error('El archivo ADIF supera el límite de registros.');
      fields = {};
      unfinished = false;
      continue;
    }
    const field = /^([A-Z0-9_]+):(\d+)(?::[A-Z])?$/.exec(tag);
    if (!field) throw new Error(`Etiqueta ADIF inválida: <${tag.slice(0, 60)}>.`);
    const length = Number(field[2]);
    if (length > normalized.length - offset) throw new Error('El contenido ADIF está truncado.');
    if (adiFields.has(field[1]!) && length)
      fields[field[1]!] = normalized.slice(offset, offset + length);
    unfinished = true;
    offset += length;
  }
  if (unfinished) throw new Error('Falta el cierre EOR del último contacto.');
  return validateRadioImport(records, 'qso');
}

export function exportAdif(records: RadioRecord[]) {
  const field = (tag: string, value?: string) => {
    if (value === undefined) return '';
    const ascii = value
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .replace(/[^\x20-\x7e\r\n]/g, '?');
    return `<${tag}:${ascii.length}>${ascii}`;
  };
  const lines = records.flatMap((record) => {
    if (record.kind !== 'qso') return [];
    const date = new Date(record.contactedAt).toISOString();
    return [
      [
        field('CALL', record.call),
        field('NAME', record.name),
        field('QSO_DATE', date.slice(0, 10).replaceAll('-', '')),
        field('TIME_ON', date.slice(11, 19).replaceAll(':', '')),
        field('MODE', record.mode),
        field('SUBMODE', record.submode),
        field('BAND', record.band),
        field(
          'FREQ',
          record.frequencyHz === undefined ? undefined : (record.frequencyHz / 1e6).toFixed(6),
        ),
        field('TX_PWR', record.powerW?.toString()),
        field('GRIDSQUARE', record.grid),
        field('MY_GRIDSQUARE', record.ownGrid),
        field('QTH', record.location),
        field('COMMENT', record.notes),
        field('APP_DKTURBO_ANTENNA', record.antenna),
        '<EOR>',
      ]
        .filter(Boolean)
        .join(' '),
    ];
  });
  return ['DKTURBO OS Radio', '<ADIF_VER:5>3.1.8 <PROGRAMID:7>DKTURBO <EOH>', ...lines, ''].join(
    '\r\n',
  );
}

function maidenheadCenter(locator: string) {
  const grid = locator.toUpperCase();
  let lat = -90 + (grid.charCodeAt(1) - 65) * 10;
  let lon = -180 + (grid.charCodeAt(0) - 65) * 20;
  let width = 20;
  let height = 10;
  for (let i = 2; i < grid.length; i += 2) {
    const letters = i === 4;
    width /= letters ? 24 : 10;
    height /= letters ? 24 : 10;
    lon += (grid.charCodeAt(i) - (letters ? 65 : 48)) * width;
    lat += (grid.charCodeAt(i + 1) - (letters ? 65 : 48)) * height;
  }
  return { lat: ((lat + height / 2) * Math.PI) / 180, lon: ((lon + width / 2) * Math.PI) / 180 };
}

export function maidenheadDistance(own: string, remote: string) {
  const first = maidenheadCenter(own);
  const second = maidenheadCenter(remote);
  const a =
    Math.sin((first.lat - second.lat) / 2) ** 2 +
    Math.cos(first.lat) * Math.cos(second.lat) * Math.sin((first.lon - second.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, a)));
}
