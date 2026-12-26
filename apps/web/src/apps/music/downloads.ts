import type { MusicTrack } from './catalog';

export interface DownloadRecord {
  id: string;
  size: number;
  received: number;
  etag: string;
  transfer: string;
  track?: MusicTrack;
}

export interface MusicListen {
  id: string;
  time: number;
}

const chunkSize = 256 * 1024;
const databaseName = (accountId: string) => `dkturbo-music:${accountId}`;
const chunkKeys = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStores<T>(
  opening: IDBOpenDBRequest,
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => Promise<T> | T,
): Promise<T> {
  const db = await result(opening);
  try {
    const tx = db.transaction(stores, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () =>
        reject(tx.error ?? new DOMException('Transacción cancelada', 'AbortError'));
    });
    try {
      const execute = async () => work(tx);
      const [value] = await Promise.all([execute(), done]);
      return value;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* La transacción ya terminó. */
      }
      throw error;
    }
  } finally {
    db.close();
  }
}

function transaction<T>(
  accountId: string,
  mode: IDBTransactionMode,
  work: (files: IDBObjectStore, chunks: IDBObjectStore) => Promise<T> | T,
): Promise<T> {
  const opening = indexedDB.open(databaseName(accountId), 1);
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore('files', { keyPath: 'id' });
    opening.result.createObjectStore('chunks');
  };
  return withStores(opening, ['files', 'chunks'], mode, (tx) =>
    work(tx.objectStore('files'), tx.objectStore('chunks')),
  );
}

function listenTransaction<T>(
  accountId: string,
  work: (listens: IDBObjectStore) => Promise<T> | T,
): Promise<T> {
  const opening = indexedDB.open(`dkturbo-music-listens:${accountId}`, 1);
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore('listens');
  };
  return withStores(opening, ['listens'], 'readwrite', (tx) => work(tx.objectStore('listens')));
}

export function storeMusicListen(accountId: string, listen: MusicListen, signal: AbortSignal) {
  return listenTransaction(accountId, async (listens) => {
    signal.throwIfAborted();
    listens.put(listen, [listen.time, listen.id]);
    if ((await result(listens.count())) > 100) {
      const earliest = await result(listens.openCursor());
      earliest?.delete();
    }
  });
}

export function claimMusicListen(accountId: string): Promise<MusicListen | undefined> {
  return listenTransaction(accountId, async (listens) => {
    const first = await result(listens.openCursor());
    if (!first) return;
    first.delete();
    return first.value as MusicListen;
  });
}

export function clearMusicListens(accountId: string): Promise<void> {
  return listenTransaction(accountId, (listens) => {
    listens.clear();
  });
}

export function listDownloads(accountId: string): Promise<DownloadRecord[]> {
  return transaction(accountId, 'readonly', (files) => result(files.getAll()));
}

export function removeDownloads(accountId: string, id?: string): Promise<void> {
  return transaction(accountId, 'readwrite', (files, chunks) => {
    if (id) {
      files.delete(id);
      chunks.delete(chunkKeys(id));
    } else {
      files.clear();
      chunks.clear();
    }
  });
}

export function readDownload(accountId: string, track: MusicTrack): Promise<Blob | null> {
  return transaction(accountId, 'readonly', async (files, chunks) => {
    const record = (await result(files.get(track.id))) as DownloadRecord | undefined;
    if (!record || record.received !== record.size) return null;
    const parts = (await result(chunks.getAll(chunkKeys(track.id)))) as Blob[];
    const blob = new Blob(parts, { type: track.type });
    return blob.size === record.size ? blob : null;
  });
}

export function describeDownloadError(error: unknown) {
  if (error instanceof DOMException && error.name === 'QuotaExceededError')
    return 'Cuota de almacenamiento agotada';
  if (error instanceof DownloadError) return error.message;
  if (!navigator.onLine || error instanceof TypeError) return 'Conexión interrumpida';
  return 'No se pudo guardar la descarga';
}

