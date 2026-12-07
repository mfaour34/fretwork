// Saving a song practice as it goes (M4 carry-over): the Play screen saves a little after
// each change, at least every few seconds while playing, when the window closes and on
// leaving. One practice counts as one play however often it is saved; later saves only
// update the scores and "played to the end". Pure.

import type { ChordProgressDoc } from '../../../shared/store-types';
import { recordSongPlay } from './progress';
import { type SongSession, passScore } from './song-results';
import type { StepResult } from './song-practice';

/** A save is written this long after the last change… */
export const SONG_SAVE_AFTER_MS = 2000;
/** …and at least this often while the player keeps playing. */
export const SONG_SAVE_MAX_WAIT_MS = 10_000;

/** What this practice has saved so far. */
export interface SongSaveMark {
  /** The play was counted (the first save). */
  counted: boolean;
  /** What the last save wrote, to skip saving the same again. */
  last: string | null;
}

export const NO_SONG_SAVE: SongSaveMark = { counted: false, last: null };

export interface SongPlayRecord {
  id: string;
  title?: string;
  score: number;
  completed: boolean;
}

/** Something was played in these passes (a step heard, missed or skipped). */
export function somethingPlayed(passes: readonly (readonly StepResult[])[]): boolean {
  return passes.some((p) => p.some((r) => r.outcome !== 'pending' && r.outcome !== 'auto'));
}

/** The play to save for a session, or null when nothing was played. */
export function songPlayOf(s: SongSession): SongPlayRecord | null {
  if (!somethingPlayed(s.passes)) return null;
  const scores = s.passes.map((p) => passScore(s.steps, p)).filter((x): x is number => x !== null);
  return {
    id: s.songId,
    title: s.title,
    score: scores[scores.length - 1] ?? 0,
    completed: s.completed,
  };
}

/**
 * The save to write now, if any: nothing when nothing was played or nothing changed since
 * the last save. `again` saves after the first don't count another play.
 */
export function nextSongSave(
  s: SongSession,
  mark: SongSaveMark,
): { play: SongPlayRecord; again: boolean; mark: SongSaveMark } | null {
  const play = songPlayOf(s);
  if (!play) return null;
  const key = `${play.score}|${play.completed}`;
  if (mark.counted && mark.last === key) return null;
  return { play, again: mark.counted, mark: { counted: true, last: key } };
}

/** Records a save of the practice; `again` keeps the play count as it is. */
export function recordSongSave(
  doc: ChordProgressDoc,
  play: SongPlayRecord,
  again: boolean,
  now: Date = new Date(),
): ChordProgressDoc {
  const before = doc.songs?.find((x) => x.id === play.id)?.plays;
  const next = recordSongPlay(doc, play, now);
  if (!again || before === undefined) return next;
  return {
    ...next,
    songs: (next.songs ?? []).map((x) => (x.id === play.id ? { ...x, plays: before } : x)),
  };
}
