import type { MusicTrack } from './catalog';
import { nextTrack, shuffleTracks, type RepeatMode } from './queue';

export interface PlayerMemory {
  current: string;
  position: number;
  queue: string[];
  shuffle: boolean;
  repeat: RepeatMode;
}

export interface PlayerState extends PlayerMemory {
  duration: number;
  phase: 'preparado' | 'cargando' | 'reproduciendo' | 'pausado' | 'en espera' | 'error';
  error: string | null;
  source: 'servidor' | 'descarga' | null;
}

type Detail = string | number;

export class MusicPlayer {
  private audio = new Audio();
  private events = new AbortController();
  private assets = new Map<string, string>();
  private preparing = new Map<string, Promise<string | null>>();
  private wanted = new Set<string>();
  private loadedId: string | null = null;
  private pendingPosition = 0;
  private operation = 0;
  private startedAt: number | null = null;
  private automatic = false;
  private savedAt = 0;
  private mediaActions: MediaSessionAction[] = [];
  private heard = 0;
  private lastHeardAt: number | null = null;
  private reported = false;
  private listenStarted = 0;
  private compatibleTrack = '';
  private unshuffled: string[] = [];

  state: PlayerState;

  constructor(
    private tracks: readonly MusicTrack[],
    memory: PlayerMemory,
    private readLocal: (track: MusicTrack) => Promise<Blob | null>,
    private hasDownload: (id: string) => boolean,
    private allowed: () => boolean,
    private canStream: () => boolean,
    private onStreamError: () => void,
    private update: () => void,
    private persist: (state: PlayerMemory) => void,
    private log: (event: string, detail?: Detail, elapsedMs?: number) => void,
    private reportListen?: (id: string, time: number) => void,
  ) {
    this.state = { ...memory, duration: 0, phase: 'preparado', error: null, source: null };
    this.audio.preload = 'metadata';
    // Safari can expose the system AirPlay picker directly on the media element.
    this.audio.setAttribute('x-webkit-airplay', 'allow');
    this.listen();
    this.connectMediaSession();
    this.warm();
  }

  // Only the timeline needs every tick. Changes of track, phase or queue still notify the lab.
  subscribePosition = (notify: () => void) => {
    this.audio.addEventListener('timeupdate', notify, { signal: this.events.signal });
    return () => this.audio.removeEventListener('timeupdate', notify);
  };
  positionSnapshot = () => this.state.position;

  get current() {
    return this.tracks.find(({ id }) => id === this.state.current);
  }

  get registeredMediaActions(): readonly MediaSessionAction[] {
    return this.mediaActions;
  }

  private set(patch: Partial<PlayerState>) {
    this.state = { ...this.state, ...patch };
    this.update();
  }

  private save() {
    const { current, position, queue, shuffle, repeat } = this.state;
    this.persist({ current, position, queue, shuffle, repeat });
  }

