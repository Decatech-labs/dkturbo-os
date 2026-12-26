'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, Pause, Play, RotateCcw } from 'lucide-react';
import {
  radioSpectrumSettings,
  type RadioOverview,
  type RadioPage,
  type RadioRecord,
  type RadioReference,
  type RadioRecordInput,
  type RadioSpectrumSettings,
} from '@dkturbo/contracts/radio';
import { radioApi } from './api';
import { demoSpectrum } from './dsp';
import { binFrequency, SpectrumPlot, spectrumRange, Waterfall } from './plots';
import { displayHz, Empty, Field, Notice, Section, useRadioResource } from './ui';
import styles from './radio.module.css';

type Frame = { index: number; bins: Float32Array };
type Observation = Extract<RadioRecordInput, { kind: 'observation' }>;

export function Spectrum({
  initial,
  save,
  changed,
  overview,
  reference,
}: {
  initial: RadioSpectrumSettings;
  save: (spectrum: RadioSpectrumSettings) => Promise<void>;
  changed: () => void;
  overview: RadioOverview | undefined;
  reference?: RadioReference | undefined;
}) {
  const [settings, setSettings] = useState(initial);
  const [enabled, setEnabled] = useState(false);
  const [visible, setVisible] = useState(true);
  const [rows, setRows] = useState<Float32Array[]>([]);
  const [frame, setFrame] = useState<Frame>();
  const [marker, setMarker] = useState<number | null>(null);
  const [comparison, setComparison] = useState<Float32Array>();
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const nextFrame = useRef(0);
  const presets = useRadioResource<RadioPage>('/records?kind=catalog&favorite=true&limit=100', 0);
  const { centerHz, sampleRateHz, gainDb, seed } = settings;
  const { start, end } = spectrumRange(frame?.bins.length ?? 512, settings.zoom);

  useEffect(() => {
    const visibility = () => setVisible(!document.hidden);
    visibility();
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, []);

  useEffect(() => {
    if (!enabled || !visible) return;
    const update = () => {
      const index = nextFrame.current++;
      const bins = demoSpectrum({ centerHz, sampleRateHz, gainDb, seed, zoom: 1 }, index);
      setFrame({ index, bins });
      setRows((previous) => [bins, ...previous.slice(0, 79)]);
    };
    update();
    const id = window.setInterval(update, 125);
    return () => clearInterval(id);
  }, [enabled, visible, centerHz, sampleRateHz, gainDb, seed]);

  function reset() {
    nextFrame.current = 0;
    setRows([]);
    setFrame(undefined);
    setMarker(null);
    setComparison(undefined);
  }

  function adjust(change: Partial<RadioSpectrumSettings>) {
    const parsed = radioSpectrumSettings.safeParse({ ...settings, ...change });
    if (!parsed.success) return;
    if (change.zoom === undefined) reset();
    setSettings(parsed.data);
  }

  async function runAction(action: () => Promise<void>, success: string) {
    setBusy(true);
    setNotice(undefined);
    try {
      await action();
      setNotice({ text: success });
    } catch (error) {
      setNotice({ text: (error as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function capture() {
    if (!frame) return;
    const input: Observation = {
      kind: 'observation',
      name: `FFT sintética · ${displayHz(settings.centerHz)}`,
      origin: { kind: 'synthetic', reference: 'Generador DKTURBO Radio · demo-v1' },
      observedAt: new Date().toISOString(),
      ...(settings.centerHz > 0 ? { frequencyHz: settings.centerHz } : {}),
      bandwidthHz: settings.sampleRateHz,
      tags: ['FFT'],
      confidence: 'high',
      capture: {
        algorithm: 'demo-v1',
        settings,
        frame: frame.index,
        binsDbfs: Array.from(frame.bins, (value) => Math.round(value * 10) / 10),
      },
    };
    await radioApi<RadioRecord>('/records', 'POST', input);
    changed();
  }

  const ownFavorites = (presets.data?.records ?? []).flatMap((record) =>
    record.kind === 'catalog' && record.favorite && record.entry.category === 'frequency'
      ? [{ id: record.id, name: record.name, hz: record.entry.hz }]
      : [],
  );
  const favorites = [
    ...ownFavorites,
    ...(reference?.catalog ?? []).flatMap((record) =>
      record.hz !== undefined && reference?.settings.favorites.includes(record.id)
        ? [{ id: record.id, name: record.name, hz: record.hz }]
        : [],
    ),
  ];
  const peak = frame
    ? frame.bins
        .subarray(start, end)
        .reduce((best, value, index, range) => (value > range[best]! ? index : best), 0) + start
    : null;

  return (
    <div className={styles.stack}>
      <Section
        title="Analizador de espectro"
        actions={
          <>
            <span className={styles.badge} data-tone={frame || enabled ? 'warm' : undefined}>
              {frame || enabled ? 'Fuente sintética' : 'Sin fuente activa'}
            </span>
            <button className={styles.primary} onClick={() => setEnabled(!enabled)}>
              {enabled ? <Pause size={15} /> : <Play size={15} />}
              {enabled ? 'Pausar' : frame ? 'Reanudar' : 'Activar demostración'}
            </button>
          </>
        }
      >
        <div className={styles.instrument}>
          <div className={styles.instrumentHeader}>
            <div>
              <span>Frecuencia central</span>
              <strong>{displayHz(settings.centerHz)}</strong>
            </div>
            <div>
              <span>Ventana visible</span>
              <strong>{displayHz(settings.sampleRateHz / settings.zoom)}</strong>
            </div>
            <div>
              <span>Pico relativo</span>
              <strong>{peak === null ? '—' : `${frame!.bins[peak]!.toFixed(1)} dBFS`}</strong>
            </div>
            <div>
              <span>Marcador</span>
              <strong>
                {frame && marker !== null && marker >= start && marker < end
                  ? `${frame.bins[marker]!.toFixed(1)} dBFS`
                  : '—'}
              </strong>
            </div>
          </div>
          <div className={styles.scope}>
            <SpectrumPlot
              bins={frame?.bins}
              comparison={comparison}
              settings={settings}
              marker={marker}
              onMarker={setMarker}
            />
            {!frame && (
              <div className={styles.scopeEmpty}>
                <strong>Sin muestras</strong>
                <span>Activa la demostración para generar una señal sintética.</span>
              </div>
            )}
          </div>
          <div className={styles.waterfallHeader}>
            <span>Waterfall</span>
            <span>
              {enabled && visible ? '8 tramas/s · reciente arriba' : 'Historial detenido'}
            </span>
          </div>
          <Waterfall rows={rows} zoom={settings.zoom} />
        </div>
        <div className={styles.tuning}>
          <Field label="Frecuencia central (Hz)">
            <input
              type="number"
              min={0}
              max={1e12}
              step={1}
              value={settings.centerHz}
              onChange={(event) => adjust({ centerHz: Number(event.target.value) })}
            />
          </Field>
          <Field label="Ancho de banda (Hz)">
            <input
              type="number"
              min={1000}
              max={2e6}
              step={1000}
              defaultValue={settings.sampleRateHz}
              key={settings.sampleRateHz}
              onBlur={(event) => {
                adjust({ sampleRateHz: event.target.valueAsNumber });
                if (!event.target.validity.valid)
                  event.target.value = String(settings.sampleRateHz);
              }}
            />
          </Field>
          <Field label={`Ganancia simulada (${settings.gainDb} dB)`}>
            <input
              type="range"
              min={-20}
              max={30}
              value={settings.gainDb}
              onChange={(event) => adjust({ gainDb: Number(event.target.value) })}
            />
          </Field>
          <Field label="Zoom">
            <select
              value={settings.zoom}
              onChange={(event) => {
                setMarker(null);
                adjust({ zoom: Number(event.target.value) });
              }}
            >
              {[1, 2, 4, 8].map((zoom) => (
                <option key={zoom} value={zoom}>
                  ×{zoom}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Semilla">
            <input
              type="number"
              min={0}
              max={0xffffffff}
              value={settings.seed}
              onChange={(event) => adjust({ seed: Number(event.target.value) })}
            />
          </Field>
          <Field label="Frecuencias favoritas">
            <select
              value=""
              disabled={!favorites.length}
              onChange={(event) => {
                const selected = favorites.find((record) => record.id === event.target.value);
                if (selected) adjust({ centerHz: selected.hz });
              }}
            >
              <option value="">
                {favorites.length ? 'Seleccionar frecuencia' : 'Sin frecuencias favoritas'}
              </option>
              {favorites.map((record) => (
                <option key={record.id} value={record.id}>
                  {record.name} · {displayHz(record.hz)}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={
              marker === null
                ? 'Posición del marcador'
                : `Marcador en ${displayHz(binFrequency(marker, settings))}`
            }
          >
            <input
              type="range"
              min={start}
              max={end - 1}
              value={marker ?? Math.floor((start + end) / 2)}
              disabled={!frame}
              onChange={(event) => setMarker(Number(event.target.value))}
            />
          </Field>
        </div>
        <div className={styles.actions}>
          <button
            disabled={!frame}
            onClick={() => setComparison(comparison ? undefined : frame?.bins)}
          >
            {comparison ? 'Quitar referencia' : 'Fijar FFT de referencia'}
          </button>
          <button
            disabled={!frame || busy}
            onClick={() => void runAction(capture, 'Captura sintética guardada en Archivo.')}
          >
            <Camera size={16} /> Guardar captura
          </button>
          <button onClick={reset} disabled={!frame}>
            <RotateCcw size={15} /> Reiniciar secuencia
          </button>
          <button
            disabled={busy}
            onClick={() => void runAction(() => save(settings), 'Ajustes de espectro guardados.')}
          >
            Guardar ajustes
          </button>
        </div>
        {notice && <Notice error={notice.error ?? false}>{notice.text}</Notice>}
        {comparison && (
          <p className={styles.muted}>
            Trazo verde · muestra actual. Trazo ámbar · referencia fijada.
          </p>
        )}
      </Section>
      <Section title="Receptores">
        {!overview?.devices.length ? (
          <Empty>No hay receptores configurados.</Empty>
        ) : (
          <p className={styles.muted}>
            {overview.devices.filter((device) => device.state === 'operational').length} operativos.
            Las fuentes de recepción se registran en Dispositivos.
          </p>
        )}
      </Section>
    </div>
  );
}
