// Listen (the song "simulated"): a guitar plays the player's part, the chosen track at the
// chosen level and speed, from the chosen bars, with the backing band, while the screen
// follows along exactly as it does for the player (the bar strip, "Hold Am", the string
// being picked, the pick chips). Nothing is judged and the input isn't needed. Pure.
//
// - listenNotes(): what the guitar plays, in song time (ms), one note per string sound:
//   strums spread low → high (high → low for an up-strum), ties held on, hammer-ons and
//   slides softer and without a new pick, a new note on a string stops the one before it
//   (a string sounds one note at a time), palm mutes and dead notes short.
// - listenProgram(): which General MIDI guitar plays it.
// - The listen state: where the song is on the capture clock (the same timing as play
//   along), the step sounding now, the end of the bars.

import type { NoteResult } from '../audio/dsp/note-tracker';
import type { StrumResult } from '../audio/dsp/chord-tracker';
import type { ConvertedSong, Difficulty } from '../songs/types';
import {
  type AlongTiming,
  type BarRange,
  type Feedback,
  type SongStep,
  type StepResult,
  emptyResults,
  songMsAt,
} from './song-practice';

/** Time between strings in a strum (the chords level, and strums marked in the file). */
export const STRUM_GAP_MS = 14;
/** A chord of 3+ notes not marked as a strum: a quick strum. */
export const QUICK_STRUM_GAP_MS = 6;
/** The shortest note the guitar plays (very short written notes still sound like a pick). */
export const MIN_NOTE_MS = 120;
export const DEAD_NOTE_MS = 40;
export const PALM_MUTE_MS = 160;
/** A let-ring note rings this long at most (or until its string plays again). */
export const LET_RING_MS = 4000;

export const VELOCITY = 100;
const LEGATO_VELOCITY = 72;
const GHOST_VELOCITY = 55;
const DEAD_VELOCITY = 50;
const PALM_VELOCITY = 85;

/** One note the guitar plays, in song time. */
export interface ListenNote {
  timeMs: number;
  durationMs: number;
  midi: number;
  /** MIDI velocity 1-127. */
  velocity: number;
  /** 0 = thickest (low E) … 5 = thinnest (high E). */
  string: number;
}

const round1 = (x: number): number => Math.round(x * 10) / 10;

/** The song time where the bars end. */
export function rangeEndMs(song: Pick<ConvertedSong, 'bars'>, range: BarRange): number {
  const last = song.bars[Math.min(range.to, song.bars.length - 1)];
  return last ? last.startMs + last.durationMs : 0;
}

/**
 * What the guitar plays for the steps (the practised bars at the chosen level), ending by
 * `endMs`. Sorted by time, then string.
 */
export function listenNotes(
  steps: readonly SongStep[],
  difficulty: Difficulty,
  endMs: number,
): ListenNote[] {
  const out: ListenNote[] = [];
  const ringing: (ListenNote | undefined)[] = [];
  for (const step of steps) {
    const e = step.event;
    const count = e.notes.length;
    const strummed = count > 1 && (difficulty === 'chords' || e.strum !== undefined);
    const gap = strummed ? STRUM_GAP_MS : count >= 3 ? QUICK_STRUM_GAP_MS : 0;
    // Low → high for a down-strum (the thickest string first), high → low for an up-strum.
    const order = e.notes
      .map((n, i) => ({ n, f: e.noteFlags?.[i] }))
      .sort((a, b) => a.n.string - b.n.string);
    if (e.strum === 'up') order.reverse();
    order.forEach(({ n, f }, k) => {
      const start = e.timeMs + k * gap;
      const prev = ringing[n.string];
      // A tie: the note before keeps ringing, nothing is picked.
      if (f?.tie && prev && prev.midi === n.midi) {
        const end = Math.min(endMs, Math.max(prev.timeMs + prev.durationMs, start + e.durationMs));
        prev.durationMs = round1(end - prev.timeMs);
        return;
      }
      const dead = f?.dead ?? (e.dead === true && !e.scorePitch);
      const palm = f?.palmMute ?? e.palmMute === true;
      const letRing = f?.letRing ?? e.letRing === true;
      const picked = f ? f.attack : e.attack;
      let length = Math.max(e.durationMs, MIN_NOTE_MS);
      if (letRing) length = Math.max(length, LET_RING_MS);
      if (palm) length = Math.min(length, PALM_MUTE_MS);
      if (dead) length = DEAD_NOTE_MS;
      let velocity = VELOCITY - 2 * k;
      if (!picked) velocity = LEGATO_VELOCITY;
      if (f?.ghost) velocity = GHOST_VELOCITY;
      if (palm) velocity = Math.min(velocity, PALM_VELOCITY);
      if (dead) velocity = DEAD_VELOCITY;
      if (start >= endMs) return;
      // A string sounds one note at a time: the new note stops the one before.
      if (prev && prev.timeMs + prev.durationMs > start - 1)
        prev.durationMs = round1(Math.max(10, start - 1 - prev.timeMs));
      const note: ListenNote = {
        timeMs: round1(start),
        durationMs: round1(Math.max(10, Math.min(length, endMs - start))),
        midi: n.midi,
        velocity,
        string: n.string,
      };
      out.push(note);
      ringing[n.string] = note;
    });
  }
  return out.sort((a, b) => a.timeMs - b.timeMs || a.string - b.string);
}

