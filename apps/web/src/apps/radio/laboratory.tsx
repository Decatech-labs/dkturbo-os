'use client';

import { useMemo, useState } from 'react';
import { Play } from 'lucide-react';
import {
  radioModulations,
  radioPreferences,
  type RadioPreferences,
} from '@dkturbo/contracts/radio';
import { downloadRadioFile, readRadioFile } from './api';
import { analogLink, digitalLink, fftDbfs, labSampleRate } from './dsp';
import { Constellation, SpectrumPlot, WavePlot } from './plots';
import { Empty, Field, Notice, Section } from './ui';
import styles from './radio.module.css';

type Settings = RadioPreferences['laboratory'];

export function Laboratory({
  initial,
  save,
}: {
  initial: Settings;
  save: (settings: Settings) => Promise<void>;
}) {
  const [settings, setSettings] = useState(initial);
  const [experiment, setExperiment] = useState<Settings>();
  const [feedback, setFeedback] = useState<{ text: string; error: boolean }>();
  const [saving, setSaving] = useState(false);
  const [rate, setRate] = useState(8192);
  const [samples, setSamples] = useState<Float64Array>();
  const [fileName, setFileName] = useState('');
  const [fileError, setFileError] = useState('');
  const [sampleCount, setSampleCount] = useState(0);
  const analog = settings.mode === 'AM' || settings.mode === 'FM';

  const result = useMemo(() => {
    if (!experiment) return undefined;
    const { mode } = experiment;
    if (mode === 'AM' || mode === 'FM') {
      return {
        type: 'analog' as const,
        ...analogLink({ ...experiment, mode }, experiment.toneHz),
      };
    }
    return { type: 'digital' as const, ...digitalLink({ ...experiment, mode }) };
  }, [experiment]);
  const importedBins = useMemo(() => samples && fftDbfs(samples), [samples]);
  const pending = experiment && JSON.stringify(experiment) !== JSON.stringify(settings);

  function change(update: Partial<Settings>) {
    setSettings((current) => ({ ...current, ...update }));
  }
  function validate() {
    return radioPreferences.shape.laboratory.safeParse(settings).success;
  }
  async function saveLab() {
    if (!validate()) return;
    setSaving(true);
    try {
      await save(settings);
      setFeedback({ text: 'Ajustes del laboratorio guardados.', error: false });
    } catch (error) {
      setFeedback({ text: (error as Error).message, error: true });
    } finally {
      setSaving(false);
    }
  }

  async function loadSignal(file: File) {
    setFileError('');
    try {
      const raw = await readRadioFile(file);
      const lines = raw.trim().split(/\r?\n/);
      const header = lines[0]?.trim().toLowerCase();
      const indexed = header === 'sample,tx,rx';
      const rows = indexed || header === 'sample' ? lines.slice(1) : lines;
      const values = rows.map((line) => {
        const value = indexed ? line.split(',')[2] : line;
        return value?.trim() ? Number(value) : NaN;
      });
      if (
        values.length < 512 ||
        values.some((value) => !Number.isFinite(value) || Math.abs(value) > 1e6)
      ) {
        throw new Error('El CSV debe contener al menos 512 muestras numéricas finitas.');
      }
      setSamples(Float64Array.from(values.slice(0, 512)));
      setSampleCount(values.length);
      setFileName(file.name);
    } catch (error) {
      setFileError((error as Error).message);
    }
  }

  return (
    <div className={styles.stack}>
      <Section
        title="Modulación y demodulación"
        actions={
          <span className={styles.badge} data-tone="warm">
            Simulación educativa
          </span>
        }
      >
        <div className={styles.tuning}>
          <Field label="Modulación">
            <select
              value={settings.mode}
              onChange={(event) => change({ mode: event.target.value as Settings['mode'] })}
            >
              {radioModulations.map((mode) => (
                <option key={mode}>{mode}</option>
              ))}
            </select>
          </Field>
          {analog ? (
            <Field label="Tono de entrada (Hz)">
              <input
                type="number"
                min={16}
                max={240}
                value={settings.toneHz}
                onChange={(event) => change({ toneHz: Number(event.target.value) })}
              />
            </Field>
          ) : (
            <Field label="Mensaje UTF‑8">
              <input
                value={settings.message}
                maxLength={12}
                onChange={(event) => change({ message: event.target.value })}
              />
            </Field>
          )}
          <Field label={`SNR objetivo (${settings.snrDb} dB)`}>
            <input
              type="range"
              min={-12}
              max={40}
              value={settings.snrDb}
              onChange={(event) => change({ snrDb: Number(event.target.value) })}
            />
          </Field>
          <Field label="Semilla">
            <input
              type="number"
              min={0}
              max={0xffffffff}
              value={settings.seed}
              onChange={(event) => change({ seed: Number(event.target.value) })}
            />
          </Field>
          {!analog && (
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={settings.crc}
                onChange={(event) => change({ crc: event.target.checked })}
              />{' '}
              Verificar CRC‑8
            </label>
          )}
        </div>
        <div className={styles.actions}>
          <button
            className={styles.primary}
            disabled={!validate()}
            onClick={() => setExperiment(settings)}
          >
            <Play size={16} /> Ejecutar simulación
          </button>
          <button disabled={!validate() || saving} onClick={() => void saveLab()}>
            Guardar ajustes
          </button>
          {result && (
            <button
              onClick={() =>
                downloadRadioFile(
                  'radio-simulacion.csv',
                  'sample,tx,rx\n' +
                    Array.from(
                      result.tx,
                      (sample, index) => `${index},${sample},${result.rx[index]}`,
                    ).join('\n'),
                  'text/csv',
                )
              }
            >
              Exportar muestras CSV
            </button>
          )}
        </div>
        {feedback && <Notice error={feedback.error}>{feedback.text}</Notice>}
        {!result && (
          <Empty>
            Ejecuta una simulación para ver la señal transmitida, el ruido y el resultado de la
            demodulación.
          </Empty>
        )}
        {result && (
          <>
            {pending && (
              <Notice>
                Hay parámetros nuevos. Ejecuta la simulación para actualizar los resultados.
              </Notice>
            )}
            <div className={styles.metrics}>
              <div>
                <span>Modulación calculada</span>
                <strong>{experiment?.mode}</strong>
              </div>
              <div>
                <span>SNR medido</span>
                <strong>{result.snr.toFixed(2)} dB</strong>
              </div>
              {result.type === 'analog' ? (
                <div>
                  <span>Error RMS de demodulación</span>
                  <strong>{result.rmse.toFixed(3)}</strong>
                </div>
              ) : (
                <>
                  <div>
                    <span>Bits erróneos</span>
                    <strong>
                      {result.errors} / {result.bits.length}
                    </strong>
                  </div>
                  <div>
                    <span>CRC‑8</span>
                    <strong>
                      {result.crcOk === null
                        ? 'Desactivado'
                        : result.crcOk
                          ? 'Válido'
                          : 'Error detectado'}
                    </strong>
                  </div>
                </>
              )}
            </div>
            <div className={styles.signalLayout}>
              <div className={styles.stackSmall}>
                <div className={styles.plotLabel}>
                  Portadora generada <span>{labSampleRate.toLocaleString('es-ES')} muestras/s</span>
                </div>
                <WavePlot
                  traces={[{ values: result.tx, color: '#74ddc9' }]}
                  label="Portadora generada en la simulación"
                  total={Math.min(256, result.tx.length)}
                />
                <div className={styles.plotLabel}>Señal recibida en el canal simulado</div>
                <WavePlot
                  traces={[{ values: result.rx, color: '#f0b772' }]}
                  label="Señal simulada con ruido gaussiano"
                  total={Math.min(256, result.rx.length)}
                />
              </div>
              {result.type === 'digital' && result.constellation.length > 0 && (
                <div className={styles.stackSmall}>
                  <div className={styles.plotLabel}>Constelación recibida</div>
                  <Constellation points={result.constellation} />
                </div>
              )}
            </div>
            {result.type === 'digital' ? (
              <div className={styles.bits}>
                <div>
                  <strong>Bits enviados</strong>
                  <code>
                    {result.bits
                      .join('')
                      .match(/.{1,8}/g)
                      ?.join(' ')}
                  </code>
                </div>
                <div>
                  <strong>Bits recuperados</strong>
                  <code>
                    {result.recovered
                      .join('')
                      .match(/.{1,8}/g)
                      ?.join(' ')}
                  </code>
                </div>
                <div>
                  <strong>Mensaje recuperado</strong>
                  <output>{result.message}</output>
                </div>
              </div>
            ) : (
              <>
                <div className={styles.plotLabel}>Señal original (verde) y demodulada (ámbar)</div>
                <WavePlot
                  traces={[
                    { values: result.message, color: '#74ddc9' },
                    { values: result.demodulated, color: '#f0b772' },
                  ]}
                  label="Comparación entre el tono original y la señal demodulada"
                  total={512}
                />
              </>
            )}
          </>
        )}
      </Section>
      <Section
        title="Análisis local de señales"
        actions={<span className={styles.badge}>Datos importados</span>}
      >
        <div className={styles.tuning}>
          <Field label="Archivo CSV de muestras propias">
            <input
              type="file"
              accept=".csv,.txt,text/csv,text/plain"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void loadSignal(file);
                event.target.value = '';
              }}
            />
          </Field>
          <Field label="Frecuencia de muestreo (Hz)">
            <input
              type="number"
              min={1}
              max={2e6}
              value={rate}
              onChange={(event) => setRate(Math.max(1, Math.min(2e6, Number(event.target.value))))}
            />
          </Field>
        </div>
        <p className={styles.muted}>
          Admite una muestra real por línea o el CSV de simulación. Se analizan las primeras 512
          muestras en el navegador.
        </p>
        {fileError && <Notice error>{fileError}</Notice>}
        {samples && (
          <>
            <div className={styles.plotLabel}>
              {fileName} · {sampleCount} muestras · FFT con ventana Hann
            </div>
            <WavePlot
              traces={[{ values: samples, color: '#74ddc9' }]}
              label="Muestras importadas"
              total={512}
            />
            <SpectrumPlot
              bins={importedBins}
              settings={{ centerHz: 0, sampleRateHz: rate, gainDb: 0, zoom: 1, seed: 0 }}
              unit="dB rel."
            />
          </>
        )}
      </Section>
      <Section title="Diagnóstico radioeléctrico">
        <p className={styles.muted}>
          El banco local permite estudiar sincronización de símbolos, ruido, errores de bits y CRC
          con señales sintéticas y capturas propias. Los archivos analizados se conservan en memoria
          durante la sesión.
        </p>
      </Section>
    </div>
  );
}
