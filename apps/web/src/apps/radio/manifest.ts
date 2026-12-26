import { Radio } from 'lucide-react';
import { radioPermission } from '@dkturbo/contracts/radio';
import { createAppId, defineApp } from '../app-manifest';

export const radioApp = defineApp({
  id: createAppId('radio'),
  name: 'Radio',
  description: 'Espectro, señales, cartografía y radioafición.',
  route: '/radio',
  icon: Radio,
  tone: 'mint',
  accessPermission: radioPermission,
  enabled: true,
  showOnHome: true,
  order: 37,
});