  private listen() {
    const on = (name: string, handler: () => void) =>
      this.audio.addEventListener(name, handler, { signal: this.events.signal });
    on('playing', () => {
      if (!this.allowed()) {
        this.stop();
        return;
      }
      this.set({ phase: 'reproduciendo', error: null });
      this.lastHeardAt = this.audio.currentTime;
      this.listenStarted ||= Date.now();
      this.log(
        this.automatic ? 'Inicio automático' : 'Reproducción',
        this.state.current,
        this.startedAt === null ? undefined : performance.now() - this.startedAt,
      );
      this.startedAt = null;
      this.automatic = false;
      this.updateMediaState();
    });
    on('pause', () => {
      this.lastHeardAt = null;
      if (!this.audio.ended && this.audio.paused && this.loadedId && this.state.phase !== 'error') {
        this.set({ phase: 'pausado', position: this.audio.currentTime });
        this.log('Pausa o interrupción del sistema', this.state.current);
        this.save();
        this.updateMediaState();
      }
    });
    on('ended', () => {
      this.log('Fin de pista', this.state.current);
      this.set({ position: this.audio.currentTime, phase: 'pausado' });
      this.save();
      this.updateMediaState();
      this.advance(1, true);
    });
    on('loadedmetadata', () => {
      if (!this.loadedId) return;
      this.set({ duration: Number.isFinite(this.audio.duration) ? this.audio.duration : 0 });
      if (this.pendingPosition) this.seek(this.pendingPosition);
      this.pendingPosition = 0;
      this.updateMediaState();
    });
    on('timeupdate', () => {
      if (!this.loadedId) return;
      if (!this.allowed()) {
        this.stop();
        return;
      }
      this.state = { ...this.state, position: this.audio.currentTime };
      if (!this.audio.paused && !this.audio.seeking && this.lastHeardAt !== null) {
        this.heard += Math.max(0, this.audio.currentTime - this.lastHeardAt);
        this.lastHeardAt = this.audio.currentTime;
        if (
          !this.reported &&
          this.state.duration > 0 &&
          this.heard >= Math.min(240, this.state.duration / 2)
        ) {
          this.reported = true;
          this.reportListen?.(this.state.current, this.listenStarted);
        }
      }
      this.updateMediaState();
      if (performance.now() - this.savedAt > 2000) {
        this.savedAt = performance.now();
        this.save();
      }
    });
    on('seeking', () => {
      this.lastHeardAt = null;
    });
    on('seeked', () => {
      if (!this.audio.paused) this.lastHeardAt = this.audio.currentTime;
      if (this.loadedId) this.log('Cambio de posición', Math.round(this.audio.currentTime));
    });
    for (const event of ['waiting', 'stalled'] as const) {
      on(event, () => {
        if (!this.loadedId || this.audio.paused) return;
        this.set({ phase: 'en espera' });
        this.log(
          event === 'waiting' ? 'En espera de audio' : 'Audio interrumpido',
          this.state.current,
        );
      });
    }
    on('error', () => {
      if (!this.loadedId) return;
      this.fail(`Error de audio (código ${this.audio.error?.code ?? 0})`);
      if (this.state.source === 'servidor') this.onStreamError();
    });
    document.addEventListener('visibilitychange', () => this.save(), {
      signal: this.events.signal,
    });
    window.addEventListener('pagehide', () => this.save(), { signal: this.events.signal });
  }

  private connectMediaSession() {
    const media = navigator.mediaSession;
    if (!media) return;
    // Keep absolute seeking and let the OS present track controls instead of interval skips.
    for (const action of ['seekbackward', 'seekforward'] as const) {
      try {
        media.setActionHandler(action, null);
      } catch {
        /* Optional platform action. */
      }
    }
    const actions: [MediaSessionAction, (details: MediaSessionActionDetails) => void][] = [
      ['play', () => this.play()],
      ['pause', () => this.pause()],
      ['nexttrack', () => this.advance(1)],
      ['previoustrack', () => this.advance(-1)],
      [
        'seekto',
        ({ seekTime }) => {
          if (seekTime !== undefined) this.seek(seekTime);
        },
      ],
    ];
    for (const [action, handle] of actions) {
      try {
        media.setActionHandler(action, (details) => {
          if (!this.allowed()) return;
          this.log('Media Session', action);
          handle(details);
        });
        this.mediaActions.push(action);
      } catch {
        // Some installations expose Media Session with only a subset of actions.
      }
    }
  }

  private updateMediaState() {
    const media = navigator.mediaSession;
    if (!media || !this.loadedId) return;
    try {
      media.playbackState = this.audio.paused ? 'paused' : 'playing';
      const { duration, position } = this.state;
      if (duration > 0)
        media.setPositionState?.({
          duration,
          position: Math.min(position, duration),
          playbackRate: this.audio.playbackRate,
        });
    } catch {
      /* Optional platform integration. */
    }
  }

  private fail(message: string) {
    this.set({ phase: 'error', error: message });
    this.log('Error de reproducción', message);
    this.updateMediaState();
  }

