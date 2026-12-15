import type { CheckResult } from './lab';

export const checklist = [
  {
    label: 'iPhone',
    cases: [
      ['ios-open', 'Reproducción con pantalla encendida'],
      ['ios-lock', 'Reproducción con pantalla bloqueada'],
      ['ios-next', 'Transición automática entre pistas'],
      ['ios-island', 'Metadatos y controles en Isla Dinámica'],
      ['ios-airpods', 'AirPods y gestos de reproducción'],
      ['ios-lock-buttons', 'Controles de pista en pantalla de bloqueo'],
      ['ios-offline', 'Reproducción de descargas con el servidor inaccesible'],
      ['ios-wifi-vpn', 'Wi-Fi con VPN en el dominio definitivo'],
      ['ios-mobile-vpn', 'Datos móviles con VPN en el dominio definitivo'],
      ['ios-restart-cold', 'Reiniciar el iPhone y abrir Música en modo avión'],
    ],
  },
  {
    label: 'Mac',
    cases: [
      ['mac-open', 'Reproducción en el entorno local'],
      ['mac-next', 'Transición automática entre pistas'],
      ['mac-player', 'Controles internos del reproductor'],
      ['mac-keys', 'Teclas multimedia F7, F8 y F9'],
      ['mac-boring-notch', 'Integración con Boring Notch'],
      ['mac-now-playing', 'Controles y carátula en En reproducción'],
      ['mac-offline', 'Reproducción de descargas con el servidor inaccesible'],
      ['mac-safari', 'Reproducción desde Safari en el dominio definitivo'],
      ['mac-web-app', 'Reproducción desde la app web instalada'],
      ['mac-cold-offline', 'Cerrar y reabrir Música sin acceso al servidor'],
    ],
  },
  {
    label: 'Reproducción',
    cases: [
      ['open', 'Reproducción con la aplicación abierta'],
      ['navigate', 'Reproducción al navegar entre pantallas'],
      ['lock', 'Bloquear el iPhone durante una pista'],
      ['next-locked', 'Cambio automático con la pantalla bloqueada'],
      ['lock-15', '15 minutos con la pantalla bloqueada'],
      ['lock-60', 'Una hora con la pantalla bloqueada'],
      ['lock-120', 'Dos horas con la pantalla bloqueada y varios cambios de pista'],
      ['other-apps', 'Reproducción mientras se usan otras aplicaciones'],
      ['lock-play', 'Reproducir y pausar desde la pantalla de bloqueo'],
      ['lock-skip', 'Cambiar de pista desde la pantalla de bloqueo'],
      ['control-center', 'Controles del Centro de control o del Mac'],
      ['airpods', 'Controles con AirPods o auriculares Bluetooth'],
      ['airplay', 'Selección y reproducción mediante AirPlay'],
      ['phone-call', 'Interrupción por una llamada telefónica'],
      ['interruption', 'Recuperación tras una interrupción multimedia'],
    ],
  },
  {
    label: 'Sin conexión',
    cases: [
      ['download-one', 'Descarga de una pista'],
      ['download-many', 'Descarga de varias pistas'],
      ['download-all', 'Descarga de la colección completa'],
      ['flight', 'Reproducción en modo avión con la sesión abierta'],
      ['flight-cold', 'Apertura en frío en modo avión'],
      ['offline-locked', 'Cambios automáticos offline con la pantalla bloqueada'],
      ['offline-library', 'Búsqueda y navegación entre descargas'],
      ['offline-seek', 'Avance y retroceso en una pista descargada'],
      ['relaunch', 'Cierre y reapertura de la PWA'],
      ['restart', 'Persistencia de descargas tras reiniciar el dispositivo'],
      ['update', 'Actualización de la aplicación con descargas previas'],
      ['resume', 'Interrumpir y reanudar una descarga'],
      ['download-lock', 'Bloquear la pantalla durante una descarga'],
      ['quota', 'Almacenamiento insuficiente'],
    ],
  },
  {
    label: 'Conectividad y seguridad',
    cases: [
      ['vpn-external', 'Acceso mediante VPN desde una red externa'],
      ['vpn-mobile', 'Acceso mediante red móvil y VPN'],
      ['vpn-loss', 'Desconectar la VPN durante la reproducción'],
      ['vpn-recovery', 'Recuperar la VPN'],
      ['server-absent', 'Abrir sin acceso al servidor'],
      ['expired', 'Sesión caducada'],
      ['sign-out', 'Cerrar sesión y verificar el borrado local'],
      ['revoked', 'Sesión o permiso revocado'],
      ['device-denied', 'Contenido remoto desde un dispositivo no autorizado'],
    ],
  },
  {
    label: 'Rendimiento',
    cases: [
      ['startup', 'Apertura en frío y en caliente'],
      ['start-latency', 'Tiempo hasta comenzar la reproducción'],
      ['transition', 'Tiempo de transición entre pistas'],
      ['speed', 'Velocidad de descarga'],
      ['long-queue', 'Estabilidad con colas grandes'],
      ['storage-used', 'Almacenamiento utilizado'],
      ['100-files', 'Biblioteca de 100 descargas'],
      ['1000-files', 'Biblioteca de 1.000 descargas'],
      ['battery', 'Consumo aproximado de batería'],
      ['amperfy', 'Comparación con Amperfy en condiciones equivalentes'],
    ],
  },
] as const;

function observed(
  device: 'iPhone' | 'Mac',
  outcome: CheckResult['outcome'],
  notes: string,
): CheckResult {
  return { device, outcome, notes, mode: 'Sin registrar', version: '' };
}

const iphone = 'Primera prueba manual en desarrollo mediante túnel.';
const mac = 'Primera prueba manual en desarrollo local.';

export const firstManualResults: Readonly<Record<string, CheckResult>> = {
  'ios-open': observed('iPhone', 'passed', iphone),
  'ios-lock': observed('iPhone', 'passed', `${iphone} Duración prolongada pendiente.`),
  'ios-next': observed(
    'iPhone',
    'passed',
    `${iphone} Transición observada con la configuración inicial.`,
  ),
  'ios-island': observed('iPhone', 'passed', iphone),
  'ios-airpods': observed('iPhone', 'passed', `${iphone} Gestos y controles confirmados.`),
  'ios-lock-buttons': observed(
    'iPhone',
    'partial',
    `${iphone} El sistema mostró saltos de diez segundos en lugar de anterior y siguiente. Revalidación pendiente.`,
  ),
  'ios-offline': observed(
    'iPhone',
    'pending',
    'La pérdida de acceso al túnel no permitió verificar el origen del audio ni la reapertura.',
  ),
  'mac-open': observed('Mac', 'passed', mac),
  'mac-next': observed('Mac', 'passed', mac),
  'mac-player': observed('Mac', 'passed', mac),
  'mac-keys': observed(
    'Mac',
    'failed',
    `${mac} Las teclas no actuaron sobre Música. Revalidación pendiente.`,
  ),
  'mac-boring-notch': observed(
    'Mac',
    'failed',
    `${mac} Integración no observada. Revalidación pendiente.`,
  ),
  'mac-offline': observed(
    'Mac',
    'pending',
    'Desconectar Internet dejó accesible el servidor local.',
  ),
};
