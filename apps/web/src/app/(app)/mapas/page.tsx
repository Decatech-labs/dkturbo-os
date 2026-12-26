import type { Metadata } from 'next';
import 'leaflet/dist/leaflet.css';
import { mapsPermission, radioPermission } from '@dkturbo/contracts/radio';
import { MapsWorkspace } from '../../../apps/maps/maps-workspace';
import { hasAccessPermission, requireAccessPermission } from '../../../lib/access-server';

export const metadata: Metadata = { title: 'Mapas · DKturboOS' };

export default async function MapsPage({
  searchParams,
}: {
  searchParams: Promise<{ lugar?: string; radio?: string }>;
}) {
  const actor = await requireAccessPermission(mapsPermission);
  const { lugar, radio } = await searchParams;
  return (
    <MapsWorkspace
      showRadio={hasAccessPermission(actor, radioPermission)}
      key={actor.userId}
      initialRadio={
        typeof radio === 'string' && /^[a-z0-9-]{1,80}$/.test(radio) ? radio : undefined
      }
      initialId={typeof lugar === 'string' && /^[0-9a-f-]{36}$/i.test(lugar) ? lugar : undefined}
    />
  );
}
