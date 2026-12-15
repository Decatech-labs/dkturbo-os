import { Music2 } from 'lucide-react';

import { createAppId, defineApp } from '../app-manifest';

export const musicPermission = 'app.music.access';

export const musicApp = defineApp({
  id: createAppId('music'),
  name: 'Música',
  description: 'Reproducción y descargas de prueba para la PWA.',
  route: '/musica',
  icon: Music2,
  tone: 'lavender',
  accessPermission: musicPermission,
  enabled: true,
  showOnHome: true,
  order: 36,
});
