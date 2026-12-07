// The Play screen's hash options: `#/play?song=<id>&track=<n>&level=<difficulty>`.
// `lesson=<id>` (used by the Chords page for bundled lessons) is read as `song=<id>`.

import { hashParams, hrefFor } from '../app/routes';
import { type Difficulty, type PlayLink, isDifficulty } from './types';

const SONG_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function isSongId(value: unknown): value is string {
  return typeof value === 'string' && SONG_ID.test(value);
}

export function playHref(link: PlayLink): string {
  const q = new URLSearchParams({ song: link.songId });
  if (link.trackIndex !== undefined && link.trackIndex >= 0)
    q.set('track', String(link.trackIndex));
  if (link.difficulty) q.set('level', link.difficulty);
  return `${hrefFor('play')}?${q.toString()}`;
}

/** The song, track and level from a Play hash; null without a valid song id. */
export function parsePlayLink(hash: string): PlayLink | null {
  const p = hashParams(hash);
  const songId = p.get('song') ?? p.get('lesson');
  if (!isSongId(songId)) return null;
  const link: PlayLink = { songId };
  const track = Number(p.get('track'));
  if (p.has('track') && Number.isInteger(track) && track >= 0 && track < 1000)
    link.trackIndex = track;
  const level = p.get('level');
  if (isDifficulty(level)) link.difficulty = level as Difficulty;
  return link;
}

/** The Import screen showing one song's summary: `#/import?song=<id>`. */
export function importSongHref(songId: string): string {
  return `${hrefFor('import')}?song=${encodeURIComponent(songId)}`;
}
