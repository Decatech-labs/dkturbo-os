const accountKey = 'dkturbo.music.account';
const closeEvent = 'dkturbo:music-session-closed';
const channelName = 'dkturbo.music.session';

export const musicStorageKey = (accountId: string) => `dkturbo.music.v1:${accountId}`;

export function readMusicState<T>(accountId: string, fallback: T): T {
  try {
    const data = localStorage.getItem(musicStorageKey(accountId));
    return data ? { ...fallback, ...JSON.parse(data) } : fallback;
  } catch {
    return fallback;
  }
}

export function saveMusicState(accountId: string, value: unknown) {
  try {
    localStorage.setItem(musicStorageKey(accountId), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function onMusicSessionClosed(listener: (accountId: string) => void, signal: AbortSignal) {
  window.addEventListener(
    closeEvent,
    (event) => {
      listener((event as CustomEvent<string>).detail);
    },
    { signal },
  );
  window.addEventListener(
    'storage',
    (event) => {
      if (event.key === accountKey && event.oldValue && event.oldValue !== event.newValue)
        listener(event.oldValue);
    },
    { signal },
  );
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(channelName);
    channel.onmessage = ({ data }) => {
      if (typeof data === 'string') listener(data);
    };
    signal.addEventListener('abort', () => channel.close(), { once: true });
  }
}

export function deactivateMusicAccount(accountId: string) {
  window.dispatchEvent(new CustomEvent(closeEvent, { detail: accountId }));
}

function announceClosure(accountId: string) {
  deactivateMusicAccount(accountId);
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(channelName);
    channel.postMessage(accountId);
    channel.close();
  }
}

async function clearMusicSession(accountId: string) {
  announceClosure(accountId);
  let cleanupError: unknown;
  try {
    localStorage.removeItem(musicStorageKey(accountId));
    if (localStorage.getItem(accountKey) === accountId) localStorage.removeItem(accountKey);
  } catch (error) {
    cleanupError = error;
  }
  if ('indexedDB' in window) {
    const { clearMusicListens, removeDownloads } = await import('./downloads');
    await Promise.all([removeDownloads(accountId), clearMusicListens(accountId)]);
  }
  if (cleanupError) throw cleanupError;
}

export async function activateMusicAccount(accountId: string) {
  const previous = localStorage.getItem(accountKey);
  if (previous && previous !== accountId) await clearMusicSession(previous);
  localStorage.setItem(accountKey, accountId);
}

export async function signOutMusic(accountId: string) {
  await clearMusicSession(accountId);
}
