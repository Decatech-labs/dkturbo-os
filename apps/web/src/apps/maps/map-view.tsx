'use client';

import { useEffect, useRef, useState } from 'react';
import type * as L from 'leaflet';
import type { GeoFeature, RadioCoordinate } from '@dkturbo/contracts/radio';
import { geometryLines } from './geo-math';
import { mapSources, regions, type MapSource } from './map-sources';
import styles from './maps.module.css';

type Focus = { id: string | number; points: RadioCoordinate[]; zoom?: number };
const color = { mint: '#22655a', amber: '#99500c', blue: '#245a9c', rose: '#9e395c' };
const markerGlyphs = { pin: '●', flag: '⚑', water: '≋', camp: '▲', mountain: '⛰', parking: 'P' };

function lineCoordinates(line: RadioCoordinate[]): L.LatLngTuple[] {
  let previous = line[0]?.lon ?? 0;
  return line.map((point) => {
    const lon = previous + ((((point.lon - previous + 540) % 360) + 360) % 360) - 180;
    previous = lon;
    return [point.lat, lon];
  });
}

export function MapView({
  source,
  features,
  focus,
  activeId,
  editPoints,
  onEdit,
  onPick,
  onSelect,
  compact = false,
}: {
  source: MapSource;
  features: GeoFeature[];
  focus?: Focus | undefined;
  activeId?: string | undefined;
  editPoints?: RadioCoordinate[] | undefined;
  onEdit?: ((index: number, point: RadioCoordinate) => void) | undefined;
  onPick?: ((point: RadioCoordinate) => void) | undefined;
  onSelect?: ((feature: GeoFeature) => void) | undefined;
  compact?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<{ lib: typeof L; map: L.Map } | null>(null);
  const callbacks = useRef({ onPick, onSelect, onEdit });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    callbacks.current = { onPick, onSelect, onEdit };
  }, [onPick, onSelect, onEdit]);
  useEffect(() => {
    let cancelled = false;
    let watcher: ResizeObserver | undefined;
    void import('leaflet')
      .then((lib) => {
        if (cancelled || !host.current) return;
        const initial = regions.Spain;
        const map = lib
          .map(host.current, { maxZoom: 20, zoomControl: false, worldCopyJump: true })
          .setView([initial.lat, initial.lon], initial.zoom);
        lib.control
          .zoom({ position: 'topright', zoomInTitle: 'Acercar', zoomOutTitle: 'Alejar' })
          .addTo(map);
        lib.control.scale({ position: 'bottomright', imperial: false }).addTo(map);
        map.attributionControl.setPrefix(false);
        map.on('click', (event: L.LeafletMouseEvent) => {
          const point = event.latlng.wrap();
          callbacks.current.onPick?.({
            lat: Number(point.lat.toFixed(7)),
            lon: Number(point.lng.toFixed(7)),
          });
        });
        watcher = new ResizeObserver(() => map.invalidateSize({ pan: false }));
        watcher.observe(host.current);
        instance.current = { lib, map };
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) setError('El visor no ha podido iniciarse.');
      });
    return () => {
      cancelled = true;
      watcher?.disconnect();
      instance.current?.map.remove();
      instance.current = null;
    };
  }, []);
  useEffect(() => {
    if (!ready || !instance.current) return;
    const { lib, map } = instance.current;
    const base = mapSources[source];
    if (!base.url) {
      let cancelled = false;
      const atlas = lib.layerGroup().addTo(map);
      void fetch('/radio/natural-earth-land-110m.json')
        .then((response) => {
          if (!response.ok) throw new Error('atlas');
          return response.json() as Promise<[number, number][][]>;
        })
        .then((rings) => {
          if (cancelled) return;
          lib
            .polygon(
              rings.map((ring) => ring.map(([lon, lat]) => [lat, lon] as L.LatLngTuple)),
              {
                color: '#6e897c',
                weight: 0.6,
                fillColor: '#a5bba5',
                fillOpacity: 0.8,
                interactive: false,
              },
            )
            .addTo(atlas);
          map.attributionControl.addAttribution(base.attribution);
          setError('');
        })
        .catch(() => {
          if (!cancelled) setError('No se pudo cargar el atlas local.');
        });
      return () => {
        cancelled = true;
        atlas.remove();
        map.attributionControl.removeAttribution(base.attribution);
      };
    }
    const tiles = lib.tileLayer(base.url, {
      attribution: base.attribution,
      maxNativeZoom: base.zoom,
      maxZoom: 20,
      keepBuffer: 1,
      updateWhenIdle: true,
      ...(source === 'streets' ? {} : { noWrap: true }),
    });
    let loaded = false;
    let timer: number | undefined;
    tiles.on('tileload', () => {
      loaded = true;
      setError('');
    });
    tiles.on('tileerror', () => {
      if (!loaded && timer === undefined)
        timer = window.setTimeout(() => {
          if (!loaded)
            setError('La cartografía de esta capa no está disponible en la vista actual.');
        }, 700);
    });
    tiles.addTo(map);
    return () => {
      window.clearTimeout(timer);
      tiles.remove();
    };
  }, [source, ready]);
  useEffect(() => {
    if (!ready || !instance.current) return;
    const { lib, map } = instance.current;
    const overlay = lib.layerGroup().addTo(map);
    for (const feature of features) {
      const shape = feature.geometry;
      const paint = feature.color
        ? color[feature.color]
        : feature.layer === 'repeaters'
          ? '#844807'
          : feature.layer === 'observations'
            ? '#893e74'
            : '#1c6b5b';
      const layers =
        shape.type === 'point'
          ? [
              lib.marker([shape.position.lat, shape.position.lon], {
                keyboard: true,
                title: feature.name,
                alt: feature.name,
                icon: lib.divIcon({
                  className: '',
                  html: `<span class="${styles.pin}" style="--pin:${paint}">${markerGlyphs[feature.icon ?? 'pin']}</span>`,
                  iconSize: [26, 26],
                  iconAnchor: [13, 13],
                }),
              }),
            ]
          : geometryLines(shape).map((line) =>
              lib.polyline(lineCoordinates(line), {
                color: paint,
                weight: feature.id === activeId ? 6 : 4,
                opacity: 0.9,
                ...(feature.approximate ? { dashArray: '6,6' } : {}),
              }),
            );
      for (const layer of layers) {
        const contents = document.createElement('span');
        contents.textContent = feature.name;
        layer.bindTooltip(contents);
        layer.on('click', () => callbacks.current.onSelect?.(feature));
        layer.addTo(overlay);
      }
    }
    editPoints?.slice(0, 120).forEach((point, index) => {
      const marker = lib.marker([point.lat, point.lon], {
        draggable: true,
        title: `Punto ${index + 1}`,
        icon: lib.divIcon({
          className: styles.vertex,
          html: String(index + 1),
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        }),
      });
      marker.on('dragend', () => {
        const updated = marker.getLatLng().wrap();
        callbacks.current.onEdit?.(index, {
          lat: Number(updated.lat.toFixed(7)),
          lon: Number(updated.lng.toFixed(7)),
        });
      });
      marker.addTo(overlay);
    });
    return () => {
      overlay.remove();
    };
  }, [features, editPoints, activeId, ready]);
  useEffect(() => {
    if (!ready || !instance.current || !focus?.points.length) return;
    const { lib, map } = instance.current;
    const coordinates = lineCoordinates(focus.points);
    if (coordinates.length === 1)
      map.setView(coordinates[0]!, focus.zoom ?? Math.max(13, map.getZoom()));
    else map.fitBounds(lib.latLngBounds(coordinates), { padding: [35, 35], maxZoom: 17 });
  }, [focus, ready]);

  return (
    <div className={compact ? styles.compact : styles.viewport}>
      <div
        ref={host}
        className={styles.canvas}
        aria-label="Visor de cartografía"
        tabIndex={0}
        role="region"
      />
      {error && (
        <p className={styles.tileError} role="status">
          {error}
        </p>
      )}
    </div>
  );
}
