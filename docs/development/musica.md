# Ejecutar y validar Música

## Desarrollo local

Usa las versiones indicadas en `.node-version` y `package.json`. Mantén las variables y contraseñas de desarrollo en `.env.local`, fuera de Git. La API de desarrollo y `pnpm db:migrate` leen ese archivo.

```sh
pnpm install --frozen-lockfile
docker compose -f infra/compose/compose.dev.yml up -d --wait postgres
pnpm db:migrate
```

Para el PostgreSQL de desarrollo de Compose, `DATABASE_URL` es `postgresql://dkturbo:dkturbo_dev@127.0.0.1:5432/dkturbo`. Configura `BETTER_AUTH_BASE_URL` con `http://127.0.0.1:3000`. Los orígenes locales son de confianza por defecto. Si estableces `BETTER_AUTH_TRUSTED_ORIGINS`, incluye esa misma URL. Define un secreto local de al menos 32 caracteres y los valores `BOOTSTRAP_OWNER_ID`, `BOOTSTRAP_OWNER_NAME` y `BOOTSTRAP_OWNER_EMAIL`. Para crear por primera vez la cuenta del propietario, añade `BOOTSTRAP_OWNER_PASSWORD` a `.env.local` y ejecuta lo siguiente desde la raíz.

```sh
node --env-file=.env.local --import tsx scripts/bootstrap-owner.ts
```

Arranca API y web en dos terminales para probar Música.

```sh
pnpm --filter @dkturbo/api dev
```

Deja la API ejecutándose. Antes de abrir Next, comprueba desde otra terminal que PostgreSQL y la API responden. La petición devuelve `200` si ambos están listos.

```sh
curl --fail http://127.0.0.1:3001/health/ready
```

```sh
pnpm --filter @dkturbo/web exec next dev --hostname 127.0.0.1 --port 3000
```

