'use client';

import { useEffect, useRef, useState } from 'react';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import type { RadioCoordinate, RadioGeometry } from '@dkturbo/contracts/radio';
import { Notice } from '../radio/ui';
import styles from '../radio/radio.module.css';

type Ring = [number, number][];
type View = { lat: number; lon: number; zoom: number };
export type MapFeature = {
  id: string;
  name: string;
  geometry: RadioGeometry;
  active?: boolean;
  observation?: boolean;
};
const world: View = { lat: 10, lon: 0, zoom: 1 };

const longitude = (lon: number) => ((((lon + 540) % 360) + 360) % 360) - 180;
const latitude = (lat: number) => Math.min(90, Math.max(-90, lat));
const showCoord = ({ lat, lon }: RadioCoordinate) => `${lat.toFixed(5)}°, ${lon.toFixed(5)}°`;

let landRequest: Promise<Ring[]> | undefined;
function loadLand() {
  landRequest ??= fetch('/radio/natural-earth-land-110m.json')
    .then((response) => {
      if (!response.ok) throw new Error('No se pudo cargar el mapa base.');
      return response.json() as Promise<Ring[]>;
    })
    .catch((error) => {
      landRequest = undefined;
      throw error;
    });
  return landRequest;
}

function projection(width: number, height: number, view: View) {
  const scale = Math.min(width / 360, height / 180) * view.zoom;
  return {
    scale,
    x: (lon: number) => width / 2 + (lon - view.lon) * scale,
    y: (lat: number) => height / 2 - (lat - view.lat) * scale,
    position: (x: number, y: number) => ({
      lat: latitude(view.lat - (y - height / 2) / scale),
      lon: longitude(view.lon + (x - width / 2) / scale),
    }),
  };
}

function draw(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  view: View,
  rings: Ring[],
  features: MapFeature[],
  selected: RadioCoordinate | undefined,
  grid: boolean,
) {
  const { x, y } = projection(width, height, view);
  ctx.fillStyle = '#172d34';
  ctx.fillRect(0, 0, width, height);
  if (grid) {
    ctx.strokeStyle = '#3d5861';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    const step = view.zoom >= 8 ? 5 : view.zoom >= 3 ? 15 : 30;
    for (let lon = -360; lon <= 360; lon += step) {
      ctx.moveTo(x(lon), y(-90));
      ctx.lineTo(x(lon), y(90));
    }
    for (let lat = -90; lat <= 90; lat += step) {
      ctx.moveTo(0, y(lat));
      ctx.lineTo(width, y(lat));
    }
    ctx.stroke();
  }
  ctx.fillStyle = '#36524e';
  ctx.strokeStyle = '#789086';
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  for (const shift of [-360, 0, 360]) {
    for (const ring of rings) {
      for (const [index, [lon, lat]] of ring.entries()) {
        if (index === 0) ctx.moveTo(x(lon + shift), y(lat));
        else ctx.lineTo(x(lon + shift), y(lat));
      }
      ctx.closePath();
    }
  }
  ctx.fill('evenodd');
  ctx.stroke();

  for (const feature of features) {
    const { geometry } = feature;
    if (geometry.type === 'point') continue;
    const lines = geometry.type === 'route' ? [geometry.points] : geometry.segments;
    ctx.strokeStyle = feature.active
      ? '#fff1be'
      : geometry.type === 'route'
        ? '#e5b878'
        : '#81ddc0';
    ctx.lineWidth = feature.active ? 3 : 1.8;
    for (const line of lines) {
      for (const shift of [-360, 0, 360]) {
        ctx.beginPath();
        let previous = line[0]?.lon ?? 0;
        for (const [index, point] of line.entries()) {
          const lon = index ? previous + longitude(point.lon - previous) : point.lon;
          if (index === 0) ctx.moveTo(x(lon + shift), y(point.lat));
          else ctx.lineTo(x(lon + shift), y(point.lat));
          previous = lon;
        }
        ctx.stroke();
      }
    }
  }

  for (const feature of features) {
    if (feature.geometry.type !== 'point') continue;
    const { lat, lon } = feature.geometry.position;
    for (const shift of [-360, 0, 360]) {
      const px = x(lon + shift);
      const py = y(lat);
      if (px < -8 || px > width + 8 || py < -8 || py > height + 8) continue;
      ctx.fillStyle = feature.active ? '#fff1be' : feature.observation ? '#e5b878' : '#81ddc0';
      ctx.strokeStyle = '#111f25';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, feature.active ? 6 : 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (feature.active) {
        ctx.font = '12px system-ui';
        ctx.lineWidth = 3;
        ctx.strokeText(feature.name.slice(0, 50), px + 9, py - 7);
        ctx.fillText(feature.name.slice(0, 50), px + 9, py - 7);
      }
    }
  }

  if (selected) {
    const px = x(view.lon + longitude(selected.lon - view.lon));
    const py = y(selected.lat);
    ctx.strokeStyle = '#fff1be';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px - 10, py);
    ctx.lineTo(px + 10, py);
    ctx.moveTo(px, py - 10);
    ctx.lineTo(px, py + 10);
    ctx.stroke();
  }
}

