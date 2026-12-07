// Opening a song by id, in the renderer: bundled lessons (our alphaTex) and imported
// Guitar Pro files (bytes from the main process) go through the same path:
// Score → convertScore() → ConvertedSong.

import type { ProfileId } from '../../../shared/store-types';
import { LESSON_TEX } from '../music/lessons';
import { LESSONS } from '../music/songs';
import { type Score, SongError, convertScore, loadScore, loadTex } from './convert';
import type { ConvertedSong, Difficulty } from './types';

export function isBundledSong(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(LESSON_TEX, id);
}

/** The alphaTab score of a song (bundled or imported). Throws SongError. */
export async function loadSongScore(
  id: string,
  profileId: ProfileId | null | undefined,
): Promise<{ score: Score; source: 'bundled' | 'imported'; fileName?: string }> {
  if (isBundledSong(id)) return { score: loadTex(LESSON_TEX[id]!), source: 'bundled' };
  if (!profileId) throw new SongError('bad-file');
  let bytes: Uint8Array;
  try {
    bytes = await window.fretwork.songs.read(profileId, id);
  } catch {
    throw new SongError('bad-file');
  }
  return { score: loadScore(bytes), source: 'imported' };
}

export interface OpenSongOptions {
  profileId?: ProfileId | null;
  trackIndex?: number;
  difficulty?: Difficulty;
}

/** Loads and converts a song. Throws SongError (with one plain sentence) on any problem. */
export async function openSong(
  id: string,
  opts: OpenSongOptions = {},
): Promise<{ score: Score; song: ConvertedSong }> {
  const { score, source } = await loadSongScore(id, opts.profileId);
  const song = convertScore(score, {
    id,
    source,
    trackIndex: opts.trackIndex,
    difficulty: opts.difficulty,
  });
  if (source === 'bundled') {
    const lesson = LESSONS.find((l) => l.id === id);
    if (lesson) {
      song.title = lesson.title;
      song.artist = lesson.artist;
    }
  }
  return { score, song };
}
