export interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  artwork: string;
  url: string;
  downloadUrl?: string;
  starred?: boolean;
  type: string;
  format: string;
  duration: number;
  bitrate?: number;
}

export interface MusicProvider {
  tracks: readonly MusicTrack[];
}

const track = (
  id: string,
  title: string,
  file: string,
  type: string,
  format: string,
  duration: number,
  bitrate?: number,
) => ({
  id,
  title,
  artist: 'DKturboOS',
  album: 'Laboratorio PWA',
  artwork: `/music-art/${id}.png`,
  url: `/api/music/tracks/${id}`,
  file,
  type,
  format,
  duration,
  ...(bitrate === undefined ? {} : { bitrate }),
});

export const fixtures = [
  track('pulso', 'Pulso', 'pulso.mp3', 'audio/mpeg', 'MP3', 12, 64),
  track('orbita', 'Órbita', 'orbita.m4a', 'audio/mp4', 'AAC', 24, 96),
  track('marea', 'Marea', 'marea.flac', 'audio/flac', 'FLAC', 18),
  track('horizonte', 'Horizonte', 'horizonte.m4a', 'audio/mp4', 'AAC', 360, 32),
];

export const fixtureProvider: MusicProvider = { tracks: fixtures };
