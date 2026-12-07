// One-minute changes (OneMinute.dc.html, plan M3): switch between two chords for a minute;
// the app counts the clean changes, and the player can fix the count with − and +.
// A change counts when the other chord rings clean. Pure (a reducer).

import type { ChordName } from '../music/chords';
import type { StrumLikeResult } from './drill';

export const MINUTE_S = 60;
/** A change there and back takes at least this long (s): a quicker repeat is a re-strum. */
const MISSED_CHANGE_S = 1;
/** An onset this far from both clean strums is a strum of its own (s). */
const OWN_ONSET_S = 0.25;

export interface OneMinuteState {
  pair: [ChordName, ChordName];
  /** Index (0 or 1) of the chord to play next. */
  next: 0 | 1;
  count: number;
  /** The last chord that rang clean, or null before the first. */
  lastClean: ChordName | null;
  /** When it rang (s), and how many strums were judged since. */
  lastCleanAt: number | null;
  judgedSince: number;
  /** Onsets heard (capture clock, s), the last few seconds: a strum that got no result. */
  onsets: number[];
  phase: 'ready' | 'running' | 'paused' | 'finished';
  /** Seconds counted before the current run started (pauses). */
  elapsedBefore: number;
  /** Capture-clock time the current run started. */
  runningSince: number | null;
  /** Seconds done, as of the last tick. */
  elapsed: number;
}

export type OneMinuteAction =
  | { type: 'start'; time: number }
  | { type: 'pause'; time: number }
  | { type: 'tick'; time: number }
  | { type: 'strum'; result: StrumLikeResult; time: number }
  /** Something was played at `time` (an onset, capture clock), judged or not. */
  | { type: 'onset'; time: number }
  | { type: 'adjust'; by: 1 | -1 }
  | { type: 'reset'; pair?: [ChordName, ChordName] };

export function initialOneMinute(pair: [ChordName, ChordName]): OneMinuteState {
  return {
    pair,
    next: 0,
    count: 0,
    lastClean: null,
    lastCleanAt: null,
    judgedSince: 0,
    onsets: [],
    phase: 'ready',
    elapsedBefore: 0,
    runningSince: null,
    elapsed: 0,
  };
}

export function nextChord(s: OneMinuteState): ChordName {
  return s.pair[s.next];
}

function elapsedAt(s: OneMinuteState, time: number): number {
  return s.elapsedBefore + (s.runningSince === null ? 0 : Math.max(0, time - s.runningSince));
}

export function oneMinuteReducer(s: OneMinuteState, a: OneMinuteAction): OneMinuteState {
  switch (a.type) {
    case 'start':
      if (s.phase === 'running' || s.phase === 'finished') return s;
      return { ...s, phase: 'running', runningSince: a.time };
    case 'pause':
      if (s.phase !== 'running') return s;
      return {
        ...s,
        phase: 'paused',
        elapsedBefore: elapsedAt(s, a.time),
        elapsed: elapsedAt(s, a.time),
        runningSince: null,
      };
    case 'tick': {
      if (s.phase !== 'running') return s;
      const elapsed = Math.min(MINUTE_S, elapsedAt(s, a.time));
      if (elapsed >= MINUTE_S) {
        return {
          ...s,
          phase: 'finished',
          elapsed: MINUTE_S,
          elapsedBefore: MINUTE_S,
          runningSince: null,
        };
      }
      return { ...s, elapsed };
    }
    case 'onset':
      if (s.phase === 'finished') return s;
      return { ...s, onsets: [...s.onsets.filter((o) => o > a.time - 10), a.time].slice(-16) };
    case 'strum': {
      // Strums before the start count too: the first clean chord sets where the player is.
      if (s.phase === 'finished' || s.phase === 'paused') return s;
      const r = a.result;
      if (r.single) return s;
      const other = s.pair[s.next === 0 ? 1 : 0];
      // Back in step (validation round 1: one missed strum used to cost two changes). The
      // strum was judged against the chord to play next, but rang clean as the other one.
      // Only if the next chord was played and missed (validation round 2): something was
      // played in between that got no result at all, and there was time for a change and
      // back. Then count it, and this change back.
      if (r.verdict === 'sounds-like' && r.soundsLike === other && r.chord === nextChord(s)) {
        const since = s.lastCleanAt;
        const missed =
          s.phase === 'running' &&
          s.lastClean === other &&
          s.judgedSince === 0 &&
          since !== null &&
          a.time - since >= MISSED_CHANGE_S &&
          s.onsets.some((o) => o > since + OWN_ONSET_S && o < a.time - OWN_ONSET_S);
        if (missed) {
          return {
            ...s,
            count: s.count + 2,
            lastClean: other,
            lastCleanAt: a.time,
            judgedSince: 0,
          };
        }
        // Otherwise it is the same chord again (the first one heard sets where the player is).
        if (s.lastClean === null) return { ...s, lastClean: other, lastCleanAt: a.time };
        return s.lastClean === other ? { ...s, lastCleanAt: a.time } : s;
      }
      if (r.verdict !== 'clean' || r.chord !== nextChord(s)) {
        return r.verdict === 'unsure' ? s : { ...s, judgedSince: s.judgedSince + 1 };
      }
      const counted = s.phase === 'running' && s.lastClean !== null && s.lastClean !== r.chord;
      return {
        ...s,
        count: s.count + (counted ? 1 : 0),
        lastClean: r.chord as ChordName,
        lastCleanAt: a.time,
        judgedSince: 0,
        next: s.next === 0 ? 1 : 0,
      };
    }
    case 'adjust':
      return { ...s, count: Math.max(0, s.count + a.by) };
    case 'reset':
      return initialOneMinute(a.pair ?? s.pair);
  }
}

/** "0:22 left" */
export function timeLeft(s: OneMinuteState): string {
  const left = Math.max(0, Math.ceil(MINUTE_S - s.elapsed));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left`;
}
