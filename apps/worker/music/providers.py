"""Only operator-approved objects. Browser input is never used to open a location."""
import hashlib
import http.client
import ipaddress
import json
import os
import re
import socket
import ssl
import time
from pathlib import Path
from urllib.parse import urlsplit

from media import FIELDS, FORMATS, fold

MAX = 256 * 1024**2
ACCOUNT = re.compile(r'[a-zA-Z0-9_-]{1,100}')
SHA = re.compile(r'[0-9a-f]{64}')


class Problem(Exception):
    pass


def require(condition, reason='Solicitud no válida'):
    if not condition:
        raise Problem(reason)


def remote(url):
    parsed = urlsplit(url)
    hosts = os.environ.get('MUSIC_SOURCE_HOSTS', '').lower().split(',')
    require(parsed.scheme == 'https' and parsed.hostname in hosts and parsed.hostname
            and parsed.netloc == parsed.hostname and not parsed.fragment and not parsed.query
            and re.fullmatch(r'[a-z0-9.-]+', parsed.hostname)
            and re.fullmatch(r'/[a-zA-Z0-9_./~%-]+', parsed.path)
            and '..' not in parsed.path and len(url) <= 1024, 'Fuente no permitida')
    return parsed


class ApprovedConnection(http.client.HTTPSConnection):
    def connect(self):
        # Connect to the checked address, retaining TLS hostname verification.
        infos = socket.getaddrinfo(self.host, 443, socket.AF_INET, socket.SOCK_STREAM)
        addresses = [ipaddress.ip_address(row[4][0]) for row in infos]
        require(addresses and all(a.is_global and not a.is_multicast for a in addresses),
                'Dirección no permitida')
        with socket.create_connection((str(addresses[0]), 443), timeout=15) as sock:
            self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def local(root, account, name):
    base = root / 'inbox' / 'sources' / account
    path = base / name
    require(not Path(name).is_absolute() and '..' not in Path(name).parts
            and path.resolve() == path and path.is_file(), 'Archivo de origen no disponible')
    return path


def acquire(root, account, source, output, progress):
    if 'file' in source:
        with local(root, account, source['file']).open('rb') as stream:
            copy(stream, output, source, progress)
        return
    url = remote(source['url'])
    client = ApprovedConnection(url.hostname, timeout=15, context=ssl.create_default_context())
    try:
        client.request('GET', url.path, headers={'Accept-Encoding': 'identity'})
        with client.getresponse() as stream:
            require(stream.status == 200 and stream.getheader('Content-Encoding', 'identity') == 'identity'
                    and stream.getheader('Content-Length') == str(source['size']),
                    'La fuente ha cambiado o no permite esta descarga')
            copy(stream, output, source, progress)
    finally:
        client.close()


def copy(stream, output, source, progress):
    size = source['size']
    digest = hashlib.sha256()
    started = time.monotonic()
    with output.open('xb') as target:
        received = 0
        while received < size:
            require(time.monotonic() - started < 600, 'Tiempo de transferencia agotado')
            chunk = stream.read(min(size - received, 256 * 1024))
            require(chunk, 'Archivo incompleto')
            received += len(chunk)
            progress(received)
            digest.update(chunk)
            target.write(chunk)
        target.flush()
        os.fsync(target.fileno())
    value = digest.hexdigest()
    require(source.get('sha256', value) == value, 'La suma SHA-256 no coincide')
    return value


def catalog(root):
    manifest = root / 'sources.jsonl'
    if not manifest.exists():
        return
    require(manifest.resolve() == manifest and manifest.is_file())
    with manifest.open() as stream:
        for line in stream:
            if not line.strip():
                continue
            require(len(line) < 16384)
            entry = json.loads(line)
            require(set(entry) <= {'account', 'file', 'url', 'tags', 'playlist',
                                   'license', 'size', 'sha256', 'cover'})
            account = entry['account']
            require(ACCOUNT.fullmatch(account))
            tags = entry['tags']
            require(all(isinstance(v, str) and len(v) <= 160 and k in FIELDS for k, v in tags.items()))
            require(all(tags.get(k) for k in ('artist', 'album', 'title')))
            playlist = entry.get('playlist', '')
            require(isinstance(playlist, str) and len(playlist) <= 160)
            search = fold(' '.join([*tags.values(), playlist]))
            available = 'file' in entry or 'url' in entry
            if not available:
                require('sha256' not in entry and 'size' not in entry and 'cover' not in entry)
            if available:
                require(SHA.fullmatch(entry['sha256']) and 0 < entry['size'] <= MAX)
                if 'file' in entry:
                    require('url' not in entry and entry['license'] == 'own')
                    entry['suffix'] = local(root, account, entry['file']).suffix.lower()
                else:
                    require(entry['license'] in ('CC0', 'public-domain'))
                    entry['suffix'] = Path(remote(entry['url']).path).suffix.lower()
                require(entry['suffix'] in FORMATS)
            if 'cover' in entry:
                cover = entry['cover']
                require(0 < cover['size'] <= 4 * 1024**2 and SHA.fullmatch(cover['sha256']))
                if 'file' in cover:
                    local(root, account, cover['file'])
                else:
                    remote(cover['url'])
            value = json.dumps(entry, sort_keys=True)
            yield (account, hashlib.sha256(value.encode()).hexdigest(), search, value,
                   entry.get('url', ''), entry.get('sha256', ''), tags['artist'], tags['album'], playlist)
