import 'leaflet/dist/leaflet.css';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft, Radio } from 'lucide-react';
import { mapsPermission, radioPermission } from '@dkturbo/contracts/radio';
import { hasAccessPermission, requireAccessPermission } from '../../../lib/access-server';
import { RadioWorkspace, type RadioTab } from '../../../apps/radio/workspace';
import styles from '../../../apps/radio/radio.module.css';

export const metadata: Metadata = { title: 'Radio · DKturboOS' };

const sections = [
  'operaciones',
  'espectro',
  'recepcion',
  'mapas',
  'radioaficion',
  'laboratorio',
  'archivo',
  'dispositivos',
  'integraciones',
  'catalogo',
  'memorias',
  'repetidores',
  'estaciones',
  'guia',
  'espacio',
];

export default async function RadioPage({
  searchParams,
}: {
  searchParams: Promise<{ vista?: string | string[]; hz?: string; estacion?: string }>;
}) {
  const profile = await requireAccessPermission(radioPermission);
  const { vista, hz, estacion } = await searchParams;
  const freq =
    typeof hz === 'string' && /^\d{1,13}$/.test(hz) && Number(hz) <= 1e12 ? Number(hz) : undefined;
  const tab =
    typeof vista === 'string' && sections.includes(vista) ? (vista as RadioTab) : 'operaciones';
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link href="/" className="system-back" aria-label="Volver al inicio">
          <ArrowLeft />
        </Link>
        <div className={styles.brandIcon}>
          <Radio size={25} aria-hidden />
        </div>
        <div>
          <h1>Radio</h1>
          <p>Estación de radiocomunicaciones</p>
        </div>
      </header>
      <RadioWorkspace
        key={profile.userId}
        tab={tab}
        hz={freq}
        owner={profile.role === 'owner'}
        hasMaps={hasAccessPermission(profile, mapsPermission)}
        station={
          typeof estacion === 'string' && /^[0-9a-f-]{36}$/.test(estacion) ? estacion : undefined
        }
      />
    </main>
  );
}
