'use client';
import { useEffect, useRef, useState } from 'react';
import { radioRoutePointLimit, type RadioCoordinate } from '@dkturbo/contracts/radio';
import { distance } from './geo-math';

function fromPosition(position: GeolocationPosition): RadioCoordinate {
  const { latitude, longitude, altitude, accuracy } = position.coords;
  return {
    lat: latitude,
    lon: longitude,
    accuracyM: accuracy,
    time: new Date(position.timestamp).toISOString(),
    ...(altitude !== null && Number.isFinite(altitude) ? { elevationM: altitude } : {}),
  };
}

export function useTrack() {
  const watcher = useRef<number | null>(null);
  const buffer = useRef<RadioCoordinate[][]>([]);
  const [segments, setSegments] = useState<RadioCoordinate[][]>([]);
  const [state, setState] = useState<'idle' | 'recording' | 'paused' | 'finished'>('idle');
  const [error, setError] = useState('');
  function stopWatch() {
    if (watcher.current !== null) navigator.geolocation.clearWatch(watcher.current);
    watcher.current = null;
  }
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && watcher.current !== null) {
        stopWatch();
        setState('paused');
        setError('Recorrido pausado al ocultar Mapas. Reanuda el GPS al volver.');
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopWatch();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
  function locate(onPoint: (point: RadioCoordinate) => void) {
    setError('');
    if (!window.isSecureContext || !navigator.geolocation) {
      setError('El GPS requiere HTTPS o localhost y permiso de ubicación.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => onPoint(fromPosition(p)),
      (e) => setError(e.message),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
    );
  }
  function start() {
    if (watcher.current !== null) return;
    setError('');
    if (!window.isSecureContext || !navigator.geolocation) {
      setError('El GPS requiere HTTPS o localhost y permiso de ubicación.');
      return;
    }
    if (buffer.current.length >= 100) {
      setError('Se alcanzó el límite de segmentos. Finaliza y guarda el recorrido.');
      return;
    }
    if (!buffer.current.length || buffer.current.at(-1)!.length) buffer.current.push([]);
    setState('recording');
    watcher.current = navigator.geolocation.watchPosition(
      (value) => {
        if (watcher.current === null || document.hidden) return;
        const segment = buffer.current.at(-1)!;
        const point = fromPosition(value);
        const last = segment.at(-1);
        if (
          last &&
          (point.time! <= last.time! ||
            distance(last, point) < Math.max(3, Math.min(25, (point.accuracyM ?? 6) / 2)))
        )
          return;
        segment.push(point);
        setSegments(buffer.current.map((part) => [...part]));
        if (buffer.current.reduce((n, part) => n + part.length, 0) >= radioRoutePointLimit) {
          stopWatch();
          setState('finished');
          setError('Se alcanzaron 5.000 puntos. Guarda el recorrido o exporta los datos.');
        }
      },
      (failure) => {
        stopWatch();
        setState('paused');
        setError(failure.message);
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
  }
  return {
    state,
    segments,
    error,
    locate,
    start,
    pause: () => {
      stopWatch();
      setState('paused');
    },
    finish: () => {
      stopWatch();
      setState('finished');
      return buffer.current.filter((part) => part.length >= 2).map((part) => [...part]);
    },
    clear: () => {
      stopWatch();
      buffer.current = [];
      setSegments([]);
      setError('');
      setState('idle');
    },
  };
}
