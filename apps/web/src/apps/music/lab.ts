import { fixtureProvider, type MusicTrack } from './catalog';
import {
  claimMusicListen,
  describeDownloadError,
  DownloadAccessDenied,
  downloadTrack,
  listDownloads,
  readDownload,
  removeDownloads,
  storeMusicListen,
  type DownloadRecord,
} from './downloads';
import { onMusicSessionClosed, readMusicState, saveMusicState } from './local-session';
import { MusicPlayer, type PlayerMemory } from './player';

export interface CheckResult {
  device: string;
  version: string;
  mode: string;
  outcome: 'pending' | 'passed' | 'partial' | 'failed' | 'unsupported';
  notes: string;
}

interface LabEvent {
  at: string;
  event: string;
  detail?: string | number;
  elapsedMs?: number;
}

interface SavedLab {
  player: PlayerMemory;
  events: LabEvent[];
  checks: Record<string, CheckResult>;
  queueTracks?: MusicTrack[];
  queries?: string[];
}

type ServerState =
  'Sin verificar' | 'Autorizado' | 'Sin sesión' | 'Acceso denegado' | 'No accesible';
const eventLimit = 200;

export function detectEnvironment() {
  const agent = navigator.userAgent;
  const standalone =
    matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const os = /iPhone|iPod/.test(agent)
    ? 'iOS'
    : /iPad/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)
      ? 'iPadOS'
      : /Android/.test(agent)
        ? 'Android'
        : /Macintosh/.test(agent)
          ? 'macOS'
          : /Windows/.test(agent)
            ? 'Windows'
            : /Linux/.test(agent)
              ? 'Linux'
              : 'Desconocido';
  const browser = /Edg(?:A|iOS)?\//.test(agent)
    ? 'Edge'
    : /(?:Firefox|FxiOS)\//.test(agent)
      ? 'Firefox'
      : /(?:Chrome|CriOS)\//.test(agent)
        ? 'Chrome'
        : /Safari\//.test(agent)
          ? 'Safari'
          : 'Desconocido';
  return { os, browser, mode: standalone ? 'Instalada' : 'Navegador' };
}

export class MusicLab {
  readonly tracks: MusicTrack[];
  upstreamAvailable = false;
  upstreamVersion = '';
  readonly environment = detectEnvironment();

  player: MusicPlayer | null = null;
  records: DownloadRecord[] = [];
  activeDownload: string | null = null;
  batchSize = 0;
  server: ServerState = 'Sin verificar';
  serverProbe = 'Sin comprobaciones';
  online = navigator.onLine;
  persistence: 'Concedida' | 'No concedida' | 'No disponible' | 'Sin comprobar' = 'Sin comprobar';
  usage: number | undefined;
  quota: number | undefined;
  worker = 'Sin registrar';
  shell = 'Sin comprobar';
  verifiedDownloads: { readable: number; total: number } | null = null;
  warning = '';
  storageError = '';
  ready = false;
  private expiresAt = 0;
  private openedAt = performance.now();
  private saved: SavedLab;
  private signals = new AbortController();
  private batch: AbortController | null = null;
  private transfer: AbortController | null = null;
  private channel: BroadcastChannel | null = null;
  private checking: Promise<void> | null = null;
  private accessRevision = 0;
  private workerRegistered = false;
  private shellCheck = 0;
  private expiryTimer: number | undefined;
  private storageVersion = 0;
  private version = 0;
  private listeners = new Set<() => void>();
  private sendingListens = false;
  private catalogTracks: readonly MusicTrack[] = [];

