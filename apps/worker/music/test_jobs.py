import io
import json
import os
import shutil
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from jobs import Queue, sha
from media import inspect
from providers import ApprovedConnection, Problem, local, remote

FIXTURES = Path('/fixtures')
TAGS = dict(artist='Ártista', album='Colección', title='Uno', tracknumber='1', discnumber='2')


class ImportTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        for directory in ('library', 'inbox/sources/alice', 'quarantine'):
            (self.root / directory).mkdir(parents=True)
        (self.root / '.dk-volume').write_text('test')
        self.queue = Queue(self.root, 'test', 1)
        self.queue.refresh()
        self.addCleanup(lambda: self.queue.guard.close())

    def upload(self, name='pulso.mp3'):
        data = (FIXTURES / name).read_bytes()
        return self.queue.upload('alice', '../../' + name, len(data), io.BytesIO(data))

    def jobs(self):
        return self.queue.request('alice', dict(action='status'))['jobs']

    def manifest(self):
        entries = []
        for i,name in enumerate(('pulso.mp3','marea.flac','orbita.m4a')):
            path = self.root / 'inbox/sources/alice' / name
            shutil.copyfile(FIXTURES / name,path)
            entries.append(dict(account='alice', file=name, size=path.stat().st_size,
                sha256=sha(path), license='own', playlist='Ruta', tags=dict(TAGS, title=str(i))))
        entries.append(dict(account='alice',tags=TAGS))
        (self.root / 'sources.jsonl').write_text('\n'.join(map(json.dumps,entries)))
        self.queue.refresh()

    def test_collection_parallel_and_restart(self):
        self.manifest()
        items = self.queue.request('alice',dict(action='search',q='artista'))['items']
        self.assertEqual(len(items),4)
        self.assertEqual(items[-1]['state'],'metadata')
        self.assertFalse(self.queue.request('bob',dict(action='search'))['items'])
        self.assertEqual(self.queue.request('alice',dict(action='enqueue',playlist='Ruta'))['added'],3)
        self.assertEqual(self.queue.request('alice',dict(action='enqueue',album='Colección'))['added'],0)
        with self.queue.db() as db:
            db.execute("update jobs set status='running'")
        self.queue.guard.close()
        self.queue = Queue(self.root,'test',1)
        self.queue.refresh()
        with ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(lambda _:self.queue.run(),range(3)))
        self.assertTrue(all(j['status']=='done' for j in self.jobs()),self.jobs())
        for file in self.queue.library.rglob('*.*'):
            self.assertEqual(inspect(file,None,None)[0]['album'],TAGS['album'])
        self.assertEqual(len(list(self.queue.library.rglob('*.*'))),3)
        self.assertEqual(self.queue.request('alice',dict(action='enqueue',artist='Ártista'))['added'],0)

    def test_upload_review_duplicate_and_isolation(self):
        self.upload()
        self.assertEqual(self.upload()['added'],0)
        job = self.jobs()[0]['id']
        with self.assertRaises(Problem):
            self.queue.request('bob',dict(action='cancel',id=job))
        self.queue.run()
        self.assertEqual(self.jobs()[0]['status'],'review')
        self.queue.request('alice',dict(action='approve',id=job,tags=TAGS))
        self.queue.run()
        self.assertEqual(self.jobs()[0]['status'],'done')
        self.upload()
        self.queue.run()
        self.assertEqual(self.jobs()[0]['status'],'duplicate')
        self.assertEqual(len(list(self.queue.library.rglob('*.mp3'))),1)

    def test_crash_after_link(self):
        self.manifest()
        self.queue.request('alice',dict(action='enqueue',artist='Ártista'))
        with patch('jobs.remember',side_effect=SystemExit):
            with self.assertRaises(SystemExit):
                self.queue.run()
        self.queue.guard.close()
        self.queue = Queue(self.root,'test',1)
        self.assertEqual(sum(j['status']=='done' for j in self.jobs()),1)
        self.assertEqual(len(list(self.queue.library.rglob('*.*'))),1)

    def test_bad_audio_cancel_and_priority(self):
        self.queue.upload('alice','fake.mp3',4,io.BytesIO(b'fake'))
        self.upload()
        second = self.jobs()[0]['id']
        self.queue.request('alice',dict(action='priority',id=second))
        self.queue.run()
        self.assertEqual(self.jobs()[0]['status'],'review')
        self.queue.request('alice',dict(action='cancel',id=second))
        self.queue.run()
        self.assertEqual(self.jobs()[1]['status'],'failed')
        self.assertFalse(list(self.queue.library.rglob('*')))
        with self.assertRaises(Problem):
            self.queue.upload('alice','partial.mp3',10,io.BytesIO(b'ab'))

    def test_storage_and_providers(self):
        with self.assertRaises(Problem):
            self.queue.verify(10**18)
        (self.root / '.dk-volume').unlink()
        with self.assertRaises(FileNotFoundError):
            self.upload()
        with self.assertRaises(Problem):
            local(self.root,'alice','../../../etc/passwd')
        with patch.dict(os.environ,MUSIC_SOURCE_HOSTS='example.org'):
            for url in ('file:///etc/passwd','https://example.org@127.0.0.1/a',
                        'https://example.org:443/a','https://example.org/../../a',
                        'http://example.org/a','https://example.org.evil/a'):
                with self.assertRaises(Problem):
                    remote(url)
            with patch('socket.getaddrinfo',return_value=[(0,0,0,0,('169.254.169.254',443))]):
                with self.assertRaises(Problem):
                    ApprovedConnection('example.org').connect()

    def test_same_recording_other_album_and_offered_files(self):
        from catalogue import entries
        from media import inspect
        base = self.root / 'inbox/sources/alice'
        path = base / 'sample.mp3'
        shutil.copyfile(FIXTURES/'pulso.mp3',path)
        inspect(path, TAGS, None)
        first = list(entries(base,'alice','Viaje'))[0]
        second = dict(first, tags=dict(first['tags'],album='Directo'))
        manifest = self.root / 'sources.jsonl'
        manifest.write_text(json.dumps(first)+'\n'+json.dumps(second))
        self.queue.refresh()
        groups = self.queue.request('alice',dict(action='albums',artist='Ártista'))
        self.assertEqual(len(groups['items']),2)
        self.assertEqual(groups['items'][0]['available'],1)
        self.queue.request('alice',dict(action='enqueue',artist='Ártista',albums=['Colección']))
        self.queue.run()
        self.assertEqual(self.jobs()[0]['status'],'done')
        self.assertEqual(self.queue.request('alice',dict(action='enqueue',album='Directo'))['added'],1)
        self.queue.run()
        self.assertEqual(self.jobs()[0]['status'],'review')
        self.queue.request('alice',dict(action='approve',id=self.jobs()[0]['id'],tags=second['tags']))
        self.queue.run()
        self.assertEqual(self.jobs()[0]['status'],'done')
        self.assertEqual(len(list(self.queue.library.rglob('*.mp3'))),2)
        self.assertEqual(sha(path),first['sha256'])

    def test_https_objects_are_pinned_to_catalogue_and_digest(self):
        from unittest.mock import MagicMock
        path = FIXTURES / 'pulso.mp3'
        url = 'https://example.org/pulso.mp3'
        source = dict(account='alice',url=url,license='CC0',tags=TAGS,
                      size=path.stat().st_size,sha256=sha(path))
        (self.root / 'sources.jsonl').write_text(json.dumps(source))
        with patch.dict(os.environ,MUSIC_SOURCE_HOSTS='example.org'), patch('providers.ApprovedConnection') as client:
            self.queue.refresh()
            self.assertFalse(self.queue.request('alice',dict(action='search',q=url+'?secret'))['items'])
            hit = self.queue.request('alice',dict(action='search',q=url))['items'][0]
            self.assertNotIn('url',hit)
            self.queue.request('alice',dict(action='enqueue',ids=[hit['id']]))
            response = MagicMock(status=302)
            response.getheader.side_effect = lambda name,default=None: str(source['size']) if name=='Content-Length' else default
            client.return_value.getresponse.return_value.__enter__.return_value=response
            self.queue.run()
            job=self.jobs()[0]
            self.assertEqual(job['status'],'failed')
            self.assertEqual(client.return_value.request.call_count,1)
            response.status=200
            response.read.side_effect=io.BytesIO(bytes(source['size'])).read
            self.queue.request('alice',dict(action='retry',id=job['id']))
            self.queue.run()
            self.assertIn('SHA-256',self.jobs()[0]['note'])
            response.read.side_effect=io.BytesIO(path.read_bytes()).read
            self.queue.request('alice',dict(action='retry',id=job['id']))
            self.queue.run()
            self.assertEqual(self.jobs()[0]['status'],'done')

    def test_mixed_artist_album_and_symlink(self):
        self.manifest()
        manifest=self.root / 'sources.jsonl'
        rows=[json.loads(line) for line in manifest.read_text().splitlines()]
        for i,row in enumerate(rows):
            row['tags'].update(artist=str(i),albumartist='Varios')
        manifest.write_text('\n'.join(map(json.dumps,rows)))
        self.queue.refresh()
        self.assertEqual(self.queue.request('alice',dict(action='enqueue',albumArtist='Varios',
                                                        album='Colección'))['added'],3)
        (self.queue.library / 'DK').symlink_to(self.root/'inbox')
        self.queue.run()
        self.assertIn('Ruta de destino',self.jobs()[-1]['note'])
        self.assertFalse((self.root/'inbox'/'Varios').exists())

    def test_collection_preview_and_license_change(self):
        import hashlib
        from unittest.mock import MagicMock

        data = (FIXTURES / 'pulso.mp3').read_bytes()
        meta = {
            'identifier': 'mix',
            'mediatype': 'audio',
            'creator': 'Grupo',
            'title': 'Prueba',
            'licenseurl': 'https://creativecommons.org/publicdomain/zero/1.0/',
        }
        file = {
            'name': '01.mp3',
            'source': 'original',
            'size': len(data),
            'sha1': hashlib.sha1(data).hexdigest(),
            'title': 'Entrada',
        }
        info = {
            'metadata': meta,
            'd1': 'ia800001.us.archive.org',
            'dir': '/7/items/mix',
            'files': [file, dict(file, name='02.mp3', private='true'), dict(file, name='03.wma')],
        }
        req = {'action': 'discover', 'q': 'https://archive.org/playlist/mix'}
        with patch('discovery.api', return_value=info), patch('discovery.ApprovedConnection') as client:
            items = self.queue.request('alice', req)['items']
            self.assertEqual(len(items), 3)
            self.assertNotIn('host', items[0])
            self.assertFalse(any('key' in item for item in items[1:]))
            add = {'action': 'importSelection', 'keys': [items[0]['key']] * 2}
            with self.assertRaises(Problem):
                self.queue.request('bob', add)
            self.assertEqual(self.queue.request('alice', add)['added'], 1)
            self.assertEqual(self.queue.request('alice', add)['added'], 0)
            status = {'action': 'selectionStatus', 'keys': [items[0]['key']]}
            self.assertEqual(self.queue.request('alice', status)[items[0]['key']], 'pending')
            self.assertEqual(self.queue.request('bob', req)['items'][0]['state'], 'missing')
            license_url = meta.pop('licenseurl')
            self.queue.run()
            self.assertEqual(self.jobs()[0]['status'], 'failed')
            client.assert_not_called()
            meta['licenseurl'] = license_url
            response = MagicMock(status=200)
            response.getheader.side_effect = lambda name, default=None: default
            client.return_value.getresponse.return_value.__enter__.return_value = response
            for body, expected in ((bytes(len(data)), 'failed'), (data, 'done')):
                response.read.side_effect = io.BytesIO(body).read
                self.queue.request('alice', {'action': 'retry', 'id': self.jobs()[0]['id']})
                self.queue.run()
                self.assertEqual(self.jobs()[0]['status'], expected, self.jobs())
            self.assertEqual(self.queue.request('bob', req)['items'][0]['state'], 'present')

    def test_untrusted_link_and_provider_host(self):
        from discovery import link, response

        for url in (
            'https://archive.org.evil/details/id',
            'https://x@archive.org/details/id',
            'https://archive.org/download/id/%2e%2e/f',
            'http://127.0.0.1/',
            'https://musicbrainz.org:443/artist/test',
            'https://youtube.com/playlist?list=x',
        ):
            with self.assertRaises(Problem):
                link(url)
        with self.assertRaises(Problem), response('ia123.archive.org.evil', '/sample'):
            self.fail()

    def test_musicbrainz_link_and_lossless_staging(self):
        import wave

        album = '0ab4adb5-1752-4584-a09f-cc02941dc2ec'
        recording = '12345678-aaaa-bbbb-cccc-123456789012'
        release = {
            'title': 'Disco',
            'artist-credit': [{'name': 'Grupo'}],
            'media': [
                {
                    'position': 2,
                    'tracks': [{'title': 'Tema', 'position': 3, 'recording': {'id': recording}}],
                }
            ],
        }
        req = {'action': 'discover', 'q': 'https://musicbrainz.org/release/' + album}
        with patch('discovery.api', return_value=release):
            item = self.queue.request('alice', req)['items'][0]
            key = item['key']
            with self.assertRaises(Problem):
                self.queue.request('alice', {'action': 'importSelection', 'keys': [key]})
            data = (FIXTURES / 'orbita.m4a').read_bytes()
            with self.assertRaises(Problem):
                self.queue.upload('bob', 'export.mp4', len(data), io.BytesIO(data), key)
            self.queue.upload('alice', 'export.mp4', len(data), io.BytesIO(data), key)
            self.queue.run()
            self.assertEqual(self.jobs()[0]['status'], 'done', self.jobs())
            tags = inspect(next(self.queue.library.rglob('*.m4a')), None, None)[0]
            self.assertEqual(tags['musicbrainz_trackid'], recording)
            self.assertEqual(tags['musicbrainz_albumid'], album)
            with self.queue.db() as db:
                db.execute('delete from editions')
            self.queue.refresh()
            self.assertEqual(self.queue.request('alice', req)['items'][0]['state'], 'present')
            other = dict(req, q=req['q'].replace(album, '11111111-aaaa-4444-cccc-123456789012'))
            self.assertEqual(self.queue.request('alice', other)['items'][0]['state'], 'possible')
        pcm = io.BytesIO()
        with wave.open(pcm, 'wb') as stream:
            stream.setparams((1, 2, 44100, 0, 'NONE', 'NONE'))
            stream.writeframes(bytes(88200))
        self.queue.upload('alice', 'test.wav', len(pcm.getvalue()), io.BytesIO(pcm.getvalue()))
        self.queue.run()
        self.assertEqual(self.jobs()[0]['status'], 'review', self.jobs())
        self.queue.request('alice', {'action': 'approve', 'id': self.jobs()[0]['id'], 'tags': TAGS})
        self.queue.run()
        self.assertTrue(list(self.queue.library.rglob('*.flac')), self.jobs())
