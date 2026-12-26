# DKTURBO OS Radio · entrega de la primera versión

## Auditoría inicial

La revisión partió de `codex/musica-proveedores`, con el árbol limpio en `0d90d34`. Se revisaron las entradas versionadas, los paquetes y sus scripts, la autorización, los manifiestos, Next.js y Fastify, las migraciones, las suites, los Dockerfiles, Compose y Caddy. El checkout y sus directorios de proyecto superiores no tenían un `AGENTS.md` aplicable. La arquitectura existente combina Node 24, pnpm 11 y Turbo con Next.js App Router, Fastify, Better Auth, Kysely y PostgreSQL. Entrenamientos y Nutrición aportan ejemplos de persistencia y acceso por usuario.

Música ya integra el manifiesto de inicio, el permiso de aplicación, el layout autenticado y los componentes visuales. Su reproducción usa su propia capa de biblioteca y su importador se comunica mediante un socket privado. Radio reutiliza el registro de inicio, Familia, Better Auth, los tokens, la navegación y el Fastify existente. Su persistencia usa el mismo pool de PostgreSQL del control plane. La construcción incorpora el subpath `@dkturbo/contracts/radio` para que Next consuma el contrato sin cargar el índice general del paquete, que usa reexportaciones con extensiones de Node.

## Funcionalidades entregadas

