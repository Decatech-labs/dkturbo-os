"""Inspect and optionally tag an isolated copy. Only a fixed set of audio demuxers is allowed."""
import base64
import hashlib
import json
import re
import shutil
import subprocess
import sys
import unicodedata
from pathlib import Path

FORMATS = {'.mp3': 'mp3', '.flac': 'flac', '.m4a': 'mov', '.ogg': 'ogg', '.opus': 'ogg'}
FIELDS = ('artist', 'albumartist', 'album', 'title', 'discnumber', 'tracknumber',
          'musicbrainz_trackid', 'musicbrainz_albumid', 'date', 'genre')


def fold(value):
    return ''.join(c for c in unicodedata.normalize('NFD', value.casefold())
                   if not unicodedata.combining(c)).strip()


def part(text):
    return re.sub(r'[^\w ()&+,.-]', '_', text, flags=re.UNICODE).strip('. ')[:52] or '_'


def number(text):
    return int(text.split('/')[0]) if re.fullmatch(r'\d{1,4}(/\d{1,4})?', text) else 0


def destination(tags, digest, suffix):
    artist = part(tags.get('albumartist') or tags['artist'])
    album = part(tags['album'])
    disc = number(tags.get('discnumber', '')) or 1
    track = number(tags.get('tracknumber', ''))
    return Path('DK', artist, album, f'CD {disc:02}',
                f'{track:02} - {part(tags["title"])} [{digest[:16]}]{suffix}')


def inspect(path, edits, cover, defaults=None):
    import mutagen
    from mutagen.flac import FLAC, Picture
    from mutagen.id3 import APIC, ID3
    from mutagen.mp4 import MP4, MP4Cover

    audio = mutagen.File(path, easy=True)
    if audio is None or not 0 < audio.info.length <= 7200 or getattr(audio.info, 'sample_rate', 48000) < 8000:
        raise ValueError()
    formats = {'EasyMP3': '.mp3', 'EasyMP4': '.m4a', 'FLAC': '.flac',
               'OggOpus': '.opus', 'OggVorbis': '.ogg'}
    suffix = formats[type(audio).__name__]
    if path.suffix.lower() != suffix:
        raise ValueError()
    changed = False
    fallback = {k:v for k,v in (defaults or {}).items() if not audio.get(k) or not str(audio[k][0]).strip()}
    for field, value in {**fallback, **(edits or {})}.items():
        if field in FIELDS and value and (field not in audio or str(audio[field][0]) != value):
            audio[field] = value
            changed = True
    if changed:
        audio.save()
    tags = {key: str(audio[key][0])[:160] for key in FIELDS if key in audio and audio[key]}
    if cover:
        image = Path(cover).read_bytes()
        if suffix == '.mp3':
            frames = ID3(path)
            if not frames.getall('APIC'):
                frames.add(APIC(mime='image/jpeg', type=3, data=image))
                frames.save(path)
        elif suffix in ('.flac', '.ogg', '.opus'):
            file = FLAC(path) if suffix == '.flac' else audio
            if not (file.pictures if suffix == '.flac' else
                    file.get('metadata_block_picture') or file.get('coverart')):
                picture = Picture()
                picture.type, picture.mime, picture.data = 3, 'image/jpeg', image
                if suffix == '.flac':
                    file.add_picture(picture)
                else:
                    file['metadata_block_picture'] = base64.b64encode(picture.write()).decode('ascii')
                file.save()
        elif suffix == '.m4a':
            file = MP4(path)
            if 'covr' not in file:
                file['covr'] = [MP4Cover(image, imageformat=MP4Cover.FORMAT_JPEG)]
                file.save()
    return tags, round(audio.info.length, 2), round(getattr(audio.info, 'bitrate', 0) / 1000)


CONVERT = {'.mp4': '.m4a', '.wav': '.flac'}
LIMITS = ['prlimit', '--as=805306368', '--cpu=90', '--fsize=285212672', '--']


def stage_audio(original, stage):
    if original.suffix not in CONVERT:
        shutil.copyfile(original, stage)
        return
    # Studio MP4 exports only need an audio remux. Keep PCM lossless in FLAC.
    wav = original.suffix == '.wav'
    source = [
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-f',
        'wav' if wav else 'mov',
        '-i',
        str(original),
    ]
    probe = subprocess.run(
        LIMITS
        + [
            'ffprobe',
            *source,
            '-select_streams',
            'a:0',
            '-show_entries',
            'stream=codec_name,duration',
            '-of',
            'json',
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        timeout=20,
        check=True,
    )
    stream = next(iter(json.loads(probe.stdout).get('streams', [])), {})
    allowed = ('pcm_s16le', 'pcm_s24le') if wav else ('aac', 'alac')
    if stream.get('codec_name') not in allowed or not 0 < float(stream.get('duration', 0)) <= 7200:
        raise ValueError()
    subprocess.run(
        LIMITS
        + [
            'ffmpeg',
            '-nostdin',
            '-xerror',
            *source,
            '-map',
            '0:a:0',
            '-map_metadata',
            '0',
            '-c:a',
            'flac' if wav else 'copy',
            '-threads',
            '1',
            '-n',
            str(stage),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=True,
        timeout=120,
    )


def analyze(path, edits=None, cover=None, defaults=None):
    command = LIMITS
    result = subprocess.run(
        command + [sys.executable, '-B', __file__, str(path)],
        input=json.dumps([edits, str(cover) if cover else None, defaults]).encode(),
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        check=True,
        timeout=30,
    )
    tags, duration, bitrate = json.loads(result.stdout)
    # Force the actual demuxer. No HLS, playlists, archives or URL protocols.
    source = command + ['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-max_alloc', '67108864',
                        '-threads', '1', '-protocol_whitelist', 'file', '-f', FORMATS[path.suffix.lower()],
                        '-i', str(path), '-map', '0:a:0', '-vn', '-sn', '-dn', '-threads', '1']
    result = subprocess.run(source + ['-progress', 'pipe:1', '-nostats', '-stats_period', '10',
                                      '-t', '7201', '-f', 'null', '-'],
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=120, check=True)
    lengths = re.findall(rb'out_time_us=(\d+)', result.stdout)
    measured = int(lengths[-1]) / 1e6 if lengths else 0
    if not measured or abs(measured - duration) > max(1, duration * .02):
        raise ValueError()
    fingerprint = ''
    if duration >= 10:
        fp = subprocess.run(source + ['-t', '120', '-ac', '1', '-ar', '11025',
                                       '-f', 'chromaprint', '-'], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            timeout=45, check=True).stdout
        if len(fp) > 10:
            fingerprint = hashlib.sha256(fp).hexdigest()
    return tags, fingerprint, f'{path.suffix[1:].upper()} · {duration:g} s · {bitrate} kb/s'


if __name__ == '__main__':
    print(json.dumps(inspect(Path(sys.argv[1]), *json.load(sys.stdin))))
