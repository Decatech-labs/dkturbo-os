"""Server-only discovery. A preview is an expiring selection, never a download URL."""

import hashlib
import html
import json
import re
import threading
import time
import uuid
from collections import OrderedDict
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlencode, urlsplit

from media import FORMATS, fold, number
from providers import MAX, ApprovedConnection, Problem, copy, require

AGENT = 'DKturboOS/1.0 (https://github.com/Decatech-labs/dkturbo-os)'
IA = 'archive.org'
MB = 'musicbrainz.org'
COMMONS = 'commons.wikimedia.org'
PAGE = 20
ID = re.compile(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,99}')
MBID = re.compile(r'[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}')
SUPPORTED = {*FORMATS, '.wav'}
mb_lock = threading.Lock()
mb_next = 0
lookups = threading.BoundedSemaphore(2)


@contextmanager
def response(host, path):
    require(
        host in (IA, MB, COMMONS, 'upload.wikimedia.org', 'www.youtube.com')
        or re.fullmatch(r'(?:ia|dn)\d+\.(?:us\.)?archive\.org', host),
        'Servidor de archivos no reconocido',
    )
    client = ApprovedConnection(host, timeout=15)
    try:
        client.request(
            'GET',
            path,
            headers={
                'User-Agent': AGENT,
                'Accept-Encoding': 'identity',
                'Accept': 'application/json' if host == MB else '*/*',
            },
        )
        with client.getresponse() as data:
            if data.status in (502, 503, 504):
                raise ConnectionError()
            require(data.status != 429, 'El proveedor ha limitado las consultas. Inténtalo más tarde.')
            require(
                data.status == 200 and data.getheader('Content-Encoding', 'identity') == 'identity',
                'El proveedor no ofrece acceso directo a este recurso',
            )
            yield data
    finally:
        client.close()


def api(host, path, **params):
    global mb_next
    if host == MB:
        with mb_lock:
            time.sleep(max(0, mb_next - time.monotonic()))
            mb_next = time.monotonic() + 1.1
        params = {
            **{k: v for k, v in params.items() if k not in ('limit', 'offset')},
            'fmt': 'json',
            **{k: params[k] for k in ('limit', 'offset') if params.get(k)},
        }
    if params:
        path += '?' + urlencode(params)
    with response(host, path) as data:
        raw = data.read(8 * 1024**2 + 1)
    require(len(raw) <= 8 * 1024**2, 'Colección demasiado grande para obtener una vista previa')
    return json.loads(raw)


def text(value):
    if isinstance(value, list):
        value = ', '.join(str(v) for v in value)
    return ' '.join(html.unescape(re.sub('<[^>]*>', '', str(value or ''))).split())[:160]


def result(title, rows, more=False):
    return {'title': text(title), 'items': rows, 'more': more}


def link(url):
    parsed = urlsplit(url)
    require(
        parsed.scheme == 'https' and parsed.hostname == parsed.netloc and parsed.hostname,
        'Se necesita un enlace HTTPS de un proveedor compatible',
    )
    host = parsed.hostname.removeprefix('www.')
    parts = unquote(parsed.path).strip('/').split('/')
    require(all(p not in ('.', '..') and '\\' not in p for p in parts), 'Ruta no válida')
    query = parse_qs(parsed.query)
    if host == IA and len(parts) >= 2 and parts[0] in ('details', 'download', 'playlist'):
        require(ID.fullmatch(parts[1]))
        file = '/'.join(parts[2:]) if parts[0] != 'playlist' else ''
        return 'item', parts[1], file
    if host == MB and len(parts) == 2 and parts[0] in ('artist', 'release', 'release-group'):
        require(MBID.fullmatch(parts[1]))
        return parts[0], parts[1], ''
    if host == COMMONS and parts[0] == 'wiki' and '/'.join(parts[1:]).startswith('File:'):
        return 'file', '/'.join(parts[1:]), ''
    if host in ('youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'):
        video = (
            parts[0]
            if host == 'youtu.be'
            else parts[1]
            if len(parts) == 2 and parts[0] in ('shorts', 'embed', 'live')
            else query.get('v', [''])[0]
        )
        require(
            re.fullmatch(r'[\w-]{11}', video, re.ASCII),
            'YouTube solo permite consultar aquí vídeos individuales. Usa una exportación propia.',
        )
        return 'youtube', video, ''
    raise Problem('Enlace incompatible. Prueba Internet Archive, Commons, MusicBrainz o YouTube.')


