import { Music2 } from 'lucide-react';

import { createAppId, defineApp } from '../app-manifest';

export const musicPermission = 'app.music.access';

export const musicApp = defineApp({
  id: createAppId('music'),
  name: 'Música',
  description: 'Tu biblioteca, listas y música sin conexión.',
  route: '/musica',
  icon: Music2,
  tone: 'lavender',
  accessPermission: musicPermission,
  enabled: true,
  showOnHome: true,
  order: 36,
});
