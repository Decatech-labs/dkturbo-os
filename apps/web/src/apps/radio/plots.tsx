'use client';

import { useEffect, useRef } from 'react';
import { radioFftSize, type RadioSpectrumSettings } from '@dkturbo/contracts/radio';
import { displayHz } from './ui';
import styles from './radio.module.css';

const grid = '#294044';
const accent = '#74ddc9';
const dim = '#a0bab9';
const plotBackground = '#14262a';
const dbMin = -100;
const dbMax = 25;

function drawWave(
  canvas: HTMLCanvasElement,
  samples: readonly { values: ArrayLike<number>; color: string }[],
  total: number,
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width, height } = canvas;
  ctx.fillStyle = plotBackground;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = grid;
  ctx.beginPath();
  for (let x = 0; x <= width; x += width / 8) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = height / 4; y < height; y += height / 4) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
  const max = Math.max(
    1,
    ...samples.map(({ values }) => {
      let peak = 0;
      for (let i = 0; i < Math.min(total, values.length); i++)
        peak = Math.max(peak, Math.abs(values[i]!));
      return peak;
    }),
  );
  for (const { values, color } of samples) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < Math.min(total, values.length); i++) {
      const x = (i / (total - 1)) * width;
      const y = height / 2 - (values[i]! / max) * (height / 2 - 8);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

export function WavePlot({
  traces,
  label,
  total = 256,
}: {
  traces: readonly { values: ArrayLike<number>; color: string }[];
  label: string;
  total?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) drawWave(ref.current, traces, total);
  }, [traces, total]);
  return (
    <canvas
      className={styles.plot}
      ref={ref}
      width={760}
      height={180}
      role="img"
      aria-label={label}
    />
  );
}

