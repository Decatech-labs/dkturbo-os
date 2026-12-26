import type { MusicTrack } from './catalog';

export type LibraryView =
  | 'home'
  | 'artists'
  | 'albums'
  | 'songs'
  | 'genres'
  | 'search'
  | 'favorites'
  | 'playlists'
  | 'artist'
  | 'album'
  | 'genre'
  | 'playlist'
  | 'history';

export interface LibraryItem {
  id: string;
  title: string;
  detail: string;
  artwork?: string;
  starred?: boolean;
  view: 'artist' | 'album' | 'genre' | 'playlist';
}

export interface LibraryPage {
  title?: string;
  items: LibraryItem[];
  tracks: MusicTrack[];
  more: boolean;
  recent?: LibraryItem[];
  count?: number;
  duration?: number;
  version?: string;
  artwork?: string;
  artist?: string;
}

export interface ServerQueue {
  tracks: MusicTrack[];
  current: string;
  position: number;
}
