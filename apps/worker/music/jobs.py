import fcntl
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import threading
import uuid
from contextlib import contextmanager
from pathlib import Path

from discovery import Previews, discover, fetch_track, object_id
from media import (
    CONVERT,
    FORMATS,
    analyze,
    destination,
    fold,
    inspect,
    number,
    stage_audio,
)
from providers import MAX, Problem, acquire, catalog, copy, require

SCHEMA = """
create table if not exists files(
 path text primary key, stamp text, digest text, original text, recording text, fingerprint text,
 label text, album text);
create index if not exists hashes on files(digest);
create index if not exists inputs on files(original);
create index if not exists recordings on files(recording);
create index if not exists prints on files(fingerprint);
create index if not exists labels on files(label);
create table if not exists editions(path text primary key, release text, disc integer, track integer);
create index if not exists release_tracks on editions(release,disc,track);
create trigger if not exists remove_edition after delete on files
 begin delete from editions where path=old.path; end;
create table if not exists sources(
 account text,id text,search text,data text,url text,digest text,artist text,album text,playlist text,
 primary key(account,id));
create index if not exists albums on sources(account,artist,album);
create index if not exists lists on sources(account,playlist);
create index if not exists links on sources(account,url);
create table if not exists jobs(
 id text primary key,account text,source text,object text,status text,progress integer default 0,
 priority integer default 0,attempts integer default 0,note text default '',tags text default '{}',
 edits text default '{}',approved integer default 0,size integer,created integer default(unixepoch()),
 output text);
create unique index if not exists active on jobs(account,object)
 where status in ('queued','running','review','publishing','retry');
create index if not exists source_object on jobs(object,status);
create index if not exists pending on jobs(status,priority,created);
create index if not exists history on jobs(account,created);
"""