  private prepare(track: MusicTrack) {
    const local = this.assets.get(track.id);
    if (local) return Promise.resolve(local);
    const pending = this.preparing.get(track.id);
    if (pending) return pending;
    const task = this.readLocal(track)
      .then((blob) => {
        if (
          !blob ||
          this.preparing.get(track.id) !== task ||
          !this.wanted.has(track.id) ||
          !this.allowed()
        ) {
          return null;
        }
        const url = URL.createObjectURL(blob);
        this.assets.set(track.id, url);
        return url;
      })
      .catch(() => null)
      .finally(() => {
        if (this.preparing.get(track.id) === task) this.preparing.delete(track.id);
      });
    this.preparing.set(track.id, task);
    return task;
  }

  warm() {
    if (!this.allowed()) return;
    const { current, repeat } = this.state;
    const queue = this.availableQueue();
    const next = nextTrack(queue, current, 1, repeat === 'all' ? 'all' : 'off');
    const previous = nextTrack(queue, current, -1, repeat === 'all' ? 'all' : 'off');
    this.wanted = new Set(
      [current, next, previous, this.loadedId].filter((id): id is string => Boolean(id)),
    );
    for (const [id, url] of this.assets) {
      if (!this.wanted.has(id)) {
        URL.revokeObjectURL(url);
        this.assets.delete(id);
      }
    }
    for (const track of this.tracks) {
      if (this.wanted.has(track.id) && this.hasDownload(track.id)) void this.prepare(track);
    }
  }

  invalidateDownloads(id?: string) {
    if (id) this.preparing.delete(id);
    else this.preparing.clear();
    for (const [key, url] of this.assets) {
      if (!id || id === key) {
        URL.revokeObjectURL(url);
        this.assets.delete(key);
      }
    }
    if (this.state.source === 'descarga' && (!id || this.loadedId === id)) this.stop();
  }

