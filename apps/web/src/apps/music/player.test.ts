import { afterEach, describe, expect, it, vi } from 'vitest';

import { fixtures } from './catalog';
import { MusicPlayer } from './player';

function setup({
  streaming = true,
  stored = [],
  unsupported,
}: { streaming?: boolean; stored?: string[]; unsupported?: MediaSessionAction } = {}) {
  const handlers = new Map<MediaSessionAction, MediaSessionActionHandler>();
  const mediaSession = {
    metadata: null,
    playbackState: 'none',
    setPositionState: vi.fn(),
    setActionHandler: vi.fn(
      (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
        if (action === unsupported) throw new DOMException('Unsupported', 'NotSupportedError');
        if (handler) handlers.set(action, handler);
        else handlers.delete(action);
      },
    ),
  };
  class TestAudio extends EventTarget {
    preload = '';
    currentTime = 0;
    duration = 24;
    playbackRate = 1;
    error = null;
    ended = false;
    paused = true;
    private source = '';

    get src() {
      return this.source;
    }
    set src(value: string) {
      this.source = value;
      this.ended = false;
      this.currentTime = 0;
    }
    getAttribute() {
      return this.source || null;
    }
    hasAttribute() {
      return Boolean(this.source);
    }
    removeAttribute() {
      this.source = '';
    }
    setAttribute() {}
    load() {}
    pause() {
      this.paused = true;
      this.dispatchEvent(new Event('pause'));
    }
    async play() {
      this.paused = false;
      this.dispatchEvent(new Event('loadedmetadata'));
      this.dispatchEvent(new Event('playing'));
    }
  }

  const audio = new TestAudio();
  vi.stubGlobal(
    'Audio',
    class {
      constructor() {
        return audio;
      }
    },
  );
  vi.stubGlobal('navigator', { mediaSession, onLine: true });
  vi.stubGlobal(
    'MediaMetadata',
    class {
      constructor(metadata: MediaMetadataInit) {
        Object.assign(this, metadata);
      }
    },
  );
  vi.stubGlobal('location', { origin: 'https://test.invalid' });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', new EventTarget());
  const log = vi.fn();
  const player = new MusicPlayer(
    fixtures,
    {
      current: 'orbita',
      position: 0,
      queue: fixtures.map(({ id }) => id),
      shuffle: false,
      repeat: 'all',
    },
    async (track) =>
      stored.includes(track.id) ? new Blob(['fixture'], { type: track.type }) : null,
    (id) => stored.includes(id),
    () => true,
    () => streaming,
    vi.fn(),
    vi.fn(),
    vi.fn(),
    log,
  );

  return { audio, handlers, log, mediaSession, player };
}

afterEach(() => vi.unstubAllGlobals());

describe('MusicPlayer media controls', () => {
  it('updates timeline subscribers and restores the edited order after shuffle', () => {
    const { audio, player } = setup();
    const tick = vi.fn();
    const unsub = player.subscribePosition(tick);
    player.play();
    audio.currentTime = 2;
    audio.dispatchEvent(new Event('timeupdate'));
    expect(player.positionSnapshot()).toBe(2);
    expect(tick).toHaveBeenCalledOnce();
    unsub();
    const queue = ['marea', 'orbita', 'pulso'];
    player.setQueue(queue);
    player.toggleShuffle();
    player.toggleShuffle();
    expect(player.state.queue).toEqual(queue);
    player.dispose();
  });

  it('clears interval skips, keeps seeking and makes system Previous select another track', () => {
    const { audio, handlers, log, mediaSession, player } = setup({ unsupported: 'seekforward' });
    expect(mediaSession.setActionHandler).toHaveBeenCalledWith('seekbackward', null);
    expect(mediaSession.setActionHandler).toHaveBeenCalledWith('seekforward', null);
    expect([...handlers.keys()]).toEqual(['play', 'pause', 'nexttrack', 'previoustrack', 'seekto']);
    player.play();
    expect(mediaSession.metadata).toMatchObject({ title: 'Órbita', artist: 'DKturboOS' });

    handlers.get('seekto')?.({ action: 'seekto', seekTime: 9 });
    expect(audio.currentTime).toBe(9);
    player.previousFromPlayer();
    expect(player.state.current).toBe('orbita');
    expect(audio.currentTime).toBe(0);
    player.seek(9);
    handlers.get('previoustrack')?.({ action: 'previoustrack' });
    expect(player.state.current).toBe('pulso');
    handlers.get('nexttrack')?.({ action: 'nexttrack' });
    expect(player.state.current).toBe('orbita');
    expect(log).toHaveBeenCalledWith('Media Session', 'previoustrack');
    expect(mediaSession.playbackState).toBe('playing');

    player.dispose();
    expect(handlers.size).toBe(0);
    expect(mediaSession.playbackState).toBe('none');
  });

  it('plays and advances among local files even when the network hint is online', async () => {
    const { audio, player } = setup({ streaming: false, stored: ['pulso', 'marea'] });
    player.play('pulso');
    await vi.waitFor(() => expect(player.state.source).toBe('descarga'));
    expect(audio.src).toMatch(/^blob:/);

    audio.ended = true;
    audio.dispatchEvent(new Event('ended'));
    await vi.waitFor(() => expect(player.state.current).toBe('marea'));
    await vi.waitFor(() => expect(player.state.source).toBe('descarga'));
    expect(audio.src).toMatch(/^blob:/);
    player.seek(6);
    expect(audio.currentTime).toBe(6);
    player.dispose();
  });
});