/** General MIDI guitars. */
export const GM_NYLON = 24;
export const GM_STEEL = 25;
export const GM_OVERDRIVE = 29;

/**
 * The guitar sound: the track's own program when it is a guitar (24-31); otherwise an
 * overdriven guitar for a power-chord song (most chords are "5" chords), else a steel-string
 * acoustic.
 */
export function listenProgram(trackProgram: number | undefined, chords: readonly string[]): number {
  if (trackProgram !== undefined && trackProgram >= 24 && trackProgram <= 31) return trackProgram;
  const power = chords.filter((c) => /5$/.test(c)).length;
  if (chords.length > 0 && power * 2 >= chords.length) return GM_OVERDRIVE;
  return GM_STEEL;
}

// ---------------------------------------------------------------- following along

/** The picture moves to a note this much before it sounds (the eye is slower than the ear). */
export const LISTEN_LEAD_MS = 30;

/** The step sounding at song time `ms` (the last one started); the first before it starts. */
export function listenAt(steps: readonly SongStep[], ms: number | null): number {
  if (ms === null) return 0;
  let at = 0;
  for (let i = 0; i < steps.length; i++) {
    if (steps[i]!.event.timeMs <= ms + LISTEN_LEAD_MS) at = i;
    else break;
  }
  return at;
}

/**
 * How the bar strip and chips show the steps while listening: the ones already played are
 * "done", the rest to come. Only for the picture: nothing is judged or saved.
 */
export function listenShown(state: ListenState): StepResult[] {
  const played = state.posMs !== null || state.over;
  return state.steps.map((s, i) => {
    if (s.kind === 'auto') return { outcome: 'auto', tries: 0 };
    const past = played && (i < state.at || (state.over && i === state.at));
    return { outcome: past ? 'on' : 'pending', tries: 0 };
  });
}

export interface ListenState {
  mode: 'listen';
  steps: SongStep[];
  /** Nothing is judged in Listen: these stay pending (so nothing is ever saved). */
  results: StepResult[];
  passes: StepResult[][];
  feedback: null;
  /** Where the bars start on the capture clock; null when stopped. */
  timing: AlongTiming | null;
  /** Song time where the practised bars end. */
  endMs: number;
  /** Song time now; null when stopped or counting in. */
  posMs: number | null;
  /** The step sounding now (the picture). */
  at: number;
  /** This pass reached the end of the bars. */
  over: boolean;
  /** Passes heard to the end. */
  heard: number;
}

export type ListenAction =
  | { type: 'start'; timing: AlongTiming }
  | { type: 'tick'; frame: number }
  | { type: 'stop' }
  /** What the input hears is ignored in Listen. */
  | { type: 'note'; note: NoteResult }
  | { type: 'strum'; strum: StrumResult };

export function initialListen(steps: SongStep[], endMs: number): ListenState {
  return {
    mode: 'listen',
    steps,
    results: emptyResults(steps),
    passes: [],
    feedback: null,
    timing: null,
    endMs,
    posMs: null,
    at: 0,
    over: false,
    heard: 0,
  };
}

export function listenReducer(state: ListenState, action: ListenAction): ListenState {
  switch (action.type) {
    case 'start':
      return { ...state, timing: action.timing, posMs: null, at: 0, over: false };
    case 'stop':
      return state.timing ? { ...state, timing: null, posMs: null } : state;
    case 'tick': {
      const t = state.timing;
      if (!t) return state;
      const posMs = action.frame < t.startFrame ? null : songMsAt(action.frame, t);
      const at = listenAt(state.steps, posMs);
      const over = posMs !== null && posMs >= state.endMs;
      if (posMs === state.posMs && at === state.at && over === state.over) return state;
      return {
        ...state,
        posMs,
        at,
        over,
        heard: over && !state.over ? state.heard + 1 : state.heard,
      };
    }
    case 'note':
    case 'strum':
      return state;
  }
}

/** The one sentence on the screen while listening. */
export function listenFeedback(
  state: ListenState,
  playing: boolean,
  countingIn: boolean,
): Feedback {
  if (!playing && state.over)
    return {
      title: 'That’s how it sounds',
      text: 'Now you try: choose Wait for me, and the song waits for each note you play.',
      tone: 'clean',
      icon: '✓',
    };
  if (!playing)
    return {
      title: 'Press play to listen',
      text: 'A guitar plays your part at the speed below. Watch the fingers as each note sounds.',
      tone: 'neutral',
      icon: '♪',
    };
  if (countingIn || state.posMs === null)
    return {
      title: 'Get ready to listen',
      text: 'The guitar starts after the clicks.',
      tone: 'cue',
      icon: '♪',
    };
  return {
    title: 'Listen and watch',
    text: 'The picture shows where the fingers go as each note sounds. No need to play.',
    tone: 'cue',
    icon: '♪',
  };
}
