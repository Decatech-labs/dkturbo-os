import { radioJsonLimit } from '@dkturbo/contracts/radio';

export const radioEndpoint = '/api/control-plane/radio';

const errors: Record<number, string> = {
  400: 'Revisa los valores del registro.',
  401: 'La sesión ha caducado. Vuelve a iniciar sesión.',
  403: 'Tu cuenta no tiene acceso a Radio.',
  404: 'El registro ya no está disponible.',
  409: 'Se alcanzó el límite de almacenamiento. Libera espacio y vuelve a intentarlo.',
  413: 'La solicitud supera el tamaño permitido.',
  503: 'Radio no puede acceder al servicio en este momento.',
};

export async function radioApi<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
  revision?: string,
): Promise<T> {
  const response = await fetch(radioEndpoint + path, {
    method,
    cache: 'no-store',
    ...(signal ? { signal } : {}),
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(revision ? { 'If-Match': revision } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const detail = (await response.json().catch(() => null)) as {
      error?: string;
      details?: { path: string[]; message: string }[];
    } | null;
    if (detail?.error === 'geo_revision_conflict')
      throw new Error('El lugar cambió. Vuelve a abrir el registro para editar su versión actual.');
    const label = errors[response.status] ?? 'No se pudo completar la petición.';
    const issue = detail?.details?.[0];
    throw new Error(issue ? `${label} ${issue.path.join('.')} · ${issue.message}` : label);
  }
  return response.status === 204 ? (undefined as T) : (response.json() as Promise<T>);
}

export async function readRadioFile(file: File) {
  if (file.size > radioJsonLimit) throw new Error('El archivo supera el límite de 1 MiB.');
  return await file.text();
}

export function downloadRadioFile(filename: string, data: string, mime: string) {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