  private start(track: MusicTrack, local: string | null, operation: number) {
    if (operation !== this.operation || !this.allowed()) return;
    if (!local && !this.canStream()) {
      this.fail(
        this.hasDownload(track.id)
          ? 'No se pudo leer la descarga de esta pista'
          : 'Esta pista no está disponible sin conexión',
      );
      return;
    }
    const source =
      local ?? (this.compatibleTrack === track.id ? `${track.url}?compat=1` : track.url);
    if (
      this.loadedId !== track.id ||
      this.audio.getAttribute('src') !== source ||
      this.audio.error
    ) {
      this.pendingPosition = this.state.position;
      this.audio.src = source;
      this.loadedId = track.id;
      this.set({ source: local ? 'descarga' : 'servidor' });
      if (navigator.mediaSession && typeof MediaMetadata !== 'undefined') {
        try {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: track.title,
            artist: track.artist,
            album: track.album,
            artwork: track.artwork
              ? [
                  {
                    src: new URL(track.artwork, location.origin).href,
                    sizes: '192x192',
                    type: 'image/png',
                  },
                ]
              : [],
          });
        } catch {
          /* Optional platform integration. */
        }
      }
    }
    void this.audio.play().catch((error: unknown) => {
      if (operation !== this.operation) return;
      this.fail(
        error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'El navegador requiere pulsar Reproducir'
          : 'No se pudo iniciar el audio. Comprueba el formato, la sesión o la VPN.',
      );
    });
  }

  play(id = this.state.current, automatic = false) {
    if (!this.allowed()) return;
    const track = this.tracks.find((entry) => entry.id === id);
    if (!track) return;
    const operation = ++this.operation;
    this.startedAt = performance.now();
    this.automatic = automatic;
    const changing = this.state.current !== id;
    if (changing) this.compatibleTrack = '';
    if (changing || this.audio.ended || automatic) {
      this.heard = 0;
      this.reported = false;
      this.listenStarted = 0;
      this.lastHeardAt = null;
    }
    const position = changing || this.audio.ended ? 0 : this.state.position;
    if (changing && this.loadedId) {
      this.loadedId = null;
      this.audio.pause();
    }
    const queue = this.state.queue.includes(id) ? this.state.queue : [...this.state.queue, id];
    this.set({
      current: id,
      queue,
      position,
      duration: changing ? 0 : this.state.duration,
      source: changing ? null : this.state.source,
      phase: 'cargando',
      error: null,
    });
    this.save();
    const local = this.assets.get(id) ?? null;
    this.warm();
    if (this.compatibleTrack === id && this.canStream()) {
      this.start(track, null, operation);
    } else if (local || !this.preparing.has(id)) {
      this.start(track, local, operation);
    } else {
      void this.prepare(track).then((url) => this.start(track, url, operation));
    }
  }

  get canTryCompatible() {
    return (
      this.state.current.startsWith('nd:') &&
      this.state.phase === 'error' &&
      this.canStream() &&
      this.compatibleTrack !== this.state.current &&
      (this.audio.error?.code === 3 || this.audio.error?.code === 4)
    );
  }

  playCompatible() {
    if (!this.canTryCompatible) return;
    this.compatibleTrack = this.state.current;
    this.play();
  }

  pause() {
    this.operation++;
    this.audio.pause();
    if (this.state.phase === 'cargando' || this.state.phase === 'en espera')
      this.set({ phase: 'pausado' });
  }

  seek(seconds: number) {
    if (!this.allowed() || !this.loadedId || !this.state.duration || !Number.isFinite(seconds))
      return;
    const position = Math.min(this.state.duration, Math.max(0, seconds));
    this.lastHeardAt = null;
    this.audio.currentTime = position;
    this.set({ position });
    this.save();
    this.updateMediaState();
  }

  private availableQueue() {
    return this.canStream() ? this.state.queue : this.state.queue.filter(this.hasDownload);
  }

  previousFromPlayer() {
    if (this.state.position > 3 && this.loadedId) this.seek(0);
    else this.advance(-1);
  }

  advance(direction: 1 | -1, automatic = false) {
    if (!this.allowed()) return;
    const { current, repeat } = this.state;
    const id = nextTrack(this.availableQueue(), current, direction, repeat, automatic);
    if (id) {
      if (id === current) this.seek(0);
      this.play(id, automatic);
    }
  }

  setQueue(queue: string[]) {
    this.set({ queue });
    this.save();
    this.warm();
  }

  restoreQueue(queue: string[], current: string, position: number) {
    this.stop();
    this.heard = 0;
    this.reported = false;
    this.listenStarted = 0;
    this.lastHeardAt = null;
    this.set({ queue, current, position, duration: 0, error: null });
    this.save();
    this.warm();
  }

  toggleShuffle() {
    const { shuffle, queue, current } = this.state;
    if (!shuffle) this.unshuffled = queue.slice();
    const ids = new Set(queue);
    const ordered = this.unshuffled.filter((id) => ids.delete(id));
    this.set({ shuffle: !shuffle });
    this.setQueue(shuffle ? [...ordered, ...ids] : shuffleTracks(queue, current));
  }

  cycleRepeat() {
    const next = { off: 'all', all: 'one', one: 'off' } as const;
    this.set({ repeat: next[this.state.repeat] });
    this.save();
    this.warm();
  }

  get airPlayAvailable() {
    return (
      typeof (this.audio as HTMLAudioElement & { webkitShowPlaybackTargetPicker?: () => void })
        .webkitShowPlaybackTargetPicker === 'function'
    );
  }

  showAirPlay() {
    (
      this.audio as HTMLAudioElement & { webkitShowPlaybackTargetPicker?: () => void }
    ).webkitShowPlaybackTargetPicker?.();
  }

  stop() {
    this.operation++;
    this.loadedId = null;
    this.audio.pause();
    if (this.audio.hasAttribute('src')) {
      this.audio.removeAttribute('src');
      this.audio.load();
    }
    this.set({ phase: 'pausado', source: null });
    if (navigator.mediaSession) {
      try {
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = 'none';
        navigator.mediaSession.setPositionState?.();
      } catch {
        /* Optional platform integration. */
      }
    }
  }

  dispose() {
    this.events.abort();
    this.stop();
    this.wanted.clear();
    this.invalidateDownloads();
    for (const action of this.mediaActions) {
      try {
        navigator.mediaSession.setActionHandler(action, null);
      } catch {
        /* Optional action. */
      }
    }
  }
}