  constructor(
    readonly accountId: string,
    readonly navidrome = false,
  ) {
    this.tracks = navidrome ? [] : [...fixtureProvider.tracks];
    this.saved = {
      player: {
        current: this.tracks[0]?.id ?? '',
        position: 0,
        queue: this.tracks.map(({ id }) => id),
        shuffle: false,
        repeat: 'all',
      },
      events: [],
      checks: {},
    };

    const { signal } = this.signals;
    onMusicSessionClosed((id) => {
      if (id === accountId) this.dispose();
    }, signal);
    const connectionChanged = () => {
      this.online = navigator.onLine;
      if (this.ready) this.log(this.online ? 'Conectividad recuperada' : 'Conectividad perdida');
      else this.notify();
      void this.checkServer();
    };
    window.addEventListener('online', connectionChanged, { signal });
    window.addEventListener('offline', connectionChanged, { signal });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (this.ready) this.log('Visibilidad', document.visibilityState);
        if (document.visibilityState === 'visible') this.revalidate();
      },
      { signal },
    );
    window.addEventListener('pageshow', () => this.revalidate(), { signal });
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') this.revalidate();
    }, 60_000);
    signal.addEventListener('abort', () => window.clearInterval(timer), { once: true });
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(`dkturbo.music.downloads:${accountId}`);
      this.channel.onmessage = ({ data }) => {
        if (!this.isAllowed()) return;
        this.player?.invalidateDownloads(typeof data === 'string' ? data : undefined);
        void this.refreshDownloads();
      };
    }

    void this.checkServer();
  }

  get events() {
    return this.saved.events;
  }
  get checks() {
    return this.saved.checks;
  }
  get disposed() {
    return this.signals.signal.aborted;
  }
  get downloadedCount() {
    return this.records.filter(({ size, received }) => size === received).length;
  }
  get downloadedBytes() {
    return this.records.reduce((sum, record) => sum + record.received, 0);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  snapshot = () => this.version;

  private notify = () => {
    this.version++;
    for (const listener of this.listeners) listener();
  };

  isAllowed = () => !this.disposed && Date.now() < this.expiresAt;

  canStream = () =>
    this.isAllowed() && this.server === 'Autorizado' && (!this.navidrome || this.upstreamAvailable);

  updateFavorite(id: string, value: boolean) {
    const track = this.tracks.find((item) => item.id === id);
    if (track) track.starred = value;
    this.notify();
  }

  get recentQueries() {
    return this.saved.queries ?? [];
  }
  rememberQuery(query: string) {
    this.saved.queries = query
      ? [query, ...this.recentQueries.filter((q) => q !== query)].slice(0, 8)
      : [];
    this.persist();
    this.notify();
  }

  setCatalog(tracks: readonly MusicTrack[]) {
    this.catalogTracks = tracks;
    this.refreshTracks();
    this.player?.warm();
    this.notify();
  }

  restoreServerQueue(tracks: MusicTrack[], ids: string[], current: string, position: number) {
    this.saved.queueTracks = tracks;
    this.refreshTracks();
    this.player?.restoreQueue(ids, current, position);
  }

  private refreshTracks() {
    if (!this.navidrome) return;
    const records = this.records.flatMap(({ track }) => (track ? [track] : []));
    const entries = new Map(
      [...records, ...(this.saved.queueTracks ?? []), ...this.catalogTracks]
        .filter(({ id }) => id.startsWith('nd:'))
        .map((track) => [track.id, track]),
    );
    this.tracks.length = 0;
    for (const track of entries.values()) this.tracks.push(track);
  }

  async libraryRequest<T>(
    params?: URLSearchParams,
    data?: object,
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await fetch(`/api/music/library${params ? `?${params}` : ''}`, {
      cache: 'no-store',
      ...(signal ? { signal } : {}),
      ...(data
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-DKturbo-Music': '1' },
            body: JSON.stringify(data),
          }
        : {}),
    });
    if (response.status === 401) this.denyAccess(401);
    if (response.status === 403 || response.status >= 500) void this.checkServer();
    if (!response.ok)
      throw new Error(
        response.status === 409
          ? 'La lista ha cambiado. Actualízala para continuar.'
          : response.status === 413
            ? 'La selección supera 5000 pistas'
            : response.status === 404
              ? 'Elemento no disponible'
              : response.status === 422
                ? 'Navidrome no pudo completar la operación'
                : 'Navidrome no está disponible o ha rechazado la operación',
      );
    return response.status === 204 ? (undefined as T) : (response.json() as Promise<T>);
  }

  private recordListen = (id: string, time: number) => {
    if (!this.navidrome || !this.isAllowed() || !id.startsWith('nd:') || !time) return;
    void storeMusicListen(this.accountId, { id, time }, this.signals.signal)
      .then(() => this.submitListens())
      .catch(() => this.log('Error al guardar la escucha'));
  };

  private async submitListens() {
    if (!this.navidrome || this.sendingListens) return;
    this.sendingListens = true;
    try {
      while (this.canStream()) {
        const listen = await claimMusicListen(this.accountId).catch(() => undefined);
        if (!listen) break;
        if (!this.canStream()) {
          if (this.isAllowed())
            await storeMusicListen(this.accountId, listen, this.signals.signal).catch(
              () => undefined,
            );
          break;
        }
        try {
          await this.libraryRequest(undefined, { action: 'listen', ...listen });
        } catch {
          this.log('Escucha sin confirmar');
          break;
        }
      }
    } finally {
      this.sendingListens = false;
    }
  }

  hasDownload = (id: string) =>
    this.records.some((entry) => entry.id === id && entry.size === entry.received);

  private persist() {
    if (!this.isAllowed()) return;
    if (!saveMusicState(this.accountId, this.saved))
      this.storageError = 'El navegador no pudo guardar los ajustes o el registro local.';
  }

  private log = (event: string, detail?: string | number, elapsedMs?: number) => {
    if (!this.isAllowed()) return;
    this.saved.events = [
      ...this.saved.events.slice(1 - eventLimit),
      {
        at: new Date().toISOString(),
        event,
        ...(detail === undefined ? {} : { detail }),
        ...(elapsedMs === undefined ? {} : { elapsedMs: Math.round(elapsedMs) }),
      },
    ];
    this.persist();
    this.notify();
  };

  saveCheck(id: string, value: CheckResult) {
    if (!this.isAllowed()) return;
    this.saved.checks = { ...this.saved.checks, [id]: value };
    this.persist();
    this.notify();
  }

  private async unlock() {
    if (this.player || this.disposed) return;
    this.saved = readMusicState(this.accountId, this.saved);
    await this.refreshDownloads();
    if (!this.isAllowed()) return;
    const ids = new Set(this.tracks.map(({ id }) => id));
    const memory = this.saved.player;
    const queue = [...new Set(memory.queue.filter((id) => ids.has(id)))];
    this.saved.player = {
      ...memory,
      queue,
      current: ids.has(memory.current)
        ? memory.current
        : (queue[0] ?? (this.navidrome ? '' : (this.tracks[0]?.id ?? ''))),
      position: Number.isFinite(memory.position) ? Math.max(0, memory.position) : 0,
    };
    this.player = new MusicPlayer(
      this.tracks,
      this.saved.player,
      (track) => readDownload(this.accountId, track),
      this.hasDownload,
      this.isAllowed,
      this.canStream,
      () => void this.checkServer(),
      this.notify,
      (player) => {
        this.saved.player = player;
        if (this.navidrome) {
          const ids = new Set([...player.queue, player.current]);
          this.saved.queueTracks = this.tracks.filter(({ id }) => ids.has(id));
        }
        this.persist();
      },
      this.log,
      this.recordListen,
    );
    this.ready = true;
    const navigation = performance.getEntriesByType('navigation')[0] as
      PerformanceNavigationTiming | undefined;
    this.log('Estado recuperado', this.saved.player.current);
    const direct = navigation?.name === location.href;
    this.log(
      'Laboratorio disponible',
      direct ? navigation.type : 'Navegación interna',
      performance.now() - (direct ? 0 : this.openedAt),
    );
    void this.refreshStorage();
    void this.registerWorker();
  }

  private lock() {
    this.accessRevision++;
    this.expiresAt = 0;
    this.ready = false;
    this.storageVersion++;
    this.cancelAll();
    this.player?.dispose();
    this.player = null;
    this.records = [];
    this.verifiedDownloads = null;
    this.notify();
  }

  private denyAccess(status: 401 | 403) {
    this.server = status === 401 ? 'Sin sesión' : 'Acceso denegado';
    this.serverProbe = `HTTP ${status}`;
    this.log('Acceso revocado o caducado', status);
    this.lock();
  }

  private setExpiry(expiresAt: number) {
    this.expiresAt = expiresAt;
    window.clearTimeout(this.expiryTimer);
    this.expiryTimer = window.setTimeout(
      () => {
        if (!this.isAllowed()) {
          this.server = 'Sin sesión';
          this.lock();
        }
      },
      Math.min(expiresAt - Date.now(), 2_147_483_647),
    );
  }

  private revalidate() {
    if (this.expiresAt && !this.isAllowed()) {
      this.server = 'Sin sesión';
      this.lock();
    }
    void this.checkServer();
  }

  checkServer() {
    if (this.disposed) return Promise.resolve();
    this.checking ??= this.fetchStatus().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  private async fetchStatus() {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 6500);
    const abort = () => controller.abort();
    this.signals.signal.addEventListener('abort', abort, { once: true });
    const previous = this.server;
    const revision = this.accessRevision;
    const current = () => !this.disposed && revision === this.accessRevision;
    try {
      const response = await fetch('/api/music/status', {
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
      });
      if (!current()) return;
      this.serverProbe = `HTTP ${response.status}`;
      if (response.status === 401 || response.status === 403) {
        this.denyAccess(response.status);
      } else if (response.ok) {
        if (!response.headers.get('content-type')?.includes('application/json')) {
          this.serverProbe = 'Respuesta inesperada del servidor';
          this.server = 'No accesible';
          return;
        }
        const { accountId, expiresAt, upstream } = (await response.json()) as {
          accountId: string;
          expiresAt: number;
          upstream?: { available: boolean; version: string };
        };
        if (!current()) return;
        if (
          accountId !== this.accountId ||
          !Number.isFinite(expiresAt) ||
          expiresAt <= Date.now()
        ) {
          this.server = 'Sin sesión';
          this.lock();
        } else {
          this.server = 'Autorizado';
          this.upstreamAvailable = upstream?.available ?? false;
          this.upstreamVersion = upstream?.version ?? '';
          this.setExpiry(expiresAt);
          await this.unlock();
          this.player?.warm();
          void this.submitListens();
        }
      } else {
        this.server = 'No accesible';
      }
    } catch {
      if (current()) {
        this.server = 'No accesible';
        this.serverProbe = controller.signal.aborted
          ? 'Tiempo de espera agotado'
          : 'Petición sin respuesta';
      }
    } finally {
      clearTimeout(timeout);
      this.signals.signal.removeEventListener('abort', abort);
      if (previous !== this.server) {
        this.player?.warm();
        this.log('Acceso al servidor privado', this.server);
      }
      this.notify();
    }
  }

  async refreshStorage(requestPersistence = false) {
    const storage = navigator.storage;
    if (storage) {
      const [estimate, persistence] = await Promise.allSettled([
        storage.estimate?.(),
        requestPersistence && storage.persist ? storage.persist() : storage.persisted?.(),
      ]);
      if (estimate.status === 'fulfilled') {
        this.usage = estimate.value?.usage;
        this.quota = estimate.value?.quota;
      }
      this.persistence =
        persistence.status === 'rejected' || persistence.value === undefined
          ? 'No disponible'
          : persistence.value
            ? 'Concedida'
            : 'No concedida';
    } else {
      this.persistence = 'No disponible';
    }
    this.notify();
  }

  private async registerWorker() {
    if (this.workerRegistered) return;
    if (!isSecureContext || !('serviceWorker' in navigator)) {
      this.worker = 'No disponible';
      this.notify();
      return;
    }
    try {
      const existing = await navigator.serviceWorker.getRegistration('/musica');
      if (existing && new URL(existing.scope).pathname !== '/musica') {
        this.worker = 'Controlado por un registro de otro ámbito';
        this.notify();
        return;
      }
      const registration = await navigator.serviceWorker.register('/musica-sw.js', {
        scope: '/musica',
        updateViaCache: 'none',
      });
      this.workerRegistered = true;
      const update = () => {
        this.worker = registration.waiting
          ? 'Actualización en espera'
          : registration.active
            ? `Activo (${registration.active.state})`
            : registration.installing
              ? `Instalando (${registration.installing.state})`
              : 'Sin activar';
        this.notify();
      };
      const options = { signal: this.signals.signal };
      const watch = () => {
        registration.installing?.addEventListener('statechange', update, options);
        update();
      };
      watch();
      registration.addEventListener('updatefound', watch, options);
      navigator.serviceWorker.addEventListener(
        'controllerchange',
        () => {
          update();
          void this.inspectShell();
        },
        options,
      );
      void this.inspectShell();
    } catch {
      this.worker = 'Error de registro';
      this.notify();
    }
  }

  get workerControlsMusic() {
    const controller = navigator.serviceWorker?.controller;
    return !!controller && new URL(controller.scriptURL).pathname === '/musica-sw.js';
  }

  async inspectShell() {
    const controller = navigator.serviceWorker?.controller;
    const check = ++this.shellCheck;
    if (!controller || !this.workerControlsMusic) {
      this.shell = 'Esta página aún no está controlada por Música';
      this.notify();
      return;
    }
    const complete = await new Promise<boolean | null>((resolve) => {
      const channel = new MessageChannel();
      const finish = (result: boolean | null) => {
        clearTimeout(timeout);
        channel.port1.close();
        resolve(result);
      };
      const timeout = window.setTimeout(() => finish(null), 1500);
      channel.port1.onmessage = ({ data }) => finish(typeof data === 'boolean' ? data : null);
      try {
        controller.postMessage('dkturbo-music-shell-status', [channel.port2]);
      } catch {
        finish(null);
      }
    });
    if (this.disposed || check !== this.shellCheck) return;
    this.shell =
      complete === null
        ? 'Sin confirmar'
        : complete
          ? 'Recursos comprobados'
          : 'Recursos incompletos';
    this.notify();
  }

  async verifyDownloads() {
    if (!this.isAllowed()) return;
    const version = this.storageVersion;
    const stored = this.tracks.filter(({ id }) => this.hasDownload(id));
    let readable = 0;
    for (const track of stored) {
      if (!this.isAllowed() || version !== this.storageVersion) return;
      if (await readDownload(this.accountId, track).catch(() => null)) readable++;
    }
    if (!this.isAllowed() || version !== this.storageVersion) return;
    this.verifiedDownloads = { readable, total: stored.length };
    this.notify();
  }

  async refreshDownloads() {
    const version = ++this.storageVersion;
    try {
      const records = await listDownloads(this.accountId);
      if (version !== this.storageVersion || !this.isAllowed()) return;
      this.records = this.navidrome ? records.filter(({ id }) => id.startsWith('nd:')) : records;
      this.refreshTracks();
      this.verifiedDownloads = null;
      this.player?.warm();
    } catch {
      this.storageError = 'El navegador no pudo abrir el almacenamiento de descargas.';
    }
    this.notify();
  }

  cancelTrack() {
    this.transfer?.abort();
  }

  cancelAll() {
    this.batch?.abort();
    this.cancelTrack();
  }

  async download(ids: readonly string[]) {
    if (!this.canStream() || this.batch) return;
    const wanted = new Set(ids);
    const complete = new Set(this.records.filter((r) => r.size === r.received).map((r) => r.id));
    const pending = this.tracks.filter((track) => wanted.has(track.id) && !complete.has(track.id));
    if (!pending.length) return;
    const batch = new AbortController();
    this.batch = batch;
    this.warning = '';
    this.batchSize = pending.length;
    for (const track of pending) {
      if (!this.isAllowed() || batch.signal.aborted) break;
      const transfer = new AbortController();
      this.transfer = transfer;
      this.activeDownload = track.id;
      const time = performance.now();
      this.log('Descarga iniciada', track.id);
      try {
        await downloadTrack(this.accountId, track, transfer.signal, (record) => {
          if (!this.isAllowed()) return;
          this.records = [...this.records.filter(({ id }) => id !== track.id), record];
          this.notify();
        });
        this.log('Descarga completada', track.id, performance.now() - time);
        this.player?.warm();
        this.channel?.postMessage(track.id);
      } catch (error) {
        const detail = transfer.signal.aborted
          ? 'Descarga cancelada'
          : describeDownloadError(error);
        this.warning = detail;
        this.log('Descarga interrumpida', `${track.id} · ${detail}`);
        if (error instanceof DownloadAccessDenied && !transfer.signal.aborted)
          this.denyAccess(error.status);
        if (!transfer.signal.aborted) break;
      } finally {
        this.transfer = null;
        this.activeDownload = null;
        this.batchSize--;
      }
    }
    this.batch = null;
    this.batchSize = 0;
    if (this.isAllowed()) {
      void this.refreshDownloads();
      void this.refreshStorage();
    }
    this.notify();
  }

  async remove(id?: string) {
    if (!this.isAllowed() || this.batch) return;
    this.warning = '';
    try {
      await removeDownloads(this.accountId, id);
      this.player?.invalidateDownloads(id);
      this.channel?.postMessage(id ?? null);
      this.log('Descarga eliminada', id ?? 'Colección');
      await this.refreshDownloads();
      void this.refreshStorage();
    } catch {
      this.warning = 'No se pudieron eliminar las descargas';
      this.notify();
    }
  }

  dispose() {
    if (this.disposed) return;
    this.signals.abort();
    this.channel?.close();
    clearTimeout(this.expiryTimer);
    this.lock();
  }
}

let active: MusicLab | undefined;

export function openMusicLab(accountId: string, navidrome = false) {
  if (
    active &&
    (active.accountId !== accountId || active.navidrome !== navidrome || active.disposed)
  ) {
    active.dispose();
    active = undefined;
  }
  active ??= new MusicLab(accountId, navidrome);
  void active.checkServer();
  return active;
}
