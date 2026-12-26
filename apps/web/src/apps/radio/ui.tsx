'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import type { RadioRecordInput } from '@dkturbo/contracts/radio';
import { radioApi } from './api';
import { mapApi } from '../maps/map-api';
import styles from './radio.module.css';

export const originNames: Record<RadioRecordInput['origin']['kind'], string> = {
  manual: 'Registro manual',
  imported: 'Importado',
  external: 'Fuente externa',
  synthetic: 'Sintético',
  simulation: 'Simulación educativa',
  hardware: 'Recepción propia',
};

export const deviceStates = {
  configured: 'Configurado',
  detected: 'Detectado',
  connected: 'Conectado',
  operational: 'Operativo',
};

const dateFormat = new Intl.DateTimeFormat('es-ES', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
});

export function displayTime(date: string) {
  return `${dateFormat.format(new Date(date))} UTC`;
}

export function displayHz(value: number) {
  const magnitude = Math.abs(value);
  if (magnitude >= 1e9)
    return `${(value / 1e9).toLocaleString('es-ES', { maximumFractionDigits: 9 })} GHz`;
  if (magnitude >= 1e6)
    return `${(value / 1e6).toLocaleString('es-ES', { maximumFractionDigits: 6 })} MHz`;
  if (magnitude >= 1e3)
    return `${(value / 1e3).toLocaleString('es-ES', { maximumFractionDigits: 3 })} kHz`;
  return `${value.toLocaleString('es-ES', { maximumFractionDigits: 1 })} Hz`;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className={styles.field}>
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className={styles.empty}>{children}</p>;
}

export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return (
    <div className={error ? styles.error : styles.notice} role={error ? 'alert' : 'status'}>
      {error && <AlertCircle aria-hidden size={16} />}
      {children}
    </div>
  );
}

export function Section({
  title,
  children,
  actions,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className={styles.section}>
      <header className={styles.sectionHeader}>
        <h2>{title}</h2>
        {actions && <div className={styles.actions}>{actions}</div>}
      </header>
      {children}
    </section>
  );
}

type Resource<T> = { key: string; data?: T; error?: string; loading: boolean };

export function useRadioResource<T>(
  path: string | null,
  version: number,
  transport?: '/api/control-plane/maps',
) {
  const key = `${path}:${version}`;
  const [resource, setResource] = useState<Resource<T>>({ key, loading: true });
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const request = transport
      ? mapApi<T>(path, { signal: controller.signal })
      : radioApi<T>(path, 'GET', undefined, controller.signal);
    void request.then(
      (data) => {
        if (!controller.signal.aborted) setResource({ key, data, loading: false });
      },
      (error: Error) => {
        if (!controller.signal.aborted) setResource({ key, error: error.message, loading: false });
      },
    );
    return () => controller.abort();
  }, [key, path, transport]);
  return resource.key === key ? resource : { key, loading: true };
}