export function RadioMap({
  features,
  selected,
  onSelect,
  focus,
  compact = false,
}: {
  features: MapFeature[];
  selected?: RadioCoordinate | undefined;
  onSelect?: (point: RadioCoordinate) => void;
  focus?: { id: string; point: RadioCoordinate } | undefined;
  compact?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [view, setView] = useState(world);
  const [grid, setGrid] = useState(true);
  const [rings, setRings] = useState<Ring[]>([]);
  const [error, setError] = useState('');
  const drag = useRef<{ startX: number; startY: number; from: View; moved: boolean } | null>(null);
  const focusedLat = focus?.point.lat;
  const focusedLon = focus?.point.lon;
  const focusedId = focus?.id;
  useEffect(() => {
    if (focusedLat !== undefined && focusedLon !== undefined)
      setView((current) => ({
        lat: focusedLat,
        lon: focusedLon,
        zoom: Math.max(4, current.zoom),
      }));
  }, [focusedId, focusedLat, focusedLon]);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const watch = new ResizeObserver(([entry]) => {
      if (entry)
        setDimensions({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    let active = true;
    void loadLand().then(
      (land) => {
        if (active) setRings(land);
      },
      (failure: Error) => {
        if (active) setError(failure.message);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext('2d');
    const { width, height } = dimensions;
    if (!element || !ctx || !width || !height) return;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    element.width = Math.round(width * pixelRatio);
    element.height = Math.round(height * pixelRatio);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    draw(ctx, width, height, view, rings, features, selected, grid);
  }, [dimensions, view, rings, features, selected, grid]);

  function zoom(factor: number) {
    setView((current) => ({ ...current, zoom: Math.min(64, Math.max(1, current.zoom * factor)) }));
  }

  return (
    <div className={styles.stackSmall}>
      <div className={styles.mapFrame}>
        <canvas
          ref={canvas}
          className={compact ? styles.mapCompact : styles.map}
          tabIndex={0}
          role="img"
          aria-label="Mapa interactivo. Usa las flechas para desplazar, más o menos para acercar o alejar."
          onKeyDown={(event) => {
            const movement: Record<string, [number, number]> = {
              ArrowLeft: [-1, 0],
              ArrowRight: [1, 0],
              ArrowUp: [0, 1],
              ArrowDown: [0, -1],
            };
            const direction = movement[event.key];
            if (direction) {
              event.preventDefault();
              setView((current) => ({
                ...current,
                lon: longitude(current.lon + (direction[0] * 24) / current.zoom),
                lat: latitude(current.lat + (direction[1] * 24) / current.zoom),
              }));
            }
            if (event.key === '+' || event.key === '-') {
              event.preventDefault();
              zoom(event.key === '+' ? 2 : 0.5);
            }
          }}
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = {
              startX: event.clientX,
              startY: event.clientY,
              from: view,
              moved: false,
            };
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (!start || !event.isPrimary) return;
            const dx = event.clientX - start.startX;
            const dy = event.clientY - start.startY;
            if (!start.moved && Math.hypot(dx, dy) < 4) return;
            start.moved = true;
            const { scale } = projection(dimensions.width, dimensions.height, start.from);
            setView({
              ...start.from,
              lon: longitude(start.from.lon - dx / scale),
              lat: latitude(start.from.lat + dy / scale),
            });
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
          onPointerUp={(event) => {
            if (event.isPrimary && drag.current && !drag.current.moved && onSelect) {
              const rect = event.currentTarget.getBoundingClientRect();
              const p = projection(dimensions.width, dimensions.height, view);
              const point = p.position(event.clientX - rect.left, event.clientY - rect.top);
              onSelect({ lat: Number(point.lat.toFixed(6)), lon: Number(point.lon.toFixed(6)) });
            }
            drag.current = null;
          }}
        />
        <div className={styles.mapTools}>
          <button
            aria-label="Acercar mapa"
            title="Acercar"
            onClick={() => zoom(2)}
            disabled={view.zoom >= 64}
          >
            <Plus size={16} />
          </button>
          <button
            aria-label="Alejar mapa"
            title="Alejar"
            onClick={() => zoom(0.5)}
            disabled={view.zoom <= 1}
          >
            <Minus size={16} />
          </button>
          <button
            aria-label="Restablecer mapa"
            title="Restablecer mapa"
            onClick={() => setView(world)}
          >
            <LocateFixed size={16} />
          </button>
        </div>
      </div>
      <div className={styles.mapFooter}>
        <a
          href="https://www.naturalearthdata.com/about/terms-of-use/"
          target="_blank"
          rel="noreferrer"
        >
          Natural Earth · 1:110m
        </a>
        {selected && <output>{showCoord(selected)}</output>}
        {!compact && (
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={grid}
              onChange={(event) => setGrid(event.target.checked)}
            />{' '}
            Cuadrícula
          </label>
        )}
      </div>
      {error && <Notice error>{error}</Notice>}
    </div>
  );
}