def ia_search(query, page):
    terms = ' '.join(re.findall(r'\w+', query, re.UNICODE))
    require(terms)
    data = api(
        IA,
        '/advancedsearch.php',
        q='mediatype:audio AND licenseurl:(*publicdomain*zero* '
        'OR *publicdomain*mark*) AND (title:"' + terms + '" OR creator:"' + terms + '")',
        rows=PAGE,
        page=page + 1,
        output='json',
        **{'fl[]': 'identifier,title,creator'},
    )['response']
    return result(
        'Internet Archive',
        [
            {
                'title': text(row.get('title')),
                'detail': text(row.get('creator')),
                'link': 'https://archive.org/details/' + row['identifier'],
            }
            for row in data['docs']
            if ID.fullmatch(row['identifier'])
        ],
        data['numFound'] > (page + 1) * PAGE,
    )


def ia_asset(info, file):
    name = file['name']
    digest = file.get('sha1', '')
    size = int(file.get('size') or 0)
    if (
        file.get('private')
        or not re.fullmatch('[a-f0-9]{40}', digest)
        or not 0 < size <= MAX
        or any(p in ('', '.', '..') for p in name.split('/'))
        or '\\' in name
        or len(name) > 1024
    ):
        return None
    directory = info.get('dir', '')
    host = info.get('d1', '')
    if not (
        re.fullmatch(r'/\d+/items/' + re.escape(info['metadata']['identifier']), directory)
        and re.fullmatch(r'(?:ia|dn)\d+\.(?:us\.)?archive\.org', host)
    ):
        return None
    return {'host': host, 'path': directory + '/' + quote(name), 'size': size, 'sha1': digest}


def archive(identifier, selected=''):
    info = api(IA, '/metadata/' + identifier)
    meta = info.get('metadata', {})
    require(
        meta.get('identifier') == identifier and meta.get('mediatype') in ('audio', 'etree'),
        'El enlace no corresponde a una colección de audio',
    )
    license_url = text(meta.get('licenseurl'))
    license_match = re.fullmatch(
        r'https?://creativecommons\.org/publicdomain/(zero|mark)/1\.0/?', license_url
    )
    permitted = (
        license_match
        and not any(meta.get(k) for k in ('access-restricted-item', 'is_dark', 'nodownload', 'noindex'))
        and not info.get('is_dark')
    )
    files = info.get('files', [])
    album = text(meta.get('title')) or identifier
    artist = text(meta.get('creator'))
    cover = next(
        (
            ia_asset(info, f)
            for f in files
            if f['name'].lower().endswith(('.jpg', '.jpeg'))
            and f.get('source') == 'original'
            and f.get('licenseurl', license_url) == license_url
            and int(f.get('size') or 0) <= 4194304
        ),
        None,
    )
    rows = []
    for file in files:
        name = file['name']
        if selected and name != selected:
            continue
        suffix = Path(name).suffix.lower()
        if suffix not in SUPPORTED | {'.aiff', '.ape', '.wma', '.aac', '.alac', '.aif', '.oga'}:
            continue
        if not selected and file.get('source') != 'original':
            continue
        tags = {
            'title': text(file.get('title')) or text(Path(name).stem),
            'artist': text(file.get('artist') or file.get('creator')) or artist,
            'album': text(file.get('album')) or album,
            'albumartist': artist,
            'tracknumber': text(file.get('track')),
            'discnumber': text(file.get('disc')),
            'date': text(file.get('year') or meta.get('date')),
            'genre': text(file.get('genre')),
        }
        row = {'tags': tags, 'format': suffix[1:].upper()}
        asset = ia_asset(info, file)
        if not permitted or file.get('licenseurl', license_url) != license_url:
            row['reason'] = 'Sin autorización abierta verificable'
        elif suffix not in SUPPORTED:
            row['reason'] = 'Formato incompatible'
        elif not asset:
            row['reason'] = 'Archivo privado, demasiado grande o sin verificación'
        else:
            row.update(
                provider='archive',
                ref=identifier,
                file=name,
                suffix=suffix,
                **asset,
                license='CC0' if license_match[1] == 'zero' else 'Dominio público',
            )
            if cover:
                row['cover'] = cover
        rows.append(row)
    require(rows, 'No se encontraron pistas originales compatibles en este enlace')
    return result(album, rows)


