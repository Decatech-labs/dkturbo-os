import { spawn, type ChildProcess } from 'node:child_process';
import { chown, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// The media tools never inherit the database URL, SSH configuration or control-plane secrets.
export async function startMusicWorker() {
  const socket = process.env.MUSIC_SOCKET;
  if (!socket) return;
  const uid = Number(process.env.MUSIC_UID);
  const gid = Number(process.env.MUSIC_GID);
  if (
    ![uid, gid].every((id) => Number.isSafeInteger(id) && id > 0) ||
    socket !== '/run/dk-music/jobs.sock'
  )
    throw new Error('Invalid music worker configuration');
  await mkdir('/run/dk-music', { recursive: true, mode: 0o700 });
  await chown('/run/dk-music', uid, gid);
  let stopped = false;
  let child: ChildProcess;
  let timer: NodeJS.Timeout;
  function launch() {
    child = spawn(
      '/usr/bin/python3',
      ['-B', fileURLToPath(new URL('../music/server.py', import.meta.url))],
      {
        uid,
        gid,
        stdio: ['ignore', 'inherit', 'inherit'],
        env: {
          PATH: '/usr/bin:/bin',
          LANG: 'C.UTF-8',
          MUSIC_SOCKET: socket,
          MUSIC_VOLUME_ID: process.env.MUSIC_VOLUME_ID,
          MUSIC_RESERVE_GIB: process.env.MUSIC_RESERVE_GIB,
          MUSIC_SOURCE_HOSTS: process.env.MUSIC_SOURCE_HOSTS,
        },
      },
    );
    child.on('error', () => console.error('[music] Cannot start importer'));
    child.once('close', () => {
      if (!stopped) timer = setTimeout(launch, 30000);
    });
  }
  launch();
  return () => {
    stopped = true;
    clearTimeout(timer);
    child.kill();
  };
}
