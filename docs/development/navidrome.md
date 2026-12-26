# Navidrome en DKturboOS

## Integración y cuentas

La navegación y el reproductor siguen en `/musica`. Next.js verifica la sesión y el permiso `app.music.access` en la página, en el catálogo, en cada escritura y en cada lectura de audio o carátula. El adaptador solo llama a operaciones concretas de Subsonic. Transmite el cuerpo original por streaming y mantiene `Range`, `If-Range`, `206`, `416`, los validadores y el MIME. Si cambia un validador durante una reanudación, pide el archivo completo. Si el servidor carece de un validador usable, un intento interrumpido empieza de nuevo. El reproductor intenta el original y ofrece MP3 si Chromium o Safari notifican un fallo de formato o decodificación con el servidor accesible. Las descargas conservan el original. [API de Navidrome](https://www.navidrome.org/docs/developers/subsonic-api/)

Cada persona necesita una cuenta **no administradora**, con acceso a su biblioteca y permiso de descarga. En la web administrativa de Navidrome, accesible mediante el túnel SSH ya existente, crea esas cuentas y copia el UUID de DKturboOS al archivo privado de asignación. Usa contraseñas distintas. La interfaz habitual mantiene el inicio de sesión de DKturboOS. El adaptador usa la autenticación Subsonic documentada por token y sal y lee el archivo en tiempo de ejecución. Las credenciales y los tokens viajan únicamente entre los servicios. [Autenticación Subsonic](https://www.navidrome.org/docs/developers/subsonic-api/#authentication)

| Variable                          | Uso                                                                                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `MUSIC_NAVIDROME_URL`             | URL del servidor musical. El Compose adicional usa `http://navidrome:4533` por defecto. Incluye la ruta base si la instancia la configura. |
| `MUSIC_NAVIDROME_USERS_FILE`      | Ruta que lee Next. El Compose adicional la fija en `/run/dkturbo/music-users.json`. En local apunta a un archivo de pruebas.               |
| `MUSIC_NAVIDROME_USERS_HOST_FILE` | Ruta absoluta al archivo privado del servidor. Compose lo monta en solo lectura en `web`.                                                  |

Formato del archivo, con valores de ejemplo.

```json
{
  "00000000-0000-4000-8000-000000000057": {
    "username": "usuario-musica",
    "password": "<contraseña exclusiva de Navidrome>"
  }
}
```

Guárdalo fuera del checkout con permisos `0600` y propiedad del usuario que deba administrar el archivo. Comprueba que el usuario efectivo de `web` puede leer el archivo montado. Los UUID se obtienen del listado autorizado de Familia. El adaptador rechaza asignaciones ausentes y nombres repetidos. Revoca la cuenta musical si deja de corresponderle acceso. Si rotas su contraseña, vuelve a montar el archivo recreando `web` para que Docker tome el nuevo archivo.

El catálogo usa paginación de 30 elementos. Subsonic devuelve algunas colecciones completas, como favoritos, listas y el contenido de una lista o álbum. En esos casos el adaptador entrega páginas al navegador. No hay réplica de catálogo en PostgreSQL. **Recientes** muestra álbumes reproducidos según la API documentada. Cada escucha se envía por `scrobble` al superar la mitad de la canción o cuatro minutos de audio reproducido, lo que ocurra antes. Las escuchas pendientes se guardan por cuenta y salen de la cola local con una toma atómica. Un envío cuyo resultado sea ambiguo se considera sin confirmar para evitar duplicados. La cola de Navidrome se guarda y recupera mediante controles explícitos. El reproductor sigue restaurando automáticamente la cola del dispositivo. [Scrobbling](https://www.navidrome.org/docs/developers/subsonic-api/#play-counts-and-scrobbling) · [Cola de OpenSubsonic](https://opensubsonic.github.io/docs/endpoints/saveplayqueue/)

Los archivos descargados siguen en IndexedDB bajo la política PWA vigente. Para reabrir el módulo hace falta verificar la sesión de DKturboOS. Una caída de Navidrome durante una sesión válida permite usar las descargas existentes. Si la cuenta musical se deniega explícitamente, el módulo bloquea el reproductor. Los archivos de la colección experimental y los de Navidrome tienen identificadores distintos. Para usar offline una pista de Navidrome, descárgala desde la biblioteca nueva.

## Red y configuración en DK-NODE-HOME-01

Usa el despliegue existente de Navidrome. En el servidor, comprueba los servicios del Compose y la versión ejecutada. Los siguientes comandos usan el servicio `navidrome`. Si `config --services` muestra otro nombre, aplica la modificación a ese servicio y conserva el alias `navidrome`.

```sh
cd /srv/navidrome
docker compose --env-file .env -f compose.yml config --services
docker compose --env-file .env -f compose.yml exec -T navidrome /app/navidrome --version
docker network inspect dkturbo-music >/dev/null 2>&1 ||
  docker network create --driver bridge --internal dkturbo-music
```

Haz copia del Compose actual con sus permisos y añade a su servicio Navidrome la red adicional. El bloque supone que el servicio usa la red implícita `default`. Si declara redes explícitas, conserva esas redes en lugar de añadir `default`.

```yaml
services:
  navidrome:
    networks:
      default: {}
      music_private:
        aliases:
          - navidrome

networks:
  music_private:
    external: true
    name: dkturbo-music
```

Conserva el puerto administrativo `127.0.0.1:4533:4533`, el digest y los montajes existentes. El proceso de Navidrome debe aceptar conexiones en la interfaz del contenedor. Si `ND_ADDRESS` confina el proceso a `127.0.0.1` **dentro del contenedor**, ajusta esa variable a `0.0.0.0` en su configuración privada. El binding publicado en el servidor continúa siendo loopback. Mantén las descargas habilitadas si las cuentas las usarán. El Compose adicional de DKturboOS incorpora solo `web` a la red privada.

```sh
docker compose --env-file .env -f compose.yml config --quiet
docker compose --env-file .env -f compose.yml up -d --no-deps navidrome
docker compose --env-file .env -f compose.yml port navidrome 4533
```

Define en `/srv/dkturbo-os/config/.env.production` la variable `MUSIC_NAVIDROME_USERS_HOST_FILE=/srv/dkturbo-os/config/navidrome-users.json`. Crea ese archivo fuera del repositorio con las cuentas. En el despliegue posterior, comprueba en **Música → Ajustes** la versión devuelta por `ping`. Con una sesión autorizada, `GET /api/music/library?view=capabilities` consulta las extensiones declaradas por la instancia. Después valida catálogo, carátulas, una descarga, un seek y una reanudación con los cuatro archivos presentes. En esta fase las comprobaciones del servidor instalado quedan para esa activación.

## Publicación y despliegue

La rama local es `codex/navidrome`, creada desde la Música desplegada. Revisa y prepara únicamente los cambios de esta entrega. Ejecuta los pasos de publicación y producción después de autorizar ambos.

```sh
git switch codex/navidrome
git add -- 'apps/web/src/app/(app)/musica/page.tsx' apps/web/src/app/api/music \
  apps/web/src/apps/music docs/development/navidrome.md docs/architecture/musica.md \
  infra/compose/compose.music.yml
git diff --cached --check
git diff --cached --stat
git commit -m "feat(music): integrate Navidrome library"
git push -u origin codex/navidrome
git rev-parse HEAD
```

En el servidor usa el SHA aprobado de GitHub. Este cambio no añade migraciones SQL.

```sh
cd /srv/dkturbo-os/app
git status --short
git fetch --prune origin
git merge-base --is-ancestor "$MUSIC_APPROVED_REVISION" origin/codex/navidrome
MUSIC_PREVIOUS_RELEASE="$(git rev-parse HEAD)"
MUSIC_ROLLBACK_IMAGE="dkturbo-os:rollback-$(git rev-parse --short HEAD)"
docker image tag "$(docker inspect --format '{{.Image}}' dkturbo-api)" "$MUSIC_ROLLBACK_IMAGE"
git switch --detach "$MUSIC_APPROVED_REVISION"
docker compose --env-file /srv/dkturbo-os/config/.env.production \
  -f infra/compose/compose.prod.yml -f infra/compose/compose.music.yml config --quiet
docker compose --env-file /srv/dkturbo-os/config/.env.production \
  -f infra/compose/compose.prod.yml -f infra/compose/compose.music.yml build migrate
docker compose --env-file /srv/dkturbo-os/config/.env.production \
  -f infra/compose/compose.prod.yml -f infra/compose/compose.music.yml up -d --no-deps api worker web
docker compose --env-file /srv/dkturbo-os/config/.env.production \
  -f infra/compose/compose.prod.yml -f infra/compose/compose.music.yml ps
docker exec dkturbo-api node -e "fetch('http://127.0.0.1:3001/health/ready').then(r=>{if(!r.ok)process.exitCode=1;console.log(r.status)})"
```

Comprueba desde la VPN que `https://casa.alejandrolozano.es/login` responde y que `/api/music/status` sin sesión devuelve `401`. Con dos cuentas verifica que cada una recupera sus favoritos, listas y cola. Revisa que la red dedicada contenga solo Navidrome y `web`.

Para volver a la imagen anterior, utiliza el Compose base y la etiqueta que guardaste en la misma terminal. El almacenamiento de Navidrome queda disponible para retomar la integración.

```sh
docker image tag "$MUSIC_ROLLBACK_IMAGE" dkturbo-os:local
git switch --detach "$MUSIC_PREVIOUS_RELEASE"
docker compose --env-file /srv/dkturbo-os/config/.env.production \
  -f infra/compose/compose.prod.yml up -d --no-deps --force-recreate api worker web
docker exec dkturbo-api node -e "fetch('http://127.0.0.1:3001/health/ready').then(r=>{if(!r.ok)process.exitCode=1;console.log(r.status)})"
```

## Importar desde el Mac

- Comprueba en el servidor el espacio de los tres directorios con `df -h /srv/media/music/library /srv/media/music/inbox /srv/media/music/quarantine`. Ten en cuenta el espacio simultáneo de staging, biblioteca, copias e índices. Si los tres comparten el disco del sistema, fija un margen libre antes de transferir y limita el tamaño de cada lote.
- Crea un lote nuevo en el directorio de entrada mediante la cuenta SSH de importación aceptada por el servidor. Sustituye los nombres de ejemplo por los de tu configuración SSH del Mac y una ruta local.

  ```sh
  ssh DK-NODE-HOME-01 'mkdir -p /srv/media/music/inbox/lote-001'
  rsync -rt --partial-dir=.rsync-partial --progress '/ruta/en/el/mac/Album/' \
    DK-NODE-HOME-01:/srv/media/music/inbox/lote-001/
  rsync -rtnc --itemize-changes --exclude=.rsync-partial '/ruta/en/el/mac/Album/' \
    DK-NODE-HOME-01:/srv/media/music/inbox/lote-001/
  ```

- El último comando verifica qué archivos nuevos o diferentes quedan por sincronizar. Completa el lote, revisa etiquetas y reproduce una muestra. Lleva a cuarentena solo los nuevos archivos dudosos del lote. Organiza los aprobados como `Artista del álbum/Álbum/01 - Canción.ext`. Para varios discos conserva número de disco y pista. Etiqueta artista, artista de álbum, álbum, título, número de pista, disco y género. Navidrome agrupa fundamentalmente por las etiquetas. [Guía de etiquetas](https://www.navidrome.org/docs/usage/library/tagging-guidelines/)
- Empieza por MP3, AAC/M4A y FLAC, y prueba formatos adicionales de tu biblioteca con el decodificador de los dispositivos. Para importar un álbum sin publicarlo a mitad, copia el lote completo a un directorio temporal fuera de la raíz indexada del **mismo sistema de archivos** y renómbralo a su destino final desde el servidor. Comprueba el punto de montaje y que el destino no exista. Si no hay ubicación de staging en ese sistema de archivos, acuerda una ubicación excluida del índice antes de copiar a la biblioteca. Usa una cuenta de importación con permiso de escritura. El UID/GID del Navidrome existente necesita lectura de archivos y travesía de los directorios. Conserva el montaje en solo lectura.
- Activa el escaneo de biblioteca desde la interfaz de administración o deja que se ejecute según la configuración existente. Contrasta el tamaño del lote y una muestra en DKturboOS. Evita reorganizar entregas previas durante la primera importación. [Indexación de Navidrome](https://www.navidrome.org/docs/usage/configuration/options/)
- Haz copia de la biblioteca y de los datos de Navidrome mediante su procedimiento de backup, de forma consistente para su SQLite. Guarda el Compose, su configuración externa y el mapa privado de cuentas en una copia de acceso restringido. Prueba la restauración en una instancia aislada y compara favoritos y listas. Para ampliar el disco más adelante, copia y verifica los datos y monta el nuevo almacenamiento bajo las mismas rutas `library`, `inbox` y `quarantine`. Mantén propietarios y ACL del servidor. [Backup de Navidrome](https://www.navidrome.org/docs/usage/admin/automated-backup/)

## Desarrollo y comprobaciones

Para desarrollar con la colección experimental, arranca el Compose base y omite la URL de Navidrome. Para probar el proveedor, asigna `MUSIC_NAVIDROME_URL` y `MUSIC_NAVIDROME_USERS_FILE` al proceso web con una instancia local o un servidor de prueba y usa identidades de prueba. Sigue el [arranque local de Música](musica.md) para el control plane de DKturboOS.

- Navidrome 0.65.0 aislado con una cuenta ordinaria y las cuatro pistas sintéticas. Se comprobaron `ping`, extensiones, catálogo, rangos de streaming y descarga, favoritos, listas, cola, `scrobble` y una pista FLAC convertida a MP3 a petición. Favoritos, listas y cola seguían disponibles tras reiniciar el contenedor.
- Chromium local con ambos backends simulados. Pasaron la transición automática, el envío de una escucha, las listas y favoritos, la cola, la descarga por rango, la persistencia tras recargar, la reproducción local ante caída de Navidrome y el aislamiento entre cuentas.
- Pasaron 482 pruebas unitarias y de integración del workspace, 16 de Música, el chequeo de tipos, la compilación, la construcción de Docker y la validación del Compose. El lint de Web pasó. El lint global sigue mostrando tres usos de `any` preexistentes en el test de copia de semanas de Nutrición.
- La versión del servidor instalado, su configuración de red y sus pruebas de extremo a extremo desde Apple quedan para el despliegue autorizado.