def commons(query, page=0, single=False):
    params = {
        'action': 'query',
        'format': 'json',
        'formatversion': 2,
        'prop': 'imageinfo',
        'iiprop': 'url|size|sha1|extmetadata|mime',
        'iiextmetadatafilter': 'LicenseShortName|Artist|ObjectName|LicenseUrl',
    }
    if single:
        params['titles'] = query
    else:
        params.update(
            generator='search',
            gsrnamespace=6,
            gsrlimit=PAGE,
            gsroffset=page * PAGE,
            gsrsearch='filetype:audio ' + query,
        )
    data = api(COMMONS, '/w/api.php', **params)
    rows = []
    for record in data.get('query', {}).get('pages', []):
        if not record.get('imageinfo'):
            continue
        image = record['imageinfo'][0]
        meta = image.get('extmetadata', {})
        name = record['title']
        suffix = Path(name).suffix.lower()
        url = urlsplit(image['url'])
        license_name = text(meta.get('LicenseShortName', {}).get('value'))
        tags = {
            'title': text(meta.get('ObjectName', {}).get('value')) or text(Path(name[5:]).stem),
            'artist': text(meta.get('Artist', {}).get('value')),
            'album': 'Wikimedia Commons',
        }
        row = {'tags': tags, 'format': suffix[1:].upper()}
        if license_name not in ('CC0', 'Public domain', 'CC0 1.0', 'PDM'):
            row['reason'] = 'Sin autorización abierta verificable'
        elif suffix not in SUPPORTED or not (
            image.get('mime', '').startswith('audio/')
            or (image.get('mime') == 'application/ogg' and not image.get('height'))
        ):
            row['reason'] = 'Formato incompatible'
        elif not (
            url.scheme == 'https'
            and url.netloc == 'upload.wikimedia.org'
            and re.fullmatch(r'/wikipedia/commons/[a-f0-9]/[a-f0-9]{2}/[^/]+', url.path)
            and 0 < image['size'] <= MAX
            and re.fullmatch('[a-f0-9]{40}', image.get('sha1', ''))
        ):
            row['reason'] = 'Archivo demasiado grande o sin verificación'
        else:
            row.update(
                provider='commons',
                ref=name,
                suffix=suffix,
                host=url.hostname,
                path=url.path,
                size=image['size'],
                sha1=image['sha1'],
                license=license_name,
            )
        rows.append(row)
    return result('Wikimedia Commons', rows, not single and 'gsroffset' in data.get('continue', {}))


def credit(data):
    return text(''.join(a.get('name', '') + a.get('joinphrase', '') for a in data.get('artist-credit', [])))


