import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

import { musicPermission } from '../../../apps/music/manifest';
import { MusicWorkspace } from '../../../apps/music/workspace';
import { usesNavidrome } from '../../../apps/music/navidrome';
import { hasAccessPermission, requireAccessPermission } from '../../../lib/access-server';

export const metadata: Metadata = {
  title: 'Música · DKturboOS',
  manifest: '/music.webmanifest',
  appleWebApp: { capable: true, title: 'Música' },
  icons: { apple: '/music-art/pulso.png' },
};

export const viewport: Viewport = { themeColor: '#eee7ff' };

export default async function MusicPage() {
  const profile = await requireAccessPermission(musicPermission);
  const navidrome = usesNavidrome();

  return (
    <main className={navidrome ? 'music-page music-studio' : 'music-page'}>
      <header className="music-header">
        <Link href="/" className="system-back" aria-label="Volver al inicio">
          <ArrowLeft />
        </Link>
        <div>
          <h1>Música</h1>
          {!navidrome && <p>Laboratorio de reproducción PWA</p>}
        </div>
      </header>
      <MusicWorkspace
        accountId={profile.userId}
        navidrome={navidrome}
        importing={
          Boolean(process.env.MUSIC_SOCKET) && hasAccessPermission(profile, 'music.import')
        }
      />
    </main>
  );
}
