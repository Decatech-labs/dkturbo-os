'use client';
import { useState } from 'react';
import { readRadioFile } from './api';
import { displayTime, Empty, Field, Notice, Section } from './ui';
import styles from './radio.module.css';
import type { parseTle, predictPasses } from './orbit';

export function Space() {
  const [entries, setEntries] = useState<ReturnType<typeof parseTle>>([]);
  const [selection, setSelection] = useState('0');
  const [name, setName] = useState('');
  const [source, setSource] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    data: ReturnType<typeof predictPasses>;
    sat: string;
    epoch: Date;
    at: Date;
    source: string;
  }>();
  const entry = entries[Number(selection)];
  return (
    <div className={styles.stack}>
      <Section title="Espacio · predicción orbital">
        <div className={styles.actions}>
          <a href="https://celestrak.org/NORAD/elements/index.php" target="_blank" rel="noreferrer">
            Catálogo orbital de CelesTrak
          </a>
          <a href="https://www.ariss.org/contact-the-iss.html" target="_blank" rel="noreferrer">
            Frecuencias y modos ARISS
          </a>
        </div>
        <p className={styles.muted}>
          Importa elementos TLE recientes de una fuente autorizada. SGP4 calcula la geometría del
          pase localmente.
        </p>
        <div className={styles.tuning}>
          <Field label="Archivo orbital TLE">
            <input
              type="file"
              accept=".tle,.txt,.3le,.2le"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) return;
                setError('');
                void (async () => {
                  const { parseTle } = await import('./orbit');
                  const records = parseTle(await readRadioFile(file));
                  setEntries(records);
                  setName(file.name);
                  setSelection(
                    String(
                      Math.max(
                        0,
                        records.findIndex((item) => item.id === '25544'),
                      ),
                    ),
                  );
                  setResult(undefined);
                })().catch((error: Error) => setError(error.message));
              }}
            />
          </Field>
          <Field label="Satélite">
            <select
              disabled={!entries.length}
              value={selection}
              onChange={(event) => setSelection(event.target.value)}
            >
              {entries.map((item, index) => (
                <option key={index} value={index}>
                  {item.name} · {item.id}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Procedencia del TLE">
            <input
              value={source}
              maxLength={150}
              onChange={(event) => setSource(event.target.value)}
              placeholder="Nombre o URL de la fuente"
            />
          </Field>
        </div>
        {entry && (
          <p className={styles.muted}>
            {name} · época {displayTime(entry.epoch.toISOString())}
          </p>
        )}
        <form
          className={styles.stackSmall}
          onSubmit={(event) => {
            event.preventDefault();
            if (!entry || !source.trim()) return;
            const values = new FormData(event.currentTarget);
            const lat = Number(values.get('latitude')),
              lon = Number(values.get('longitude')),
              alt = Number(values.get('altitude'));
            const hours = Number(values.get('hours'));
            const now = new Date();
            if (Math.abs(now.getTime() - entry.epoch.getTime()) > 14 * 86400000) {
              setResult(undefined);
              setError(
                'El TLE queda a más de 14 días de su época. Importa una versión más reciente.',
              );
              return;
            }
            setBusy(true);
            setError('');
            void import('./orbit')
              .then(({ predictPasses }) =>
                setResult({
                  data: predictPasses(entry, lat, lon, alt, now, hours),
                  sat: entry.name,
                  epoch: entry.epoch,
                  at: now,
                  source: source.trim(),
                }),
              )
              .catch((error: Error) => setError(error.message))
              .finally(() => setBusy(false));
          }}
        >
          <div className={styles.tuning}>
            <Field label="Latitud del observador (°)">
              <input name="latitude" type="number" step="any" min={-90} max={90} required />
            </Field>
            <Field label="Longitud del observador (°)">
              <input name="longitude" type="number" step="any" min={-180} max={180} required />
            </Field>
            <Field label="Altitud asumida (m)">
              <input
                name="altitude"
                type="number"
                min={-500}
                max={9000}
                defaultValue={0}
                required
              />
            </Field>
            <Field label="Ventana">
              <select name="hours" defaultValue="24">
                <option value="12">12 h</option>
                <option value="24">24 h</option>
                <option value="48">48 h</option>
              </select>
            </Field>
          </div>
          <div className={styles.actions}>
            <button className={styles.primary} disabled={busy || !entry || !source.trim()}>
              Calcular pases
            </button>
          </div>
        </form>
        {error && <Notice error>{error}</Notice>}
        {result && (
          <>
            <p className={styles.muted}>
              {result.sat} · cálculo {displayTime(result.at.toISOString())} · TLE {result.source} ·
              época {displayTime(result.epoch.toISOString())}
            </p>
            <div className={styles.metrics}>
              <div>
                <span>Azimut calculado</span>
                <strong>{result.data.current.azimuth.toFixed(1)}°</strong>
              </div>
              <div>
                <span>Elevación calculada</span>
                <strong>{result.data.current.elevation.toFixed(1)}°</strong>
              </div>
              <div>
                <span>Distancia calculada</span>
                <strong>{result.data.current.range.toFixed(0)} km</strong>
              </div>
            </div>
            <p className={styles.muted}>
              Horizonte geométrico de 0°. Estimaciones con muestreo de 30 s, sin corrección por
              obstáculos o refracción.
            </p>
            {!result.data.passes.length && (
              <Empty>No se calcularon pases sobre el horizonte en esa ventana.</Empty>
            )}
            <ul className={styles.recordList}>
              {result.data.passes.map((pass) => (
                <li className={styles.summaryRow} key={pass.start.toISOString()}>
                  <strong>
                    {displayTime(pass.start.toISOString())} → {displayTime(pass.end.toISOString())}
                  </strong>
                  <span>
                    {pass.openAtStart ? 'En curso al inicio · ' : ''}
                    {pass.openAtEnd ? 'Continúa tras la ventana · ' : ''}
                    Máx. {pass.maximum.toFixed(1)}° · azimut al máximo {pass.azimuth.toFixed(1)}°
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Section>
    </div>
  );
}