def sha(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def stamp(path):
    info = path.stat()
    return f'{info.st_mtime_ns}:{info.st_size}'


def index_edition(db, path, tags):
    db.execute('insert or replace into editions values(?,?,?,?)',
               (str(path), tags.get('musicbrainz_albumid',''), number(tags.get('discnumber','')) or 1,
                number(tags.get('tracknumber',''))))


def remember(db, path, tags, digest, original='', fp=''):
    label = fold(tags.get('artist', '') + ' ' + tags.get('title', ''))
    db.execute('insert or replace into files values(?,?,?,?,?,?,?,?)',
               (str(path), stamp(path), digest, original, tags.get('musicbrainz_trackid', ''),
                fp, label, tags.get('album', '')))
    index_edition(db, path, tags)


class Queue:
    def __init__(self, root, volume, reserve):
        self.root, self.volume, self.reserve = root, volume, reserve
        self.library = root / 'library'
        self.work = root / 'quarantine' / '.dk'
        self.state = root / 'inbox' / '.dk'
        self.lock = threading.RLock()
        self.previews = Previews()
        self.indexing = True
        self.manifest_stamp = None
        self.provider_error = False
        self.verify()
        for folder in (self.work, self.state):
            folder.mkdir(mode=0o700, exist_ok=True)
            require(folder.resolve() == folder)
        self.guard = (self.state / 'lock').open('a')
        fcntl.flock(self.guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
        self.database = self.state / 'jobs.sqlite'
        with self.db() as db:
            db.execute('pragma journal_mode=WAL')
            db.executescript(SCHEMA)
            db.execute("update jobs set status='queued',progress=0 where status in ('running','retry')")
            for row in db.execute("select * from jobs where status='publishing'"):
                self.recover(db, row)
            for path in self.work.glob('*'):
                # Never remove unrelated files from a pre-existing directory.
                if len(path.name.split('.')[0]) != 32 or not all(
                    c in '0123456789abcdef' for c in path.name.split('.')[0]
                ):
                    continue
                if path.suffix in ('.part', '.stage') or (
                    path.suffix in {*FORMATS, *CONVERT, '.jpg'} and not db.execute(
                        "select 1 from jobs where id=? and status in ('queued','review','failed')",
                        (path.stem,)).fetchone()
                ):
                    path.unlink(missing_ok=True)

    def verify(self, need=0):
        marker = self.root / '.dk-volume'
        require(self.volume and marker.resolve() == marker and
                marker.read_text().strip() == self.volume, 'Volumen incorrecto')
        device = marker.stat().st_dev
        for directory in (self.library, self.root / 'inbox', self.root / 'quarantine'):
            require(directory.resolve() == directory and directory.is_dir()
                    and directory.stat().st_dev == device and os.access(directory, os.W_OK | os.X_OK),
                    'Comprueba los montajes y permisos')
        free = shutil.disk_usage(self.library).free - self.reserve
        require(free > need, 'Espacio insuficiente para mantener la reserva')
        return free

    @contextmanager
    def db(self):
        db = sqlite3.connect(self.database, timeout=15)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def refresh(self):
        self.verify()
        manifest = self.root / 'sources.jsonl'
        version = stamp(manifest) if manifest.is_file() else ''
        if version != self.manifest_stamp:
            try:
                with self.db() as db:
                    db.execute('delete from sources')
                    db.executemany('insert or ignore into sources values(?,?,?,?,?,?,?,?,?)',
                                   catalog(self.root))
                self.manifest_stamp = version
                self.provider_error = False
            except (Problem, OSError, TypeError, KeyError, ValueError, AttributeError):
                self.provider_error = True
                with self.db() as db:
                    db.execute('delete from sources')
                print('[music] Source manifest disabled. Validate each entry.', flush=True)
        # Incremental, bounded-memory side index for duplicate decisions. Never edits the library.
        with self.db() as db:
            db.execute('create temp table seen(path text primary key)')
            for directory, _, names in os.walk(self.library):
                for name in names:
                    path = Path(directory) / name
                    if path.is_symlink() or path.suffix.lower() not in FORMATS or not path.is_file():
                        continue
                    previous = db.execute('''select stamp,release from files left join editions
                        using(path) where path=?''', (str(path),)).fetchone()
                    changed = not previous or previous['stamp'] != stamp(path)
                    if changed or previous['release'] is None:
                        try:
                            tags = inspect(path, None, None)[0]
                        except Exception:
                            tags = {}
                        if changed:
                            remember(db, path, tags, sha(path))
                        else:
                            # Backfill existing tracks once, retaining original hashes and fingerprints.
                            index_edition(db, path, tags)
                        db.commit()
                    db.execute('insert into seen values(?)', (str(path),))
            with self.lock:
                for row in db.execute('select path from files where path not in (select path from seen)'):
                    if not Path(row[0]).exists():
                        db.execute('delete from files where path=?', (row[0],))
                db.commit()
                self.indexing = False

    def search(self, db, account, body):
        query = body.get('q', '').strip()
        require(len(query) <= 1024)
        conditions, args = ['account=?'], [account]
        if query.startswith(('https://', 'http://')):
            conditions.append('url=?')
            args.append(query)
        else:
            conditions.append('instr(search,?)>0')
            args.append(fold(query))
        if body.get('albumArtist'):
            conditions.append("coalesce(nullif(json_extract(data,'$.tags.albumartist'),''),artist)=?")
            args.append(body['albumArtist'])
        for key in ('artist', 'album', 'playlist'):
            if body.get(key):
                conditions.append(key + '=?')
                args.append(body[key])
        where = ' and '.join(conditions)
        return where, args

    def capacity(self, db, account, size, count=1):
        active, reserved = db.execute("""select count(*),coalesce(sum(size),0) from jobs
            where status in ('queued','running','review','retry','publishing','failed')""").fetchone()
        require(active + count <= 3000, 'Hay demasiadas tareas pendientes')
        require(db.execute("""select count(*) from jobs where account=? and status in
            ('queued','running','review','retry','publishing','failed')""", (account,)).fetchone()[0]
            + count <= 1500, 'Resuelve las tareas pendientes antes de añadir más')
        self.verify(2 * (reserved + size) + 32 * 1024**2)

    def insert(self, db, account, entry, job):
        return db.execute("""insert or ignore into jobs(id,account,source,object,status,size)
            values(?,?,?,?,'queued',?)""",
            (job, account, json.dumps(entry), object_id(entry),
             entry['size'])).rowcount

    def upload(self, account, name, size, stream, metadata=None):
        suffix = Path(name).suffix.lower()
        require(suffix in {*FORMATS,*CONVERT} and 0 < size <= MAX, 'Formato o tamaño no admitido')
        job = uuid.uuid4().hex
        part = self.work / (job + '.part')
        source = self.work / (job + suffix)
        entry = dict(size=size, suffix=suffix, name=Path(name).name[:160], upload=True)
        with self.lock, self.db() as db:
            self.capacity(db, account, size)
            if metadata:
                item = self.previews.resolve(account,metadata)
                require(item.get('metadata'))
                entry['tags'] = item['tags']
        try:
            entry['sha256'] = copy(stream, part, entry, lambda _: self.verify(size))
            with self.lock, self.db() as db:
                self.capacity(db, account, size)
                if self.insert(db, account, entry, job):
                    part.rename(source)
                    return {'added': 1}
                return {'added': 0}
        finally:
            part.unlink(missing_ok=True)

    def request(self, account, body):
        action = body['action']
        offset = body.get('offset', 0)
        require(type(offset) is int and 0 <= offset <= 10000000)
        if action == 'discover':
            page = discover(body)
            with self.lock, self.db() as db:
                return self.previews.save(db,account,page)
        with self.lock, self.db() as db:
            if action == 'selectionStatus':
                return self.previews.states(db,account,body.get('keys'))
            if action == 'importSelection':
                require(not self.indexing,'Comprobando la biblioteca')
                entries = self.previews.selection(db,account,body.get('keys'))
                self.capacity(db,account,sum(e['size'] for e in entries),len(entries))
                return {'added':sum(self.insert(db,account,e,uuid.uuid4().hex) for e in entries)}
            if action in ('search', 'enqueue', 'albums'):
                require(not self.provider_error, 'Revisa la configuración del catálogo de fuentes')
                where, args = self.search(db, account, body)
                if action == 'albums':
                    require(body.get('artist'))
                    groups = db.execute(f'''select album, count(*) as total,
                        sum(present) as present, sum(available) as available,
                        sum(case when available then bytes else 0 end) as bytes from (
                            select album, json_extract(data,'$.size') as bytes,
                            digest!='' and found as present, digest!='' and not found as available
                            from (select *,exists(select 1 from files f where
                                (f.digest=sources.digest or f.original=sources.digest)
                                and f.album=sources.album) as found from sources where {where})
                        ) group by album order by album limit 31 offset ?''', [*args,offset]).fetchall()
                    return dict(items=[dict(group) for group in groups[:30]],more=len(groups)>30)
                if action == 'enqueue':
                    require(not self.indexing, 'Comprobando la biblioteca')
                    ids = body.get('ids', [])
                    require(isinstance(ids, list) and len(ids) <= 1500)
                    albums = body.get('albums', [])
                    require(isinstance(albums, list) and len(albums) <= 200)
                    if albums:
                        require(body.get('artist') and not ids and all(isinstance(a,str) for a in albums))
                        where += ' and album in (' + ','.join('?' for _ in albums) + ')'
                        args.extend(albums)
                    if ids:
                        where = 'account=? and id in (' + ','.join('?' for _ in ids) + ')'
                        args = [account, *ids]
                    else:
                        require(any(body.get(k) for k in ('artist','album','playlist')))
                    rows = db.execute(f"""select data from sources where {where} and digest!=''
                        and not exists(select 1 from files f where (f.digest=sources.digest
                        or f.original=sources.digest) and f.album=sources.album) limit 1501""", args).fetchall()
                    entries = [json.loads(row[0]) for row in rows]
                    self.capacity(db, account, sum(e['size'] for e in entries), len(entries))
                    return {'added': sum(self.insert(db, account, e, uuid.uuid4().hex) for e in entries)}
                result = []
                for row in db.execute(f"""select *,exists(select 1 from files f where
                    (f.digest=sources.digest or f.original=sources.digest)
                    and f.album=sources.album) as present
                    from sources where {where} order by artist,album,rowid limit 41 offset ?""", [*args, offset]):
                    entry = json.loads(row['data'])
                    result.append(dict(id=row['id'], tags=entry['tags'], playlist=row['playlist'],
                                       size=entry.get('size', 0), license=entry.get('license', ''),
                                       state='metadata' if not row['digest'] else
                                       'present' if row['present'] else 'available'))
                return {'items': result[:40], 'more': len(result) > 40}
            if action == 'status':
                jobs = []
                for row in db.execute("""select * from jobs where account=?
                    order by created desc,rowid desc limit 31 offset ?""", (account, offset)):
                    source = json.loads(row['source'])
                    jobs.append(dict(id=row['id'], name=source.get('name') or source['tags']['title'],
                        tags=json.loads(row['tags']) or source.get('tags', {}), note=row['note'],
                        progress=row['progress'], status=row['status'], size=row['size'],
                        priority=row['priority'], attempts=row['attempts'], created=row['created']))
                totals = db.execute("""select count(*) as total,coalesce(sum(progress),0) as progress,
                    coalesce(sum(size),0) as bytes from jobs where account=? and
                    status in ('queued','running','publishing','retry')""", (account,)).fetchone()
                return dict(jobs=jobs[:30], more=len(jobs)>30, indexing=self.indexing,
                            free=max(0,shutil.disk_usage(self.library).free-self.reserve), **dict(totals))
            row = db.execute('select * from jobs where account=? and id=?', (account, body['id'])).fetchone()
            require(row, 'Trabajo no encontrado')
            job, status = row['id'], row['status']
            if action == 'cancel':
                require(status in ('running','queued','review','failed','retry'))
                db.execute("update jobs set status='cancelled',note='' where id=?", (job,))
                db.commit()
                if status != 'running':
                    self.clean(job)
            elif action == 'priority':
                require(status == 'queued')
                db.execute('update jobs set priority=1-priority where id=?', (job,))
            elif action in ('approve','retry'):
                require(status == ('review' if action == 'approve' else 'failed'))
                edits = body.get('tags', {}) if action == 'approve' else json.loads(row['edits'])
                if action == 'approve':
                    require(isinstance(edits, dict) and all(k in ('artist','albumartist','album','title',
                        'tracknumber','discnumber') and isinstance(v,str) and 0<len(v.strip())<=160
                        for k,v in edits.items()) and all(edits.get(k) for k in ('artist','title','album')))
                require(row['attempts'] < 6, 'Límite de intentos alcanzado')
                db.execute("""update jobs set status='queued',progress=0,note='',approved=?,edits=?
                    where id=?""", (int(action == 'approve' or row['approved']), json.dumps(edits), job))
            else:
                raise Problem('Acción desconocida')
            return {}

    def clean(self, job):
        for file in self.work.glob(job + '.*'):
            file.unlink(missing_ok=True)

    def recover(self, db, row):
        output = json.loads(row['output'])
        path = self.library / output['path']
        if path.resolve() == path and path.is_file() and sha(path) == output['digest']:
            remember(db,path,json.loads(row['tags']),output['digest'],json.loads(row['source'])['sha256'],output['fp'])
            db.execute("update jobs set status='done',progress=100 where id=?", (row['id'],))
            db.commit()
            self.clean(row['id'])
        else:
            db.execute("update jobs set status='queued',progress=0 where id=?", (row['id'],))

    def run(self):
        with self.lock, self.db() as db:
            if self.indexing:
                return False
            row = db.execute("""select * from jobs where status in ('queued','retry')
                order by priority desc,created,rowid limit 1""").fetchone()
            if not row:
                return False
            job = row['id']
            if row['attempts'] >= 6:
                db.execute("update jobs set status='failed',note='Límite de intentos' where id=?", (job,))
                return True
            db.execute("update jobs set status='running',attempts=attempts+1,note='' where id=?", (job,))
        try:
            self.process(row)
        except Exception as error:
            retryable = isinstance(error, (TimeoutError,ConnectionError))
            note = str(error) if isinstance(error, Problem) else (
                'Audio dañado, incompleto o incompatible' if isinstance(error, (ValueError, KeyError,
                 subprocess.SubprocessError)) else 'Comprueba el archivo, la fuente y el almacenamiento')
            with self.lock, self.db() as db:
                status = db.execute('select status from jobs where id=?',(job,)).fetchone()[0]
                if status == 'cancelled':
                    self.clean(job)
                elif status == 'publishing':
                    self.recover(db, db.execute('select * from jobs where id=?',(job,)).fetchone())
                elif status == 'running':
                    db.execute('update jobs set status=?,note=? where id=?',
                        ('retry' if retryable and row['attempts'] < 2 else 'failed', note, job))
        return True

    def process(self, row):
        job, account = row['id'], row['account']
        entry = json.loads(row['source'])
        original = self.work / (job + entry['suffix'])
        stage = self.work / (job + '.stage' + CONVERT.get(entry['suffix'],entry['suffix']))
        part = self.work / (job + '.part')
        cover = self.work / (job + '.jpg')

        def progress(value):
            with self.db() as db:
                require(db.execute("update jobs set progress=? where id=? and status='running'",
                                   (value,job)).rowcount)
            self.verify(entry['size'] + 16 * 1024**2)

        progress(2)
        for file in (stage, part):
            file.unlink(missing_ok=True)
        if entry.get('provider'):
            if not original.exists() or 'sha256' not in entry:
                digest = fetch_track(entry, part, cover, lambda n: progress(3 + 37*n//entry['size']))
                entry['sha256'] = digest
                with self.db() as db:
                    require(db.execute("update jobs set source=? where id=? and status='running'",
                                       (json.dumps(entry),job)).rowcount)
                part.replace(original)
        elif not entry.get('upload'):
            with self.db() as db:
                require(not self.provider_error and db.execute(
                    'select 1 from sources where account=? and id=?',
                    (account, hashlib.sha256(json.dumps(entry, sort_keys=True).encode()).hexdigest())
                ).fetchone(), 'La autorización de origen ya no está disponible')
        if not original.exists():
            require(not entry.get('upload'), 'Vuelve a subir el archivo')
            acquire(self.root, account, entry, part, lambda n: progress(3 + 37*n//entry['size']))
            part.rename(original)
        require(sha(original) == entry['sha256'], 'Integridad incorrecta')
        if entry.get('cover'):
            cover.unlink(missing_ok=True)
            acquire(self.root, account, entry['cover'], cover, lambda _: progress(42))
            with cover.open('rb') as stream:
                require(stream.read(3) == b'\xff\xd8\xff', 'Carátula JPEG no válida')
        progress(45)
        stage_audio(original, stage)
        edits = json.loads(row['edits'])
        defaults = entry.get('tags', {}) if entry.get('provider') else {}
        if not defaults:
            edits = {**entry.get('tags', {}), **edits}
        tags, fp, quality = analyze(stage, edits, cover if cover.exists() else None, defaults)
        progress(80)
        digest = sha(stage)
        label = fold(tags.get('artist','') + ' ' + tags.get('title',''))
        recording = tags.get('musicbrainz_trackid','')
        with self.lock, self.db() as db:
            require(db.execute("update jobs set tags=?,note=? where id=? and status='running'",
                               (json.dumps(tags), quality, job)).rowcount)
            hit = db.execute('''select * from files left join editions using(path) where digest=? or
                ((original=? or digest=?) and (? or (album=? and coalesce(release,'')=?
                and coalesce(disc,1)=? and coalesce(track,0)=?))) limit 1''',
                (digest, entry['sha256'], entry['sha256'], not (edits or defaults), tags.get('album',''),
                 tags.get('musicbrainz_albumid',''),number(tags.get('discnumber','')) or 1,
                 number(tags.get('tracknumber','')))).fetchone()
            if hit and Path(hit['path']).is_file() and stamp(Path(hit['path'])) == hit['stamp']:
                db.execute("update jobs set status='duplicate',progress=100,note=? where id=?",
                           ('Archivo ya presente · '+hit['album'],job))
                db.commit()
                self.clean(job)
                return
            similar = db.execute("""select * from files where label=? or (recording!='' and recording=?)
                or (fingerprint!='' and fingerprint=?) limit 1""", (label, recording, fp)).fetchone()
            missing = any(not tags.get(key,'').strip() for key in ('artist','album','title'))
            if missing or (similar and not row['approved']):
                note = 'Completa los metadatos' if missing else (
                    'Posible coincidencia con ' + similar['label'] + ' · ' + similar['album'] +
                    '. Confirma si es otra edición.')
                db.execute("update jobs set status='review',note=? where id=?", (note+' · '+quality,job))
                stage.unlink()
                return
            relative = destination(tags, digest, stage.suffix)
            path = self.library / relative
            directory = self.library
            for component in relative.parts[:-1]:
                directory /= component
                require(directory.resolve() == directory, 'Ruta de destino no segura')
                directory.mkdir(mode=0o750,exist_ok=True)
                require(directory.stat().st_dev == self.library.stat().st_dev)
            require(not path.is_symlink() and not path.exists(), 'El destino está ocupado')
            output = json.dumps(dict(path=str(relative),digest=digest,fp=fp))
            require(directory.stat().st_gid == os.getegid() or os.getuid()==0,
                    'El grupo de la biblioteca no coincide con el de publicación')
            os.chown(stage, -1, os.getegid())
            stage.chmod(0o640)
            with stage.open('rb') as stream:
                os.fsync(stream.fileno())
            db.execute("update jobs set status='publishing',output=?,progress=95 where id=?",(output,job))
            db.commit()
            try:
                os.link(stage,path)
            except OSError:
                db.execute("update jobs set status='failed',note='No se pudo publicar en el volumen' where id=?", (job,))
                return
            fd = os.open(path.parent,os.O_DIRECTORY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
            # The link points at the verified inode. Only restart recovery needs a second hash.
            remember(db,path,tags,digest,entry['sha256'],fp)
            db.execute("update jobs set status='done',progress=100 where id=?", (job,))
            db.commit()
            self.clean(job)