export function Constellation({ points }: { points: { i: number; q: number }[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = plotBackground;
    ctx.fillRect(0, 0, 240, 240);
    const scale = 106 / Math.max(1.3, ...points.flatMap(({ i, q }) => [Math.abs(i), Math.abs(q)]));
    ctx.strokeStyle = grid;
    ctx.beginPath();
    ctx.moveTo(0, 120);
    ctx.lineTo(240, 120);
    ctx.moveTo(120, 0);
    ctx.lineTo(120, 240);
    ctx.stroke();
    ctx.fillStyle = accent;
    for (const { i, q } of points) {
      ctx.beginPath();
      ctx.arc(120 + i * scale, 120 - q * scale, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.font = '12px monospace';
    ctx.fillStyle = dim;
    ctx.fillText('I', 225, 113);
    ctx.fillText('Q', 128, 16);
  }, [points]);
  return (
    <canvas
      className={styles.constellation}
      ref={ref}
      width={240}
      height={240}
      role="img"
      aria-label="Constelación de los símbolos recibidos"
    />
  );
}

export function binFrequency(bin: number, settings: RadioSpectrumSettings, size = radioFftSize) {
  return settings.centerHz + (bin / size - 0.5) * settings.sampleRateHz;
}

export function spectrumRange(size: number, zoom: number) {
  const extent = Math.floor(size / (2 * zoom));
  return { start: size / 2 - extent, end: size / 2 + extent };
}

export function SpectrumPlot({
  bins,
  comparison,
  settings,
  marker,
  onMarker,
  unit = 'dBFS',
}: {
  bins?: ArrayLike<number> | undefined;
  comparison?: ArrayLike<number> | undefined;
  settings: RadioSpectrumSettings;
  marker?: number | null;
  onMarker?: (bin: number) => void;
  unit?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = bins?.length ?? radioFftSize;
  const { start, end } = spectrumRange(size, settings.zoom);
  const labels = [start, size / 2, end].map((bin) => displayHz(binFrequency(bin, settings, size)));
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const { width, height } = ctx.canvas;
    const min = 50;
    const xAt = (bin: number) => min + ((bin - start) / (end - start)) * (width - min);
    const yAt = (db: number) =>
      ((dbMax - Math.min(dbMax, Math.max(dbMin, db))) / (dbMax - dbMin)) * height;
    ctx.fillStyle = plotBackground;
    ctx.fillRect(0, 0, width, height);
    ctx.font = '13px ui-monospace, monospace';
    ctx.fillStyle = dim;
    ctx.strokeStyle = grid;
    for (let db = -90; db <= 10; db += 20) {
      const y = yAt(db);
      ctx.fillText(db > 0 ? `+${db}` : String(db), 9, y + 4);
      ctx.beginPath();
      ctx.moveTo(min, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    for (let index = 0; index <= 8; index++) {
      const x = xAt(start + (index * (end - start)) / 8);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    ctx.fillText(unit, 6, 15);
    const trace = (values: ArrayLike<number>, color: string, fill: boolean) => {
      ctx.beginPath();
      for (let bin = start; bin < end; bin++) {
        const x = xAt(bin);
        const y = yAt(values[bin]!);
        if (bin === start) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = color;
      ctx.stroke();
      if (fill) {
        ctx.lineTo(xAt(end - 1), height);
        ctx.lineTo(min, height);
        ctx.closePath();
        const gradient = ctx.createLinearGradient(0, 0, 0, height);
        gradient.addColorStop(0, '#74ddc961');
        gradient.addColorStop(1, '#74ddc907');
        ctx.fillStyle = gradient;
        ctx.fill();
      }
    };
    if (bins) trace(bins, accent, true);
    if (comparison) trace(comparison, '#f0b772', false);
    if (marker != null && marker >= start && marker < end && bins) {
      ctx.strokeStyle = '#f0b772';
      ctx.beginPath();
      ctx.moveTo(xAt(marker), 0);
      ctx.lineTo(xAt(marker), height);
      ctx.stroke();
      ctx.fillStyle = '#f0b772';
      ctx.beginPath();
      ctx.arc(xAt(marker), yAt(bins[marker]!), 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [bins, comparison, start, end, marker, unit]);
  return (
    <div className={styles.spectrumCanvas}>
      <canvas
        ref={canvas}
        width={820}
        height={280}
        className={styles.plot}
        role="img"
        aria-label={`FFT de ${labels[0]} a ${labels[2]}, escala en ${unit}`}
        onClick={
          onMarker && bins
            ? (event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                const x = ((event.clientX - rect.left) / rect.width) * 820;
                if (x >= 50)
                  onMarker(Math.min(end - 1, Math.round(start + ((x - 50) / 770) * (end - start))));
              }
            : undefined
        }
      />
      <div className={styles.axis}>
        {labels.map((label, index) => (
          <span key={index}>{label}</span>
        ))}
      </div>
    </div>
  );
}

const palette = [
  [15, 30, 43],
  [27, 62, 92],
  [28, 104, 119],
  [53, 162, 155],
  [165, 211, 157],
  [250, 209, 113],
];

export function Waterfall({ rows, zoom }: { rows: readonly Float32Array[]; zoom: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ zoom: number; line: Float32Array } | undefined>(undefined);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const { width, height } = ctx.canvas;
    const incremental = last.current?.zoom === zoom && rows[1] === last.current.line;
    const updatedHeight = incremental ? 1 : height;
    if (incremental) ctx.drawImage(ctx.canvas, 0, 0, width, height - 1, 0, 1, width, height - 1);
    const frame = ctx.createImageData(width, updatedHeight);
    const { start, end } = spectrumRange(radioFftSize, zoom);
    for (let y = 0; y < updatedHeight; y++) {
      const values = rows[y];
      for (let x = 0; x < width; x++) {
        const bin = start + Math.floor((x * (end - start)) / width);
        const power = values?.[bin] ?? -105;
        const scaled = Math.min(4.999, Math.max(0, ((power + 95) / 92) * 5));
        const first = Math.floor(scaled);
        const mix = scaled - first;
        const index = (y * width + x) * 4;
        for (let channel = 0; channel < 3; channel++) {
          frame.data[index + channel] =
            palette[first]![channel]! * (1 - mix) + palette[first + 1]![channel]! * mix;
        }
        frame.data[index + 3] = 255;
      }
    }
    ctx.putImageData(frame, 0, 0);
    last.current = rows[0] ? { zoom, line: rows[0] } : undefined;
  }, [rows, zoom]);
  return (
    <canvas
      ref={canvas}
      width={radioFftSize}
      height={80}
      className={styles.waterfall}
      role="img"
      aria-label="Waterfall de potencia relativa. La muestra más reciente aparece arriba."
    />
  );
}