def musicbrainz(kind, query, page):
    if kind == 'release':
        release = api(MB, '/ws/2/release/' + query, inc='recordings+artist-credits+genres')
        album = text(release['title'])
        artist = credit(release)
        rows = []
        for disc in release['media']:
            for track in disc.get('tracks', []):
                recording = track.get('recording', {})
                tags = {
                    'title': text(track['title']),
                    'album': album,
                    'artist': credit(track) or credit(recording) or artist,
                    'albumartist': artist,
                    'tracknumber': text(track.get('position')),
                    'discnumber': text(disc.get('position')),
                    'date': text(release.get('date')),
                    'musicbrainz_trackid': recording.get('id', ''),
                    'musicbrainz_albumid': query,
                    'genre': text(next(iter(release.get('genres', [])), {}).get('name')),
                }
                rows.append({'tags': tags, 'reason': 'Solo metadatos', 'metadata': True})
        return dict(result(album, rows), release=True)
    if kind == 'artists':
        target = 'artist'
        params = {'query': 'artist:"' + ' '.join(re.findall(r'\w+', query)) + '"'}
    else:
        target = 'release'
        params = {kind: query, 'inc': 'artist-credits'}
    data = api(MB, '/ws/2/' + target, limit=PAGE, offset=page * PAGE, **params)
    entries = data[target + 's']
    count = data.get('count', data.get(target + '-count', 0))
    return result(
        'Artistas' if target == 'artist' else 'Discografía · ediciones',
        [
            {
                'title': text(item.get('name') or item.get('title')),
                'detail': ' · '.join(
                    filter(
                        None,
                        [
                            credit(item),
                            text(item.get('disambiguation')),
                            text(item.get('country')),
                            text(item.get('date')),
                        ],
                    )
                ),
                'link': 'https://musicbrainz.org/' + target + '/' + item['id'],
            }
            for item in entries
        ],
        count > (page + 1) * PAGE,
    )


def discover(body):
    query = body.get('q', '').strip()
    page = body.get('page', 0)
    require(query and len(query) <= 1024 and type(page) is int and 0 <= page <= 400)
    kind = body.get('provider')
    if '://' in query:
        kind, query, selected = link(query)
    else:
        require(kind in ('archive', 'artists', 'commons') and 1 < len(query) <= 150)
    require(lookups.acquire(blocking=False), 'Hay búsquedas en curso. Inténtalo en unos segundos.')
    try:
        if kind == 'youtube':
            data = api(
                'www.youtube.com', '/oembed', url='https://www.youtube.com/watch?v=' + query, format='json'
            )
            return result(
                'YouTube',
                [
                    {
                        'tags': {
                            'title': text(data['title']),
                            'artist': text(data['author_name']),
                            'album': 'YouTube',
                        },
                        'metadata': True,
                        'reason': 'Requiere tu exportación de Studio',
                    }
                ],
            )
        if kind == 'archive':
            return ia_search(query, page)
        if kind == 'item':
            return archive(query, selected)
        if kind in ('file', 'commons'):
            return commons(query, page, kind == 'file')
        try:
            return musicbrainz(kind, query, page)
        except ConnectionError:
            time.sleep(2)
            return musicbrainz(kind, query, page)
    except (OSError, ValueError, TypeError, KeyError) as error:
        raise Problem('El proveedor no responde o ha limitado la consulta. Inténtalo más tarde.') from error
    finally:
        lookups.release()


def download(asset, target, progress):
    with response(asset['host'], asset['path']) as data:
        require(
            data.getheader('Content-Length') in (None, str(asset['size'])), 'Tamaño de origen modificado'
        )
        digest = copy(data, target, asset, progress)
        with target.open('rb') as stream:
            require(
                hashlib.file_digest(stream, 'sha1').hexdigest() == asset['sha1'],
                'La huella del archivo ha cambiado',
            )
        return digest


def fetch_track(entry, target, cover, progress):
    # Resolve again at execution time, including after a retry or server restart.
    result = (
        archive(entry['ref'], entry['file'])
        if entry['provider'] == 'archive'
        else commons(entry['ref'], single=True)
    )
    asset = next(
        (
            x
            for x in result['items']
            if x.get('sha1') == entry['sha1']
            and x.get('license') == entry['license']
            and x.get('size') == entry['size']
        ),
        None,
    )
    require(asset, 'La licencia o el archivo ha cambiado. Vuelve a consultar la fuente.')
    digest = download(asset, target, progress)
    cover.unlink(missing_ok=True)
    if asset.get('cover'):
        try:
            download(asset['cover'], cover, lambda _: None)
            with cover.open('rb') as stream:
                require(stream.read(3) == b'\xff\xd8\xff')
        except (Problem, OSError):
            cover.unlink(missing_ok=True)
    return digest


