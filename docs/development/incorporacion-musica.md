# Incorporación musical y publicación

La rama `codex/musica-proveedores` parte de `4b810e0`. Reutiliza [Navidrome](navidrome.md) y los tres archivos Compose existentes. Una instalación con Incorporar activo no necesita nuevas variables, servicios ni migraciones de PostgreSQL. El worker amplía su índice SQLite al iniciar.

## Uso

En **Familia → Música** concede acceso y la capacidad **Incorporar música** únicamente a quienes deban publicar en la biblioteca compartida. El propietario conserva el acceso implícito. Cada cuenta necesita su asignación individual de Navidrome. Cada solicitud de incorporación comprueba sesión, identidad, ambos permisos y asignación. Los trabajos ya aceptados sobreviven al cierre de sesión. Para detenerlos usa Cancelar antes de revocar el permiso o detén el worker durante una intervención.

- **Incorporar → Subir archivos** admite varios archivos propios MP3, FLAC, M4A, Ogg Vorbis, Opus, WAV PCM de 16 o 24 bits o MP4 con AAC o ALAC. Hay que mantener el dispositivo conectado hasta que termine la transferencia de cada original. El servidor continúa de forma autónoma. Los archivos sin artista, álbum o título se revisan desde Actividad.
- **Incorporar** reconoce enlaces HTTPS de Internet Archive (details, download, playlist de un ítem de audio) y Wikimedia Commons (wiki/File:). También puedes buscar por texto. Comprueba los resultados, selecciona pistas o pulsa **Añadir disponibles** para el conjunto mostrado. Se admiten archivos públicos verificables con CC0 o marca de dominio público, hasta 256 MiB por pista. La licencia declarada por el proveedor no garantiza la titularidad. Revisa los derechos de la obra y la grabación. Se aprovechan las portadas incluidas y los JPEG originales disponibles del ítem.
- **MusicBrainz** permite buscar artista, abrir ediciones y comprobar las pistas. Acepta enlaces de artista, grupo de ediciones y edición. **Vincular** aplica los datos de una pista al archivo que elijas. También puedes buscar en las fuentes abiertas. Un vídeo público de YouTube aporta título y canal si admite oEmbed. Vincula [tu exportación de Studio](https://support.google.com/youtube/answer/56100). No se descarga audio de YouTube.
- **Catálogo privado configurado** consulta el catálogo autorizado de esa cuenta. Pulsa un artista para seleccionar álbumes completos o añadir toda su discografía pendiente. Pulsa el álbum o el nombre de la lista para incorporar sus archivos. La selección de canciones se mantiene entre páginas. Las fichas sin archivo quedan excluidas. Una lista de origen agrupa archivos para adquirirlos. La creación de listas personales en Navidrome es independiente.
- **Actividad** permite priorizar tareas en espera, cancelar, revisar etiquetas y reintentar. «Publicada» confirma el archivo en disco. El watcher de Navidrome actualiza el índice y Buscar abre una consulta nueva. Si no aparece, revisa el escaneo antes de repetir una importación.
- **Biblioteca** admite selección múltiple, añadir a varias listas, reordenar con el asa o indicar una posición, eliminar duplicados y descargar una colección. La acción de una colección completa admite hasta 5000 pistas. Las acciones de Canciones y búsquedas se aplican a la página o selección. El motor local mantiene una entrada por ID y sincroniza hasta 500 IDs con la cola de Navidrome. Recientes muestra álbumes. Las letras proceden únicamente de la instancia privada. Siguen vigentes las [condiciones de acceso offline](../architecture/musica.md).

## Comprobación y preparación del servidor

La consulta de solo lectura a DK-NODE-HOME-01 encontró 1418 MP3, 4 M4A y 1 FLAC, 5 662 118 261 bytes en total y cero archivos vacíos. Tanto inbox como quarantine estaban vacíos. La biblioteca estaba montada en solo lectura en Navidrome y figuraban escaneos completados. Falta el inventario original para certificar integridad y exhaustividad. Los tres directorios estaban en la raíz ext4 con 327 GiB libres. No se ha movido la colección.

Después de autorizar el despliegue, haz un backup consistente de la biblioteca, la configuración privada y los datos de Navidrome. Para comprobar un lote previo con la copia original, usa el rsync en modo simulación de la guía de Navidrome. Comprueba destino, espacio y propietarios de nuevo.

```sh
ssh dkhome
cd /srv/dkturbo-os/app
git status --short
for dir in /srv/media/music /srv/media/music/library /srv/media/music/inbox /srv/media/music/quarantine
do
  findmnt -T "$dir"
  stat -c '%n %d %u %g %a' "$dir"
  df -h "$dir"
done
docker inspect -f '{{range .Mounts}}{{println .Destination .RW}}{{end}}' navidrome
docker logs --tail 200 navidrome 2>&1 | grep -Ei 'Watcher|Scan completed'
```

La primera activación en el disco actual es una decisión explícita de operación. Si se espera un disco dedicado, detente hasta verificar su montaje. Conserva los permisos observados de library (1000:987, 2750), inbox y quarantine (1000:1000, 2700). El worker abre los tres en el mismo sistema de archivos. Navidrome continúa con lectura por grupo 987. No hagas un chown recursivo.

Crea el marcador **solo la primera vez en el volumen verificado**. No lo generes automáticamente al arrancar. Si existe, comprueba el identificador guardado en configuración. No generes otro en el directorio vacío que aparecería al desmontar el almacenamiento.

```sh
test ! -e /srv/media/music/.dk-volume &&
  (umask 022; set -C; cat /proc/sys/kernel/random/uuid > /srv/media/music/.dk-volume)
cat /srv/media/music/.dk-volume
```

Añade las siguientes variables a `/srv/dkturbo-os/config/.env.production`. Sustituye el marcador por el UUID que acabas de comprobar. Mantén las variables existentes de Navidrome y el mapa privado de cuentas.

```dotenv
MUSIC_VOLUME_ID=<UUID del marcador verificado>
MUSIC_UID=1000
MUSIC_GID=987
MUSIC_RESERVE_GIB=50
MUSIC_SOURCE_HOSTS=
```

El directorio padre se monta en el worker de una sola vez. Un montaje por carpeta puede impedir la publicación por enlace duro. Para ampliar capacidad, detén el worker, copia y verifica los tres directorios y el marcador, y monta el nuevo sistema de archivos bajo la misma raíz. Recrea también Navidrome para que observe el montaje actualizado. No distribuyas un lote entre sistemas de archivos. [Montajes de Docker](https://docs.docker.com/engine/storage/bind-mounts/)

## Catálogos de fuentes

Las subidas y las fuentes integradas funcionan sin catálogo. El archivo opcional `/srv/media/music/sources.jsonl` es un inventario del operador privado, con un objeto JSON por línea. El worker lo relee al arrancar y cada 15 minutos si cambia. Las entradas inválidas desactivan la fuente y dejan disponibles las subidas. No introduzcas secretos, parámetros de acceso ni rutas externas al área de fuentes. Ejemplos de estructura con valores que hay que sustituir.

```jsonl
{"account":"UUID-DK","tags":{"artist":"Artista","album":"Disco","title":"Solo ficha"}}
{"account":"UUID-DK","file":"Disco/01.flac","size":1234567,"sha256":"<64 caracteres hexadecimales>","license":"own","playlist":"Viaje","tags":{"artist":"Artista","album":"Disco","title":"Pista","discnumber":"1","tracknumber":"1"}}
{"account":"UUID-DK","url":"https://audio.example.org/obra.flac","size":1234567,"sha256":"<64 caracteres hexadecimales>","license":"public-domain","tags":{"artist":"Artista","album":"Disco","title":"Obra"}}
```

Para generar las entradas de archivos propios, coloca originales etiquetados en `/srv/media/music/inbox/sources/UUID-DK/` y, opcionalmente, un `cover.jpg` por carpeta. Con la imagen construida sustituye el UUID y ejecuta lo siguiente. El comando produce un candidato fuera de la biblioteca. Revisa las entradas y combina con las de otras cuentas antes de publicar el inventario mediante un cambio de nombre en el mismo volumen. No sobrescribas un catálogo previo por accidente.

```sh
cd /srv/media/music
ACCOUNT='UUID-DK'
umask 077
CANDIDATE="$(mktemp /srv/media/music/sources.XXXXXX)"
docker run --rm --network none --user 1000:987 \
  --mount type=bind,source=/srv/media/music,target=/media/music,readonly \
  dkturbo-music-worker:local python3 -B /app/apps/worker/music/catalogue.py \
  "$ACCOUNT" --playlist Viaje > "$CANDIDATE"
wc -l "$CANDIDATE"
# Tras revisar el primer candidato con la cuenta del UID 1000
test -s "$CANDIDATE" && test ! -e sources.jsonl && mv -n "$CANDIDATE" sources.jsonl
```

Para fuentes remotas de este catálogo privado, verifica por separado derechos de grabación, obra, portada y autorización de descarga. Solo se admiten objetos HTTPS públicos CC0 o de dominio público, con hosts exactos separados por comas en `MUSIC_SOURCE_HOSTS`, sin puertos, parámetros, redirecciones ni cookies. Los enlaces pegados se comparan con el inventario. Se comprueba IPv4 pública y el cliente TLS usa la dirección comprobada con el nombre original. El operador suministra tamaño y SHA-256 independientes. Un objeto `cover` opcional admite `file` o `url`, `size` y `sha256` para un JPEG de hasta 4 MiB. [Prevención de SSRF de OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)

## GitHub y Docker

Ejecuta estos pasos únicamente después de autorizar publicación y despliegue. En el Mac revisa el diff completo, incluidos los ficheros nuevos.

```sh
git switch codex/musica-proveedores
git status --short
git add -- apps/web/src/app/api/music/imports/route.ts apps/web/src/apps/music/{imports,source-browser}.tsx \
  apps/worker/music/{discovery,jobs,media,server,test_jobs}.py \
  docs/architecture/musica.md docs/development/incorporacion-musica.md
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "feat(music): preview and queue authorized sources from Incorporar"
git push -u origin codex/musica-proveedores
git rev-parse HEAD
```

En el servidor usa Bash y el SHA completo revisado en GitHub. Guarda el estado de rollback en un archivo privado cuyo nombre imprime el comando. El orden de construcción es importante porque la imagen del worker deriva de la de la aplicación.

```bash
set -euo pipefail
cd /srv/dkturbo-os/app
test -z "$(git status --porcelain)"
git fetch origin codex/musica-proveedores
APPROVED='<SHA completo aprobado>'
test "$(git rev-parse FETCH_HEAD)" = "$APPROVED"
PREVIOUS="$(git rev-parse HEAD)"
git merge-base --is-ancestor "$PREVIOUS" "$APPROVED"
WORKER_ROLLBACK="dkturbo-music-worker:pre-sources-$(git rev-parse --short HEAD)"
docker image tag "$(docker inspect -f '{{.Image}}' dkturbo-worker)" "$WORKER_ROLLBACK"
ROLLBACK="dkturbo-os:pre-sources-$(git rev-parse --short HEAD)"
docker image tag "$(docker inspect -f '{{.Image}}' dkturbo-web)" "$ROLLBACK"
umask 077
SAVE="$(mktemp /srv/dkturbo-os/config/rollback-music.XXXXXX)"
printf 'PREVIOUS=%q\nROLLBACK=%q\nWORKER_ROLLBACK=%q\n' "$PREVIOUS" "$ROLLBACK" "$WORKER_ROLLBACK" > "$SAVE"
echo "$SAVE"
git switch --detach "$APPROVED"
compose_music() {
  docker compose --env-file /srv/dkturbo-os/config/.env.production \
    -f infra/compose/compose.prod.yml -f infra/compose/compose.music.yml \
    -f infra/compose/compose.imports.yml "$@"
}
compose_music config --quiet
compose_music build migrate
compose_music build worker
compose_music up -d --no-deps --no-build worker web
compose_music ps
docker logs --tail 20 dkturbo-worker
docker exec dkturbo-api node -e "fetch('http://127.0.0.1:3001/health/ready').then(r=>{if(!r.ok)process.exitCode=1; console.log(r.status)})"
docker exec dkturbo-web node -e "if(!require('node:fs').statSync('/run/dk-music/jobs.sock').isSocket())process.exitCode=1"
```

Desde la VPN, verifica Inicio, biblioteca, listas y descargas con dos cuentas. Comprueba que una cuenta sin la capacidad de incorporación recibe 403 en POST a `/api/music/imports`. Con una cuenta autorizada prueba un archivo propio, espera al watcher y comprueba reproducción, descarga y reanudación. El primer índice recorre la biblioteca para calcular hashes. Las tareas esperan a que termine.

## Rollback a la versión previa de Incorporar

Antes de volver, termina o cancela las tareas de proveedores, WAV y MP4. El worker anterior desconoce esos trabajos.

En Bash, indica el archivo mostrado anteriormente. Conserva los datos de Navidrome, la cola y la biblioteca. Los archivos publicados continúan disponibles. El rollback del código no borra archivos ni cambia el índice musical.

```bash
set -euo pipefail
cd /srv/dkturbo-os/app
source /srv/dkturbo-os/config/rollback-music.XXXXXX
docker compose --env-file /srv/dkturbo-os/config/.env.production \
  -f infra/compose/compose.prod.yml -f infra/compose/compose.music.yml \
  -f infra/compose/compose.imports.yml stop worker
git switch --detach "$PREVIOUS"
docker image tag "$ROLLBACK" dkturbo-os:local
docker image tag "$WORKER_ROLLBACK" dkturbo-music-worker:local
docker compose --env-file /srv/dkturbo-os/config/.env.production \
  -f infra/compose/compose.prod.yml -f infra/compose/compose.music.yml \
  -f infra/compose/compose.imports.yml up -d --no-build --no-deps --force-recreate worker web
docker exec dkturbo-api node -e "fetch('http://127.0.0.1:3001/health/ready').then(r=>{if(!r.ok)process.exitCode=1; console.log(r.status)})"
```

## Validación local de la versión base 4b810e0

En la versión base se ejecutaron 486 pruebas del monorepo, incluidas las integraciones con PostgreSQL, y ocho del importador. Pasaron la compilación, tipos, lint de los paquetes modificados y la construcción local de las imágenes de aplicación e importación. El lint global sigue fallando por tres usos previos de `any` en `packages/nutrition/src/application/copy-nutrition-week.test.ts`.

Para repetir las pruebas tras crear y migrar una base **exclusiva de pruebas** en el puerto 5433, usa la URL de prueba del repositorio. La imagen de importación se construye con los dos comandos de build de la sección anterior. En local puedes sustituirlos por los comandos de construcción que siguen.

```sh
export DATABASE_URL=postgresql://dkturbo:dkturbo_test@127.0.0.1:5433/dkturbo_test
pnpm exec turbo run test --env-mode=loose --force --concurrency=1
pnpm --filter @dkturbo/nutrition --filter @dkturbo/training --workspace-concurrency=1 test:integration
pnpm typecheck
pnpm --filter @dkturbo/web --filter @dkturbo/worker --filter @dkturbo/control-plane --filter @dkturbo/contracts lint
pnpm build
docker build -t dkturbo-os:music-import-test --build-arg DKTURBO_API_URL=http://api:3001 .
sed 's/FROM dkturbo-os:local/FROM dkturbo-os:music-import-test/' infra/compose/Dockerfile.music-worker |
  docker build -f - -t dkturbo-music-worker:import-test .
docker run --rm --network none -v "$PWD/apps/web/src/apps/music/fixtures:/fixtures:ro" \
  -w /app/apps/worker/music dkturbo-music-worker:import-test python3 -B -m unittest -v
```

- Chrome con datos simulados y audio sintético, en 1400 × 920 y 390 × 844. Se revisaron 18 vistas en cada tamaño, incluidas las variantes oscuras de Inicio y Ajustes. Se probaron transición, cola, favoritos, listas, descargas y reproducción local después de recargar con Navidrome inaccesible y el control de acceso disponible.
- Navidrome local 0.65.0 con cuenta de prueba. Se comprobaron reordenación, inserción, duplicados, búsqueda y eliminación de listas. En otra instancia sin red se comprobó el primer escaneo de un MP3 y la incorporación automática de un FLAC por el watcher.
- Next de producción con sesiones simuladas, socket Unix e importador reales. Se probó subida, revisión, publicación y lectura del resultado con UID 997 y GID 987. Las pruebas sin red cubren dos consumidores, reinicio, errores, duplicados, aislamiento, manifest de álbumes y listas, digest, redirecciones y destinos no válidos.
- En el índice local se probaron 500 consultas sobre 100 000 entradas sintéticas. Esta medición no evalúa el coste de leer una fonoteca real de ese tamaño. Quedan fuera de la validación la red externa real, un catálogo de terceros, el servidor de producción, dispositivos físicos y la comprobación de extremo a extremo de carátulas externas y letras.
