// The Play screen's state machine (screens/PlayScreen.tsx): one of three modes over the
// practised steps, each a pure reducer of its own.
// - Listen (song-listen.ts): a guitar plays the part and the screen follows; nothing heard
//   from the input is used, nothing is judged or saved.
// - Wait for me and Play along (song-practice.ts).
// A mode change or new bars start afresh ('reset'); input reaches only the mode it was for.

import type { NoteResult } from '../audio/dsp/note-tracker';
import type { StrumResult } from '../audio/dsp/chord-tracker';
import {
  type AlongAction,
  type AlongState,
  type AlongTiming,
  type Mode,
  type SongStep,
  type StepResult,
  type WaitAction,
  type WaitState,
  alongReducer,
  initialAlong,
  initialWait,
  waitReducer,
} from './song-practice';
import {
  type ListenAction,
  type ListenState,
  initialListen,
  listenReducer,
  listenShown,
} from './song-listen';

/** The Play screen's modes: the two practice modes, and Listen. */
export type PlayMode = Mode | 'listen';

export const PLAY_MODES: readonly PlayMode[] = ['listen', 'wait', 'along'];

export type ScreenState = WaitState | AlongState | ListenState;

export type ScreenAction =
  | { mode: 'wait'; a: WaitAction }
  | { mode: 'along'; a: AlongAction }
  | { mode: 'listen'; a: ListenAction }
  | { mode: 'reset'; state: ScreenState };

export const EMPTY_ALONG_TIMING: AlongTiming = {
  sampleRate: 48000,
  startFrame: 0,
  fromMs: 0,
  speed: 1,
  latencyMs: 0,
  windowMs: 80,
};

export function initialScreen(
  mode: PlayMode,
  steps: SongStep[],
  loop: boolean,
  endMs: number,
): ScreenState {
  if (mode === 'wait') return initialWait(steps, loop);
  if (mode === 'along') return initialAlong(steps, EMPTY_ALONG_TIMING);
  return initialListen(steps, endMs);
}

export function screenReducer(state: ScreenState, action: ScreenAction): ScreenState {
  if (action.mode === 'reset') return action.state;
  if (action.mode === 'wait' && state.mode === 'wait') return waitReducer(state, action.a);
  if (action.mode === 'along' && state.mode === 'along') return alongReducer(state, action.a);
  if (action.mode === 'listen' && state.mode === 'listen') return listenReducer(state, action.a);
  return state;
}

/** A note or strum the input heard, for the mode on screen (Listen ignores the input). */
export function inputAction(
  mode: PlayMode,
  event: { type: 'note'; note: NoteResult } | { type: 'strum'; strum: StrumResult },
): ScreenAction | null {
  if (mode === 'listen') return null;
  if (event.type === 'note') return { mode, a: { type: 'note', note: event.note } };
  return { mode, a: { type: 'strum', strum: event.strum } };
}

/**
 * The step the picture is about: the one waited for; in Listen the one sounding; in play
 * along the next one still to play at song time `posMs`.
 */
export function pictureStep(state: ScreenState, posMs: number | null): number {
  const last = Math.max(0, state.steps.length - 1);
  if (state.mode !== 'along') return Math.min(state.at, last);
  const ms = posMs ?? state.steps[0]?.event.timeMs ?? 0;
  let i = state.steps.findIndex(
    (s, k) => s.event.timeMs + 40 >= ms && state.results[k]!.outcome === 'pending',
  );
  if (i < 0) i = state.steps.findIndex((s) => s.event.timeMs + 40 >= ms);
  return i < 0 ? last : i;
}

/** What the bar strip and chips show for each step. */
export function shownResults(state: ScreenState): StepResult[] {
  return state.mode === 'listen' ? listenShown(state) : state.results;
}

/** The practice mode a session is saved under (Listen is never saved; it never plays). */
export function sessionMode(mode: PlayMode): Mode {
  return mode === 'listen' ? 'wait' : mode;
}

/** Does this mode listen to the input? */
export function usesInput(mode: PlayMode): boolean {
  return mode !== 'listen';
}
