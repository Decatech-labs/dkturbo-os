import { Map } from 'lucide-react';
import { mapsPermission } from '@dkturbo/contracts/radio';
import { createAppId, defineApp } from '../app-manifest';

export const mapsApp = defineApp({
  id: createAppId('maps'),
  name: 'Mapas',
  description: 'Cartografía, puntos de interés y recorridos.',
  route: '/mapas',
  icon: Map,
  tone: 'blue',
  accessPermission: mapsPermission,
  enabled: true,
  showOnHome: true,
  order: 38,
});
