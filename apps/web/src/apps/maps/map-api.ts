import type { GeoPlace } from '@dkturbo/contracts/radio';

export type GeoPage = { records: GeoPlace[]; next: string | null };

export async function mapApi<T>(path: string, init: RequestInit = {}) {
  const response = await fetch('/api/control-plane/maps' + path, { ...init, cache: 'no-store' });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (data?.error === 'geo_revision_conflict')
      throw new Error(
        'El elemento ha cambiado. Abre la versión del servidor antes de volver a guardar.',
      );
    if (data?.error === 'geo_quota') throw new Error('Se alcanzó la cuota de Mapas.');
    if (response.status === 401 || response.status === 403)
      throw new Error('Tu sesión o permiso de Mapas ya no está disponible.');
    throw new Error(
      response.status === 400
        ? 'Revisa la geometría y los campos del elemento.'
        : 'No se pudo completar la petición de Mapas.',
    );
  }
  return data as T;
}

export type SearchResult = { address: string; point?: { lat: number; lon: number } };
type CartoRow = { address?: unknown; lat?: unknown; lng?: unknown; lon?: unknown };
function cartoPoint(row: CartoRow | null) {
  const lat = typeof row?.lat === 'number' ? row.lat : NaN;
  const lon = typeof row?.lng === 'number' ? row.lng : typeof row?.lon === 'number' ? row.lon : NaN;
  // CartoCiudad returns 0,0 for administrative candidates that need the find call.
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat !== 0 || lon !== 0)
    ? { lat, lon }
    : undefined;
}
async function cartoRequest(method: 'candidates' | 'find', query: string, signal: AbortSignal) {
  const endpoint = new URL('https://www.cartociudad.es/geocoder/api/geocoder/' + method);
  endpoint.search = new URLSearchParams({
    q: query,
    ...(method === 'candidates' ? { limit: '6' } : {}),
  }).toString();
  const response = await fetch(endpoint, { signal, credentials: 'omit' });
  if (!response.ok) throw new Error('CartoCiudad no está disponible.');
  return (await response.json()) as unknown;
}
export async function searchSpain(query: string, signal: AbortSignal): Promise<SearchResult[]> {
  const result = await cartoRequest('candidates', query, signal);
  if (!Array.isArray(result)) throw new Error('CartoCiudad no devolvió resultados válidos.');
  return result.flatMap((item: CartoRow) => {
    if (typeof item?.address !== 'string' || item.address.length > 300) return [];
    const point = cartoPoint(item);
    return [{ address: item.address, ...(point ? { point } : {}) }];
  });
}
export async function resolveSpain(result: SearchResult, signal: AbortSignal) {
  if (result.point) return result.point;
  const response = await cartoRequest('find', result.address, signal);
  const point = cartoPoint(response as CartoRow | null);
  if (!point) throw new Error('CartoCiudad no devolvió coordenadas para ese lugar.');
  return point;
}