def object_id(entry):
    identity = 'online-' + entry['sha1'] if entry.get('provider') else entry['sha256']
    tags = entry.get('tags', {})
    album = tags.get('album', '')
    if tags.get('musicbrainz_albumid') or entry.get('provider'):
        album += ':' + ':'.join(
            tags.get(k, '') for k in ('musicbrainz_albumid', 'discnumber', 'tracknumber')
        )
    return identity + ':' + album


def availability(db, account, item):
    tags = item['tags']
    if item.get('provider'):
        job = db.execute(
            """select status,output from jobs where object=? and (status='done' or account=?) and status in
            ('queued','running','publishing','retry','review','done') order by rowid desc limit 1""",
            (object_id(item), account),
        ).fetchone()
        if job:
            if job['status'] == 'done':
                if db.execute(
                    'select 1 from files where digest=?', (json.loads(job['output'])['digest'],)
                ).fetchone():
                    return 'present'
            else:
                return 'pending'
    recording = tags.get('musicbrainz_trackid', '')
    if (
        recording
        and db.execute(
            """select 1 from files join editions using(path)
            where recording=? and release=? and disc=? and track=?""",
            (
                recording,
                tags.get('musicbrainz_albumid', ''),
                number(tags.get('discnumber', '')) or 1,
                number(tags.get('tracknumber', '')),
            ),
        ).fetchone()
    ):
        return 'present'
    label = fold(tags.get('artist', '') + ' ' + tags.get('title', ''))
    if db.execute(
        "select 1 from files where label=? or (recording!='' and recording=?) limit 1", (label, recording)
    ).fetchone():
        return 'possible'
    return 'missing'


class Previews:
    """Temporary account-scoped selections. Accepted jobs carry a durable source descriptor."""

    def __init__(self):
        self.items = OrderedDict()

    def save(self, db, account, page):
        require(len(page['items']) <= 1500, 'Selecciona una colección de hasta 1500 pistas')
        output = []
        for item in page['items']:
            if 'link' in item:
                if item['link'].startswith('https://musicbrainz.org/release/'):
                    count = db.execute(
                        """select count(*) from (select distinct disc,track from editions
                        where release=? and track>0)""",
                        (item['link'].split('/')[-1],),
                    ).fetchone()[0]
                    if count:
                        item['detail'] += f' · {count} en biblioteca'
                output.append(item)
                continue
            row = {
                k: item[k] for k in ('tags', 'reason', 'size', 'format', 'license', 'metadata') if k in item
            }
            row['state'] = availability(db, account, item)
            if item.get('provider') or item.get('metadata'):
                key = uuid.uuid4().hex
                self.items[key] = (account, time.monotonic() + 1200, item)
                row['key'] = key
            output.append(row)
        while self.items and (
            len(self.items) > 8000 or next(iter(self.items.values()))[1] < time.monotonic()
        ):
            self.items.popitem(last=False)
        return {**page, 'items': output}

    def resolve(self, account, key):
        selected = self.items.get(key)
        require(
            selected and selected[0] == account and selected[1] > time.monotonic(),
            'Vista previa no disponible. Repite la búsqueda.',
        )
        return selected[2]

    def states(self, db, account, keys):
        require(isinstance(keys, list) and 1 <= len(keys) <= 40)
        return {key: availability(db, account, self.resolve(account, key)) for key in keys}

    def selection(self, db, account, keys):
        require(isinstance(keys, list) and 1 <= len(keys) <= 1500)
        files = {}
        for key in dict.fromkeys(keys):
            item = self.resolve(account, key)
            require(item.get('provider'), 'Esta ficha no incluye autorización de descarga')
            if availability(db, account, item) not in ('pending', 'present'):
                # CDN and cover URLs are resolved afresh by the worker.
                files[object_id(item)] = {
                    k: v for k, v in item.items() if k not in ('host', 'path', 'cover')
                }
        return list(files.values())