class DownloadError extends Error {}

export class DownloadAccessDenied extends DownloadError {
  constructor(readonly status: 401 | 403) {
    super('El servidor denegó el acceso');
  }
}

export async function downloadTrack(
  accountId: string,
  track: MusicTrack,
  signal: AbortSignal,
  onProgress: (record: DownloadRecord) => void,
) {
  const previous = await transaction(accountId, 'readonly', (files) =>
    result<DownloadRecord | undefined>(files.get(track.id)),
  );
  if (previous && previous.received === previous.size) {
    onProgress(previous);
    return;
  }
  const headers =
    previous?.received && previous.etag
      ? { Range: `bytes=${previous.received}-`, 'If-Range': previous.etag }
      : {};
  const response = await fetch(track.downloadUrl ?? track.url, {
    headers,
    cache: 'no-store',
    signal,
  });
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    if (response.status === 401 || response.status === 403)
      throw new DownloadAccessDenied(response.status);
    if (!response.ok || !response.body)
      throw new DownloadError(`Servidor no disponible (HTTP ${response.status})`);
    const tag = response.headers.get('etag');
    const etag = (tag && !tag.startsWith('W/') ? tag : response.headers.get('last-modified')) ?? '';
    const length = Number(response.headers.get('content-length'));
    const partial = response.status === 206;
    const offset = partial ? (previous?.received ?? 0) : 0;
    const size = offset + length;
    if (
      !Number.isSafeInteger(length) ||
      length <= 0 ||
      (partial &&
        (!offset ||
          !etag ||
          etag !== previous?.etag ||
          response.headers.get('content-range') !== `bytes ${offset}-${size - 1}/${size}` ||
          size !== previous?.size))
    ) {
      throw new DownloadError('El servidor devolvió un rango de audio inesperado');
    }

    const record: DownloadRecord = {
      id: track.id,
      size,
      received: offset,
      etag,
      transfer: crypto.randomUUID(),
      track,
    };
    await transaction(accountId, 'readwrite', async (files, chunks) => {
      signal.throwIfAborted();
      const current = (await result(files.get(track.id))) as DownloadRecord | undefined;
      signal.throwIfAborted();
      if (current?.transfer !== previous?.transfer || current?.received !== previous?.received) {
        throw new DownloadError('La descarga cambió en otra ventana');
      }
      if (!partial) chunks.delete(chunkKeys(track.id));
      files.put(record);
    });
    onProgress({ ...record });

    reader = response.body.getReader();
    let buffer = new Uint8Array(chunkSize);
    let used = 0;
    const commit = async () => {
      signal.throwIfAborted();
      await transaction(accountId, 'readwrite', async (files, chunks) => {
        const current = (await result(files.get(track.id))) as DownloadRecord | undefined;
        signal.throwIfAborted();
        if (current?.transfer !== record.transfer || current.received !== record.received) {
          throw new DownloadError('La descarga cambió en otra ventana');
        }
        chunks.put(new Blob([buffer.subarray(0, used)]), [track.id, record.received]);
        files.put({ ...record, received: record.received + used });
      });
      record.received += used;
      onProgress({ ...record });
      buffer = new Uint8Array(chunkSize);
      used = 0;
    };

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (record.received + used + value.length > size)
        throw new DownloadError('Longitud de audio inesperada');
      for (let start = 0; start < value.length;) {
        const count = Math.min(chunkSize - used, value.length - start);
        buffer.set(value.subarray(start, start + count), used);
        used += count;
        start += count;
        // The last block is committed only after EOF and length validation.
        if (used === chunkSize && record.received + used < size) await commit();
      }
    }
    if (record.received + used !== size) throw new DownloadError('Descarga incompleta');
    if (used) await commit();
  } finally {
    await (reader?.cancel() ?? response.body?.cancel())?.catch(() => undefined);
  }
}
