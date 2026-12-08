// The learning path the Chords page and Home show (plan section 9): four stages, each a few
// chords, with the songs that open up along the way. Where the player is ("You are here"),
// what each locked chord needs in plain words, and a one-line summary for Home. Pure.

import type { ChordProgressDoc } from '../../../shared/store-types';
import { CHORD_PATH, type ChordName, OPEN_PATH, POWER_PATH } from '../music/chords';
import { type SongStatus, songsForPlayer } from '../music/songs';
import {
  MASTERED_PER_MINUTE,
  type PathChord,
  UNLOCK_PER_MINUTE,
  bestOf,
  masteredChords,
  pathStates,
} from './progress';
import { listWords } from './day-plan';

export interface StageDef {
  /** "Stage 1" */
  name: string;
  /** "A · D · E", "Power chords" */
  title: string;
  /** One line: what the stage brings. */
  note: string;
  chords: readonly ChordName[];
}

/** The stages of the chord path (plan 9.2-9.5): their chords follow OPEN_PATH, POWER_PATH. */
export const STAGES: readonly StageDef[] = [
  { name: 'Stage 1', title: 'A · D · E', note: 'Your first three chords', chords: ['A', 'D', 'E'] },
  {
    name: 'Stage 2',
    title: 'Em · Am · Dm',
    note: 'Adds the minor chords',
    chords: ['Em', 'Am', 'Dm'],
  },
  { name: 'Stage 3', title: 'C · G', note: 'Adds C and G', chords: ['C', 'G'] },
  {
    name: 'Stage 4',
    title: 'Power chords',
    note: 'For the electric sound',
    chords: ['F5', 'Bb5', 'Ab5', 'Db5'],
  },
];

export type StageState = 'done' | 'current' | 'open' | 'locked';

export interface StageView extends StageDef {
  index: number;
  state: StageState;
  path: PathChord[];
  mastered: number;
  /** The songs whose last new chord is in this stage, ready ones first. */
  songs: SongStatus[];
  /** For a locked stage: what opens it ("30 clean changes a minute between D and E"). */
  unlock: string | null;
}

export interface PathView {
  stages: StageView[];
  /** The stage marked "You are here". */
  current: number;
  /** The next chord to unlock and how, or null when every chord is open. */
  next: { chord: ChordName; pair: [ChordName, ChordName]; best: number } | null;
}

/** The stage a chord belongs to. */
export function stageOf(chord: ChordName): number {
  return Math.max(
    0,
    STAGES.findIndex((s) => s.chords.includes(chord)),
  );
}

/**
 * The change that opens a chord: the chord before it on the path, with the one before that.
 * A chord opens when the chord before it reaches UNLOCK_PER_MINUTE in one-minute changes,
 * so these two are the natural pair to time. Null for A and D (open from the start).
 */
export function unlockPair(chord: ChordName): [ChordName, ChordName] | null {
  const open = OPEN_PATH.indexOf(chord);
  if (open >= 0) return open < 2 ? null : [OPEN_PATH[open - 2]!, OPEN_PATH[open - 1]!];
  const power = POWER_PATH.indexOf(chord);
  if (power < 0) return null;
  if (power < 2) return [OPEN_PATH[OPEN_PATH.length - 2]!, OPEN_PATH[OPEN_PATH.length - 1]!];
  return [POWER_PATH[power - 2]!, POWER_PATH[power - 1]!];
}

/** "30 clean changes a minute between D and E" */
export function unlockWords(chord: ChordName): string | null {
  const pair = unlockPair(chord);
  return pair
    ? `${UNLOCK_PER_MINUTE} clean changes a minute between ${pair[0]} and ${pair[1]}`
    : null;
}

/** Open by the path's own rule (not by having been practised from a set). */
function onPath(doc: ChordProgressDoc, chord: ChordName): boolean {
  const pair = unlockPair(chord);
  if (!pair) return true;
  const prev = pair[1];
  return onPath(doc, prev) && bestOf(doc, prev) >= UNLOCK_PER_MINUTE;
}

/** The stage the chord's songs belong to: the stage of their latest chord on the path. */
function songStageIndex(song: SongStatus): number {
  const last = song.song.chords.reduce((m, c) => Math.max(m, CHORD_PATH.indexOf(c)), 0);
  return stageOf(CHORD_PATH[last]!);
}

export function pathView(doc: ChordProgressDoc): PathView {
  const path = pathStates(doc, CHORD_PATH);
  const songs = songsForPlayer(masteredChords(doc));
  // "You are here": the stage of the furthest chord the path itself has opened.
  const frontier = [...CHORD_PATH].reverse().find((c) => onPath(doc, c)) ?? 'A';
  const current = stageOf(frontier);
  const nextChord = CHORD_PATH.find((c) => !onPath(doc, c));
  const nextPair = nextChord ? unlockPair(nextChord) : null;
  const stages = STAGES.map((def, index): StageView => {
    const chords = path.filter((p) => def.chords.includes(p.name));
    const mastered = chords.filter((c) => c.state === 'mastered').length;
    const anyOpen = chords.some((c) => c.state !== 'locked');
    const state: StageState =
      mastered === chords.length
        ? 'done'
        : index === current
          ? 'current'
          : anyOpen
            ? 'open'
            : 'locked';
    return {
      ...def,
      index,
      state,
      path: chords,
      mastered,
      songs: songs
        .filter((s) => songStageIndex(s) === index)
        .sort((a, b) => Number(b.unlocked) - Number(a.unlocked)),
      unlock: state === 'locked' ? unlockWords(def.chords[0]!) : null,
    };
  });
  return {
    stages,
    current,
    next:
      nextChord && nextPair
        ? { chord: nextChord, pair: nextPair, best: bestOf(doc, nextPair[1]) }
        : null,
  };
}

/** Home's line: "Stage 1 of 4 · 2 of 3 chords mastered". */
export function pathSummary(view: PathView): string {
  const stage = view.stages[view.current]!;
  return `${stage.name} of ${STAGES.length} · ${stage.mastered} of ${stage.path.length} chords mastered`;
}

/** What a chord on the path says when tapped: its state in one sentence. */
export function chordLine(chord: PathChord): string {
  switch (chord.state) {
    case 'mastered':
      return `Mastered: your best is ${chord.best} clean changes a minute.`;
    case 'learning':
      return chord.best
        ? `Learning: your best is ${chord.best} clean changes a minute. ${MASTERED_PER_MINUTE} is mastered.`
        : `Learning. ${MASTERED_PER_MINUTE} clean changes a minute is mastered.`;
    case 'new':
      return 'New: the drill starts by checking each string.';
    case 'locked': {
      const pair = unlockPair(chord.name);
      return pair
        ? `Locked: it opens at ${UNLOCK_PER_MINUTE} clean changes a minute between ${pair[0]} and ${pair[1]}.`
        : 'Locked.';
    }
  }
}

/** "Unlocks when you master A, D and E" for a song still locked. */
export function songNeeds(song: SongStatus): string {
  return `Master ${listWords(song.needs)}`;
}

/** The pair after choosing `chord` for one slot: choosing the other slot's chord swaps them. */
export function withChord(
  pair: readonly [ChordName, ChordName],
  slot: 0 | 1,
  chord: ChordName,
): [ChordName, ChordName] {
  const other = pair[slot === 0 ? 1 : 0];
  if (chord === other) return [pair[1], pair[0]];
  return slot === 0 ? [chord, other] : [other, chord];
}
