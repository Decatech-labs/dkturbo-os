"""Generate DKturboOS's original instrumental test fixtures with Python 3 and FFmpeg."""

import argparse
import array
import ctypes
import math
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import wave
import zlib

ROOT = Path(__file__).resolve().parents[2] / 'apps/web'
TRACKS = (
    ('pulso', 12, 0, 'libmp3lame', 'mp3', '64k', 'Pulso'),
    ('orbita', 24, 2, 'aac', 'm4a', '96k', 'Órbita'),
    ('marea', 18, 5, 'flac', 'flac', '', 'Marea'),
    ('horizonte', 360, 7, 'aac', 'm4a', '32k', 'Horizonte'),
)
PALETTES = ((104, 70, 155), (176, 77, 104), (53, 108, 104), (54, 74, 136))


def artwork(destination, color, size=192):
    pixels = bytearray()
    for y in range(size):
        pixels.append(0)
        for x in range(size):
            radius = math.hypot(x * 192 / size - 100, y * 192 / size - 93)
            ring = abs((radius % 16) - 8) < 1 and radius < 69
            center = radius < 18
            tint = 0.63 + 0.36 * (x + y) / (size * 2)
            lift = 65 if ring or center else 0
            pixels.extend(min(255, round(channel * tint + lift)) for channel in color)

    def chunk(name, data):
        return struct.pack('!I', len(data)) + name + data + struct.pack('!I', zlib.crc32(name + data))

    destination.write_bytes(
        b'\x89PNG\r\n\x1a\n'
        + chunk(b'IHDR', struct.pack('!2I5B', size, size, 8, 2, 0, 0, 0))
        + chunk(b'IDAT', zlib.compress(pixels, 9))
        + chunk(b'IEND', b'')
    )


SAMPLE_RATE = 44100


def compose(destination, seconds, key):
    root = 110 * 2 ** (key / 12)
    notes = [root * 2 ** (step / 12) for step in (0, 7, 12, 15, 19, 15, 12, 7)]
    pulse = SAMPLE_RATE // 2
    # Precompute the short notes and reuse them over a slowly pulsing bass.
    arpeggio = [[0.10 * math.sin(math.tau * note * i / SAMPLE_RATE)
                  * math.exp(-8 * i / SAMPLE_RATE) for i in range(pulse)] for note in notes]
    with wave.open(str(destination), 'wb') as audio:
        audio.setparams((1, 2, SAMPLE_RATE, 0, 'NONE', 'not compressed'))
        for second in range(seconds):
            frame = array.array('h')
            for offset in range(SAMPLE_RATE):
                t = second + offset / SAMPLE_RATE
                note = arpeggio[(second * 2 + offset // pulse) % len(notes)][offset % pulse]
                bass = 0.11 * math.sin(math.tau * root * t) * (0.65 + 0.35 * math.cos(math.pi * t))
                fade = max(0, min(1, t / 0.12, (seconds - t) / 0.35))
                frame.append(round(32767 * (note + bass) * fade))
            if sys.byteorder != 'little':
                frame.byteswap()
            audio.writeframesraw(frame.tobytes())


def encode_macos(source, destination, extension, bitrate, lame_path):
    if extension != 'mp3':
        codec = 'aac' if extension == 'm4a' else 'flac'
        subprocess.run([
            'afconvert', '-f', 'm4af' if codec == 'aac' else 'flac', '-d', codec.ljust(4),
            *(['-b', str(int(bitrate[:-1]) * 1000)] if bitrate else []),
            str(source), str(destination),
        ], check=True)
        return

    lame = ctypes.CDLL(lame_path)
    lame.lame_init.restype = ctypes.c_void_p
    for name in ('lame_set_in_samplerate', 'lame_set_num_channels', 'lame_set_brate'):
        getattr(lame, name).argtypes = [ctypes.c_void_p, ctypes.c_int]
    lame.lame_init_params.argtypes = [ctypes.c_void_p]
    lame.lame_encode_buffer.argtypes = [
        ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p, ctypes.c_int,
    ]
    lame.lame_encode_flush.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int]
    lame.lame_close.argtypes = [ctypes.c_void_p]
    encoder = lame.lame_init()
    if not encoder:
        raise RuntimeError('No se pudo inicializar LAME')
    try:
        lame.lame_set_in_samplerate(encoder, SAMPLE_RATE)
        lame.lame_set_num_channels(encoder, 1)
        lame.lame_set_brate(encoder, int(bitrate[:-1]))
        if lame.lame_init_params(encoder) < 0:
            raise RuntimeError('LAME rechazó los parámetros')
        output = ctypes.create_string_buffer(16384)
        with wave.open(str(source), 'rb') as audio, destination.open('wb') as file:
            while samples := audio.readframes(4096):
                size = lame.lame_encode_buffer(encoder, samples, samples, len(samples) // 2, output, len(output))
                if size < 0:
                    raise RuntimeError(f'LAME devolvió {size}')
                file.write(output.raw[:size])
            size = lame.lame_encode_flush(encoder, output, len(output))
            if size < 0:
                raise RuntimeError(f'LAME devolvió {size}')
            file.write(output.raw[:size])
    finally:
        lame.lame_close(encoder)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ffmpeg', default='ffmpeg')
    parser.add_argument('--macos-lame', help='Use afconvert and the supplied libmp3lame on macOS')
    args = parser.parse_args()
    fixtures = ROOT / 'src/apps/music/fixtures'
    art = ROOT / 'public/music-art'
    fixtures.mkdir(parents=True, exist_ok=True)
    art.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as temp:
        for (name, seconds, key, encoder, extension, bitrate, title), color in zip(TRACKS, PALETTES):
            wav = Path(temp) / 'source.wav'
            output = fixtures / f'{name}.{extension}'
            compose(wav, seconds, key)
            if args.macos_lame:
                encode_macos(wav, output, extension, bitrate, args.macos_lame)
            else:
                subprocess.run([
                    args.ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-i', str(wav),
                    '-metadata', f'title={title}', '-metadata', 'artist=DKturboOS',
                    '-metadata', 'album=Laboratorio PWA', '-c:a', encoder,
                    *(['-b:a', bitrate] if bitrate else ['-sample_fmt', 's16']), str(output),
                ], check=True)
            artwork(art / f'{name}.png', color)
    artwork(art / 'icon.png', PALETTES[0], 512)


if __name__ == '__main__':
    main()