Abre [Música local](http://127.0.0.1:3000/musica) tras iniciar sesión. El propietario tiene acceso por defecto. Para otro usuario, activa Música en **Familia → Permisos**. Para reproducir con la compilación de producción, ejecuta `pnpm build` y `pnpm --filter @dkturbo/web exec next start --hostname 127.0.0.1 --port 3000` con la API disponible.

Si Next muestra `ECONNREFUSED 127.0.0.1:3001`, revisa la terminal de la API. Si esta muestra `ECONNREFUSED 127.0.0.1:5432` pese a que Compose informa `Healthy`, comprueba el puerto publicado. Un contenedor puede responder al chequeo interno y aun así carecer de acceso desde el Mac. Para recuperar el puerto, reinicia únicamente `postgres` y verifica que vuelva a aparecer `127.0.0.1:5432`.

```sh
docker compose -f infra/compose/compose.dev.yml restart postgres
docker compose -f infra/compose/compose.dev.yml up -d --wait postgres
docker compose -f infra/compose/compose.dev.yml port postgres 5432
```

## iPhone, iPad y Mac

La dirección HTTP en loopback sirve para pruebas en el mismo Mac. Desde iPhone o iPad se necesita HTTPS de confianza. Una IP privada accesible por HTTP no proporciona el contexto seguro para el Service Worker. [Contextos seguros](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts)

Hay dos opciones para acceder desde equipos Apple:

- **Desarrollo privado.** Usa una IP privada del Mac que ya sea accesible desde el dispositivo autorizado. Emite un certificado de desarrollo con esa IP en el SAN y usa una CA de desarrollo de confianza en el dispositivo. Mantén su clave fuera del repositorio. Arranca `pnpm --filter @dkturbo/web exec next dev --hostname "$MUSIC_PRIVATE_IP" --port 3000 --experimental-https --experimental-https-key "$MUSIC_TLS_KEY" --experimental-https-cert "$MUSIC_TLS_CERT"`. Ajusta únicamente las variables de Better Auth del entorno de desarrollo a `https://<IP-privada>:3000` y mantén la API en loopback. Este procedimiento no se ejecutó en un dispositivo Apple durante la implementación.
- **Ingreso privado existente.** Una vez aprobado el despliegue de la rama, usa la URL HTTPS habitual desde la VPN. Caddy ya tiene el certificado y el binding privado necesarios. No hace falta publicar otro servicio ni exponer puertos nuevos.

En Safari de iPhone o iPad, inicia sesión y abre `/musica`. Usa **Compartir → Añadir a pantalla de inicio** y activa **Abrir como app web** si aparece. Abre Música desde el icono. En Safari de macOS Sonoma 14 o posterior, usa **Archivo → Añadir al Dock**. Comprueba en Diagnóstico el modo de ejecución, el estado del Service Worker y el resultado real de solicitar persistencia. [Instalar en iPhone](https://support.apple.com/es-es/guide/iphone/iphea86e5236/ios) · [Instalar en Mac](https://support.apple.com/es-es/104996)

## Resultados de la primera prueba manual

| Dispositivo y entorno                             | Resultado comunicado                                                                                                                                                                                            |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iPhone mediante un túnel al entorno de desarrollo | Reproducción encendida y con pantalla bloqueada, transición automática, Isla Dinámica, AirPods y gestos funcionaron en la prueba inicial.                                                                       |
| Pantalla de bloqueo del iPhone                    | Parcial. El sistema mostró saltos de diez segundos en lugar de los botones de pista anterior y siguiente. Pendiente tras la corrección.                                                                         |
| Mac en el entorno de desarrollo local             | Reproducción, transición automática y controles internos funcionaron. Las teclas multimedia y Boring Notch no respondieron en la prueba inicial. Pendientes tras la corrección.                                 |
| Sin conexión en ambos dispositivos                | Pendiente. Desconectar Internet dejó disponible el servidor loopback del Mac. La pérdida del túnel en iPhone no confirmó si el Service Worker controlaba la página ni si la reproducción dependía del servidor. |

Las observaciones de esta tabla están incluidas en el checklist y en el JSON del laboratorio. La versión de los sistemas y el modo de ejecución de esas pruebas quedan sin registrar porque no se comunicaron.

## Validación manual en el dominio definitivo

Registra modelo, versión, modo y resultado en **Música → Validación**. Usa una sesión recién verificada para las pruebas largas. Guarda observaciones y exporta el JSON desde **Diagnóstico** antes de cerrar sesión, porque el cierre borra los resultados locales del laboratorio.

1. **iPhone con red.** Prueba Wi-Fi con VPN y datos móviles con VPN desde Safari y, después, desde el icono instalado. En una cola repetida, empieza por Pulso y bloquea antes del cambio a Órbita. Comprueba los botones anterior y siguiente, AirPods, Isla Dinámica y una llamada. Repite durante dos horas con la pantalla bloqueada.
2. **iPhone sin red.** Descarga la colección, verifica los archivos desde Diagnóstico y deja Música abierta. Activa modo avión y desactiva Wi-Fi si sigue activo. Comprueba que falla **Comprobar servidor**, que la fuente indica **Archivo local** y que funcionan tanto la barra como el cambio automático con pantalla bloqueada. Cierra y reabre en modo avión, y repite tras reiniciar. En frío se espera la pantalla que pide verificar la sesión. Reconecta VPN y comprueba que las descargas siguen disponibles. Prueba también a quitar y restaurar solo la VPN manteniendo la red.
3. **Mac.** En Safari y en la app web instalada, verifica reproducción, transición, F7/F8/F9, auriculares y título, artista, álbum y carátula en **Centro de control → En reproducción**. Pausa otras fuentes en reproducción para identificar a qué app llegan las teclas. Después comprueba Boring Notch y anota su fuente de medios y versión. Contrasta los botones con el registro de **Acciones multimedia registradas** y los eventos **Media Session**. Para probar offline usa el dominio privado y quita la VPN, o deja la red activa y bloquea realmente el origen en un entorno de prueba. Desconectar Internet mientras el servidor sigue accesible por loopback no verifica funcionamiento offline. Prueba persistencia y reapertura con la política actual.
4. **Seguridad y regresiones.** Confirma el acceso desde un dispositivo autorizado y la denegación desde uno ajeno. Prueba sesión caducada, revocación del permiso, cierre de sesión y cambio de cuenta. Verifica que Entrenamientos y Nutrición siguen funcionando con red y que sus páginas autenticadas quedan fuera del modo offline.
5. **Descargas y rendimiento.** Interrumpe Horizonte para verificar la reanudación. Repite con pantalla bloqueada y con poco almacenamiento en un dispositivo de prueba. Registra tiempos y bytes para comparar apertura, transición y consumo con la misma red, dispositivo, volumen y estado de pantalla. Las pruebas de colas grandes requieren una colección ampliada.

Las latencias de transición miden desde el intento de iniciar la pista hasta el evento `playing`. Si iOS suspende JavaScript antes de entregar `ended`, el tiempo de silencio anterior puede quedar fuera de esa medida. Usa también observación directa.

## Validación técnica de esta revisión

- Compilación de producción y chequeo de tipos del workspace correctos. Pasaron 10 pruebas de Música y las suites de regresión e integración de API, Control Plane, Entrenamientos y Nutrición, con 476 pruebas en total. Se usó un PostgreSQL local aislado y migrado. La URL fija del Control Plane se redirigió mediante configuración temporal de Vitest.
- En Chromium se ejercitó una compilación de producción contra un proxy local. Se cerraron todas las conexiones del origen mientras `navigator.onLine` seguía en `true`. Se comprobó reproducción con un Blob de IndexedDB, búsqueda dentro del archivo, salto de una pista descargada a otra y cero peticiones de audio al servidor durante la reproducción offline. Se verificaron la recuperación pública en frío y ante HTTP `502`, la vuelta a la red, una denegación real `403` en una descarga y la limpieza al cerrar sesión y al cambiar de cuenta. Entrenamientos y Nutrición abrieron con una sesión válida. Una ruta ajena a Música falló normalmente durante el corte.
- Se comprobaron los registros de Media Session en Chromium y la ejecución de anterior y siguiente, con eliminación de ambos saltos temporales. Una actualización de caché v1 a v2 conservó dos archivos locales y una cola modificada, y retiró la caché antigua. Estas comprobaciones no sustituyen las teclas físicas, los botones de iOS ni las pruebas en Boring Notch.
- Pasaron el lint de Web, Contratos y Control Plane y la validación de ambos archivos Compose. El lint global sigue mostrando los tres usos de `any` preexistentes en `copy-nutrition-week.test.ts`. La imagen Docker local de revisión incluye el Service Worker v2 y los cuatro archivos de audio.

## Comprobaciones de la primera implementación

- La compilación de producción, el chequeo de tipos del workspace y el lint de Web, Contratos y Control Plane pasan. El lint global ya fallaba en tres usos de `any` de `copy-nutrition-week.test.ts`.
- Las ocho pruebas de Música pasan. Cubren autorización, respuestas privadas, expiración, caída del servidor, alineación de rangos, reanudación con `If-Range` y cola.
- Se ejecutaron las pruebas unitarias y de integración de Control Plane, API, Entrenamientos y Nutrición sobre un PostgreSQL 18 local aislado con las migraciones del proyecto. Para Control Plane se apuntó su URL fija de pruebas a esa instancia con una configuración temporal de Vitest.
- Se verificaron los archivos Compose de desarrollo y producción y se construyó la imagen Docker local de validación.
- En Chromium, usando la aplicación compilada y sesiones reales, se comprobó el acceso anónimo y de invitado, el alta y la revocación del permiso, la reproducción de MP3, AAC y FLAC, la navegación sin reinicio, Media Session y el avance automático. También se comprobó el progreso, la cancelación, la reanudación parcial y la persistencia tras recargar, la reproducción y el seek sin red, la pantalla de apertura en frío, la exportación, el checklist, el diseño a 390 px y la limpieza tras cerrar sesión.
- En un perfil de Chromium persistente, una descarga seguía disponible tras terminar y volver a iniciar el proceso. Al cambiar de cuenta en ese perfil se comprobó que desaparecieron el estado y los bloques de audio de la cuenta anterior.
- Se comprobaron el borrado individual y el borrado de la colección. Se provocó una excepción `QuotaExceededError` en el almacenamiento desde la prueba del navegador y se observó el mensaje de recuperación correspondiente. La cuota y la expulsión reales de Safari siguen pendientes.
- Las pruebas físicas comunicadas se recogen por separado. Tras los cambios de esta revisión quedan pendientes los controles de sistema, la reproducción bloqueada prolongada y la persistencia tras reiniciar un dispositivo Apple.

## Publicación y despliegue autorizado

El dominio del Caddyfile es `casa.alejandrolozano.es`. Se usa el ingreso HTTPS privado existente. El checkout no declara un workflow de CI/CD. Los pasos de GitHub publican una revisión y el despliegue se hace de forma explícita con el Compose de producción. La composición usa un archivo de entorno externo, el volumen PostgreSQL persistente y la imagen `dkturbo-os:local` compartida entre API, worker y web.

En el Mac, revisa y publica el conjunto completo de la rama de Música, que incluye la implementación inicial aún local. Conserva el SHA impreso para aprobar esa revisión concreta.

```sh
git switch codex/modulo-musica
git add -- apps/web/public 'apps/web/src/app/(app)/musica' apps/web/src/app/api/music \
  apps/web/src/apps/music apps/web/src/apps/registry.ts 'apps/web/src/app/(app)/account-menu.tsx' \
  'apps/web/src/app/(app)/familia/person-permissions.tsx' 'apps/web/src/app/(app)/layout.tsx' \
  apps/web/src/lib/access-server.ts apps/web/src/lib/auth-server.ts packages/contracts/src/family.ts \
  packages/control-plane/src/transport/http/create-http-server.ts \
  docs/architecture/musica.md docs/development/musica.md scripts/music/generate-fixtures.py
git diff --cached --check
git diff --cached --stat
git commit -m "feat(music): add private PWA playback lab"
git push -u origin codex/modulo-musica
git rev-parse HEAD
```

En el checkout habitual del servidor, define `MUSIC_APPROVED_REVISION` con el SHA aprobado y `DKTURBO_PROD_ENV` con la ruta absoluta al archivo de entorno existente. Comprueba que el checkout esté limpio y que el SHA aparezca en la rama publicada. Conserva una etiqueta de la imagen que está ejecutando la API. Ejecuta el despliegue únicamente después de aprobarlo.

```sh
git status --short
git fetch --prune origin
git merge-base --is-ancestor "$MUSIC_APPROVED_REVISION" origin/codex/modulo-musica
MUSIC_PREVIOUS_RELEASE="$(git rev-parse HEAD)"
MUSIC_ROLLBACK_IMAGE="dkturbo-os:rollback-$(git rev-parse --short HEAD)"
MUSIC_RUNNING_IMAGE="$(docker inspect --format '{{.Image}}' dkturbo-api)"
docker image tag "$MUSIC_RUNNING_IMAGE" "$MUSIC_ROLLBACK_IMAGE"
git diff --name-only "$MUSIC_PREVIOUS_RELEASE" "$MUSIC_APPROVED_REVISION" -- migrations
git switch --detach "$MUSIC_APPROVED_REVISION"
docker compose --env-file "$DKTURBO_PROD_ENV" -f infra/compose/compose.prod.yml config --quiet
docker compose --env-file "$DKTURBO_PROD_ENV" -f infra/compose/compose.prod.yml build migrate
docker compose --env-file "$DKTURBO_PROD_ENV" -f infra/compose/compose.prod.yml up -d --no-deps api worker web
docker compose --env-file "$DKTURBO_PROD_ENV" -f infra/compose/compose.prod.yml ps
docker compose --env-file "$DKTURBO_PROD_ENV" -f infra/compose/compose.prod.yml exec -T api \
  node -e "fetch('http://127.0.0.1:3001/health/ready').then(r=>{console.log(r.status);if(!r.ok)process.exitCode=1})"
```

Esta entrega no tiene migraciones. Si el diff anterior muestra migraciones de otras entregas, sigue el procedimiento habitual de copia de seguridad y ejecuta `migrate` antes de recrear servicios. Comprueba desde un dispositivo autorizado conectado a la VPN.

```sh
curl --fail --silent --show-error --output /dev/null https://casa.alejandrolozano.es/login
curl --fail --silent --show-error --output /dev/null https://casa.alejandrolozano.es/music.webmanifest
curl --silent --show-error --output /dev/null --write-out '%{http_code}\n' \
  https://casa.alejandrolozano.es/api/music/status
```

El último comando debe devolver `401` sin sesión. Después entra en Música con una cuenta autorizada, reproduce una pista y comprueba en Diagnóstico el control del worker. Si una actualización queda en espera, cierra las ventanas de Música que siga usando la versión anterior y vuelve a abrirla. Las descargas residen en IndexedDB y no se borran al activar la caché nueva.

### Rollback

Para volver a la imagen anterior, mantén el volumen y el ingreso actual. Como esta entrega no cambia el esquema de PostgreSQL, el rollback consiste en volver a etiquetar la imagen y recrear los tres servicios.

```sh
docker image tag "$MUSIC_ROLLBACK_IMAGE" dkturbo-os:local
docker compose --env-file "$DKTURBO_PROD_ENV" -f infra/compose/compose.prod.yml \
  up -d --no-deps --force-recreate api worker web
git switch --detach "$MUSIC_PREVIOUS_RELEASE"
```

Repite las comprobaciones de salud y acceso. Un Service Worker de Música ya instalado puede conservar temporalmente su pantalla pública de recuperación en el navegador. El control de acceso de la versión desplegada sigue dependiendo del servidor.