| Área | Flujo disponible |
| --- | --- |
| Operaciones | Inventario, estados observados, servicios, sesiones de recepción, última actividad registrada, mapa, uso y cuota por cuenta. El indicador de sincronización refleja la disponibilidad del almacenamiento central. |
| Dispositivos | Inventario editable de radios, receptores, interfaces, antenas y sensores. Capacidad RX/TX declarada, conectividad, firmware, limitaciones y configuración de referencia. El adaptador puede reportar los estados detectado, conectado y operativo. Sin telemetría reciente, el equipo figura como configurado. |
| Espectro | Demostración explícita. FFT IQ de 512 bins con ventana Hann, waterfall de 80 filas, sintonía virtual, ancho de banda, zoom, ganancia, semilla, marcador, lectura relativa, comparación de trazas y captura persistente con sus parámetros y procedencia. Las frecuencias favoritas del catálogo sirven como preajustes. |
| Recepción y catálogo | Reproducción local mediante el control nativo del navegador para grabaciones propias o autorizadas. Catálogo editable de frecuencias, bandas, modos, atribuciones y planes con procedencia. El acceso al CNAF y a los planes de IARU aparece por separado. [CNAF en el BOE](https://boe.es/buscar/act.php?id=BOE-A-2026-15661) · [Planes de bandas IARU Región 1](https://www.iaru-r1.org/on-the-air/band-plans/) |
| Laboratorio | AM, FM, ASK, FSK, BPSK, QPSK, 16-QAM y Chirp. Opción de ruido reproducible, representación UTF‑8, demodulación, tasa de errores, CRC‑8, constelaciones compatibles y comparación analógica. Análisis local de señales CSV propias y exportación de las muestras calculadas. |
| Archivo | Observaciones editables, notas, origen, fecha, frecuencia, potencia relativa, receptor, antena, coordenadas, etiquetas, confianza y consulta histórica de FFT. Búsqueda, filtro por procedencia y exportación JSON por página. |
| Mapas | Mapa vectorial con paneo, zoom, cuadrícula, coordenadas, capas de puntos, rutas, recorridos y observaciones. Las categorías y notas son editables. Importación y exportación de GPX 1.1 y GeoJSON con coordenadas WGS 84, elevaciones y fechas cuando están disponibles. Base local Natural Earth Land 1:110m, versión 4.1.0, convertida de SHP a anillos WGS 84 y redondeada a tres decimales. [Natural Earth](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/) · [Condiciones](https://www.naturalearthdata.com/about/terms-of-use/) · [GPX](https://www.topografix.com/GPX/1/1/) · [GeoJSON](https://www.rfc-editor.org/rfc/rfc7946) |
| Radioafición | QSO con indicativo, fecha UTC, frecuencia, banda, modo y submodo, potencia, localización, antena y distancias aproximadas entre centros Maidenhead. Importación y exportación ADI para los campos admitidos. Usa JSON para conservar texto Unicode completo al exportar. [ADIF 3.1.8](https://adif.org/318/ADIF_318.htm) |
| Integraciones | Estados explícitos para AIR, SPACE y Comunicaciones. Las pantallas identifican qué fuente falta en cada caso. |

La cuenta con el permiso `app.radio.access` accede a sus propios datos. El propietario puede conceder o retirar ese permiso en Familia y su rol también pasa por el aislamiento de registros por cuenta. Cada petición valida sesión y permiso. Las importaciones pasan por validación y confirmación y se escriben en una transacción. Los orígenes manual, importado, externo, sintético y educativo se muestran por separado. La procedencia de recepción propia queda reservada al futuro flujo de hardware. Una FFT archivada conserva la etiqueta del generador, la fecha y los parámetros originales.

## Servicios, almacenamiento y despliegue

- `RadioEngine` acepta implementaciones del puerto `RadioReceiverAdapter` por composición. Define vinculación con el inventario, estado de salud y recepción de tramas con frecuencia, tamaño de ventana, tiempo y unidad. Un adaptador futuro se vinculará en el host a un dispositivo autorizado y ofrecerá estado en memoria. La interfaz web consume Fastify. Esta versión arranca con la lista de adaptadores vacía y la transmisión deshabilitada.
- API JSON en `/api/radio` en Fastify y `/api/control-plane/radio` a través de Next. `GET /overview` y `/settings` consultan estado y ajustes. `PATCH /settings` actualiza de forma atómica el instrumento elegido. `/records` lista por tipo, cursor, procedencia y texto y admite altas, ediciones y bajas. `POST /imports` acepta lotes validados. Las respuestas autenticadas usan `private, no-store`. El cliente de baja potencia puede usar listas pequeñas sin descargar gráficos ni el mapa.
- PostgreSQL guarda los registros en `radio.records` y los ajustes en `radio.preferences`. La migración `20260928T180000_radio_create_workspace` es aditiva. La reversión elimina las dos tablas de Radio y requiere exportar o respaldar sus datos antes de ejecutarla sobre una instalación en uso.
- Los valores de operación iniciales son 8 MiB lógicos y 2.000 registros por cuenta, de los que 100 como máximo pueden entrar en un lote. La subida tiene un límite de 1 MiB. `RADIO_STORAGE_LIMIT_BYTES` acepta de 1 KiB a 64 MiB. `RADIO_CAPTURE_RETENTION_DAYS` acepta de 1 a 365 días, con 30 por defecto. Las FFT vencidas se ocultan al leer y se retiran físicamente en la siguiente escritura de registros de esa cuenta. Los metadatos de la observación siguen disponibles. Compose expone las dos variables nuevas dentro de la API existente.
- El laboratorio y el espectro se calculan en el navegador. El espectro activo actualiza a 8 tramas/s, conserva unos diez segundos de waterfall, desplaza la imagen una fila por trama y pausa el proceso al ocultar la pestaña. En Apple Silicon, el generador y la FFT tardaron **0,21 ms por trama** de media en 3.000 iteraciones de Node, sin incluir pintura ni interacción. El mapa base pesa 86.062 bytes en disco y unos 33 KiB con gzip. En el servidor la simulación genera cero peticiones de actualización. El uso mostrado excluye índices y sobrecarga física de PostgreSQL. Queda por medir el consumo bajo carga real en DK-NODE-HOME-01.
- Se reutilizan las dependencias, la imagen de aplicación, Caddy y PostgreSQL. Los cambios de Compose se comprobaron con `docker compose config --quiet`. Las verificaciones de datos se hicieron en instancias locales desechables.

## Verificación

| Comprobación | Resultado |
| --- | --- |
| Compilación y tipado | `pnpm build` y `pnpm typecheck` completados para los ocho paquetes. |
| Lint | ESLint completado en el código nuevo y modificado. El comando global señala tres usos de `any` en el test existente `packages/nutrition/src/application/copy-nutrition-week.test.ts`. |
| Backend y persistencia | 482 pruebas Vitest del workspace aprobadas con PostgreSQL 18 temporal. Cobertura de autorización, aislamiento, concesión y revocación en Familia, paginación, transacciones, ajustes concurrentes, cuota y expiración. |
| Migraciones | Cadena completa aplicada desde cero. Reversión y reaplicación de Radio verificadas en otra base desechable y lectura posterior de Identidad comprobada. |
| Navegador | Chrome a 1440 × 980 y 390 × 844. Inicio de sesión, acceso desde Inicio, navegación, ausencia de hardware, creación de dispositivo y frecuencia, simulación, pausa real del waterfall, captura y reapertura tras recargar, GPX, ADIF y acceso a Música. |
| Música | Pruebas web de Música incluidas en Vitest. Las 11 pruebas Python de incorporación pasaron con la imagen local existente, sin red y con fixtures montados en modo de solo lectura. |

## Archivos

- Pantalla, navegación, estilos, instrumentos, gestión de registros e intercambio de archivos en `apps/web/src/app/(app)/radio/` y `apps/web/src/apps/radio/`. Base cartográfica en `apps/web/public/radio/`.
- Entrada del módulo y permiso visible en `apps/web/src/apps/registry.ts` y `apps/web/src/app/(app)/familia/person-permissions.tsx`.
- Esquemas y tipos en `packages/contracts/src/radio.ts`, exportaciones en `packages/contracts/package.json` y `packages/contracts/src/index.ts`, y compatibilidad con Familia en `packages/contracts/src/family.ts`.
- Servicio, repositorio y rutas en `packages/control-plane/src/modules/radio/`. Composición, autorización y pruebas en `packages/control-plane/src/transport/http/`, tipos SQL en `packages/control-plane/src/infrastructure/postgres/database.ts` y puerto público en `packages/control-plane/src/index.ts`.
- Migración en `migrations/20260928T180000_radio_create_workspace.ts`. Variables en `.env.example` e `infra/compose/compose.prod.yml`.

## Alcance pendiente y siguiente fase

- Primera integración de recepción. Un RTL‑SDR compatible y una antena apropiada permiten validar detección, conexión, streaming con contrapresión, desaparición del dispositivo y cancelación. Con un SDR de uso general conviene validar primero el espectro en el host habitual y medir CPU, memoria y tráfico. El Baofeng puede seguir utilizándose para registrar QSO manualmente.
- AIR requiere una cadena de recepción ADS‑B propia y un adaptador de datos para dump1090. SPACE requiere catálogo con TLE vigentes, propagación orbital y cálculo de pases, más hardware compatible para telemetría o imágenes. Comunicaciones necesita nodos o fuentes propias compatibles con APRS, LoRa o Meshtastic y persistencia de colas.
- Grabación y reproducción IQ en disco, escaneo programado, detección automática, decodificadores, adjuntos, mapas de cobertura, propagación y sincronización sin conexión quedan para próximas fases. El mapa base local y los formatos abiertos dejan preparada la exportación de datos cartográficos. Los paquetes cartográficos de alta resolución y el funcionamiento completo offline requieren un visor y una política de almacenamiento propios.
- La primera extensión del laboratorio puede ampliar muestreo y espectrogramas, sincronización de símbolos, FEC y análisis de capturas propias. Las medidas actuales son relativas a una referencia virtual. El acceso físico, la coexistencia con otros servicios en HOME-01 y Safari en un iPhone real están pendientes de verificación.
