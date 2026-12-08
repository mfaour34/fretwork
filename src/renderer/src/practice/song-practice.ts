// Song practice engines (plan M4): "wait for me" and "play along", as pure reducers over a
// converted song (songs/types.ts). The Play screen feeds them what the detection worker
// hears (single-note results, judged strums) and the capture clock; they say which event is
// next, how each one went, and the one sentence to show.
//
// - Steps: the song's events inside the practised bars. Each is a single note (the single-
//   note check, plan 5.1), a chord (the M3 chord tracker with the event's own voicing), a
//   dead note or strum without pitch (any pick counts), or a note that isn't picked again
//   (tie, hammer-on, pull-off, slide): never waited for and never scored, so a bad tab or a
//   missed legato note can't block the song.
// - Wait for me: the song waits on the current step until it is heard, whatever the timing.
//   "Not heard" (never "wrong") after a pick that wasn't it; "Skip this bit" always moves on.
// - Play along: each step has a time on the capture clock (song time ÷ speed from where the
//   song started there, plus the input's latency). A step heard within the input's timing
//   window is on time; a little outside, early or late; not heard by the end of its window,
//   missed. One sentence after each bar, only about problems.

import type { NoteResult } from '../audio/dsp/note-tracker';
import type { StrumResult } from '../audio/dsp/chord-tracker';
import type { ConvertedSong, SongEvent } from '../songs/types';
import { stringName, stringNameCapital } from '../music/strings';

export type StepKind = 'note' | 'chord' | 'any' | 'auto';

export interface SongStep {
  event: SongEvent;
  /** Position in the steps list. */
  index: number;
  /** The bar's position in the unrolled song (SongBar.seq). */
  seq: number;
  kind: StepKind;
}

export type Problem =
  | { kind: 'note'; string: number; fret: number }
  | { kind: 'chord-string'; chord: string | null; string: number }
  | { kind: 'extra'; chord: string | null; string: number }
  | { kind: 'sounds-like'; chord: string | null; like: string }
  | { kind: 'early' | 'late'; ms: number };

export type Outcome =
  | 'pending'
  /** Wait for me: heard at the first try. */
  | 'first'
  /** Wait for me: heard after one or more "not heard". */
  | 'retried'
  | 'skipped'
  /** Not picked again (tie, hammer-on …): not scored. */
  | 'auto'
  /** Play along. */
  | 'on'
  | 'early'
  | 'late'
  | 'missed';

export interface StepResult {
  outcome: Outcome;
  /** Picks or strums that weren't it (wait for me). */
  tries: number;
  problem?: Problem;
  /** Play along: heard this far from its time (ms, + late). */
  offMs?: number;
}

export interface Feedback {
  title: string;
  text: string;
  tone: 'clean' | 'fault' | 'neutral' | 'cue';
  icon: string;
}

export type Mode = 'wait' | 'along';

/** The bars practised: a range of SongBar.seq, inclusive. */
export interface BarRange {
  from: number;
  to: number;
}

export function fullRange(song: ConvertedSong): BarRange {
  return { from: 0, to: Math.max(0, song.bars.length - 1) };
}

/** A step's kind from its event. */
export function stepKind(e: SongEvent): StepKind {
  if (!e.attack) return 'auto';
  if (!e.scorePitch || e.dead || !e.notes.length) return 'any';
  return e.kind === 'chord' && e.notes.length >= 2 ? 'chord' : 'note';
}

/** The steps of the practised bars. */
export function stepsOf(song: ConvertedSong, range: BarRange): SongStep[] {
  const out: SongStep[] = [];
  for (const event of song.events) {
    const seq =
      event.seq ?? song.bars.findIndex((b) => b.index === event.bar && b.pass === event.pass);
    if (seq < range.from || seq > range.to) continue;
    out.push({ event, index: out.length, seq, kind: stepKind(event) });
  }
  return out;
}

/** Steps that count for the score. */
export function scored(step: SongStep): boolean {
  return step.kind !== 'auto';
}

function fretText(fret: number): string {
  return fret === 0 ? 'open' : `fret ${fret}`;
}

/** "fret 3 on the 2nd thinnest string (B)" / "the open thinnest string (high E)". */
export function noteWords(string: number, fret: number): string {
  return fret === 0
    ? `the open ${stringName(string).slice(4)}`
    : `fret ${fret} on ${stringName(string)}`;
}

/** What the screen says while waiting for a step (wait for me). */
export function cueFor(step: SongStep | undefined): Feedback | null {
  if (!step) return null;
  const n = step.event.notes;
  if (step.kind === 'chord') {
    const name = step.event.chordName;
    return {
      title: name ? `Strum ${name}` : 'Strum the chord',
      text: 'The song waits until it hears this chord.',
      tone: 'cue',
      icon: '♪',
    };
  }
  if (step.kind === 'any') {
    return {
      title: 'Muted strum',
      text: 'Rest your fretting hand lightly on the strings and pick. Any muted pick counts.',
      tone: 'cue',
      icon: '♪',
    };
  }
  const first = n[0];
  if (!first) return null;
  const where = stringName(first.string);
  return {
    title: `Pick ${where.replace(/ \(.*\)$/, '')}, ${fretText(first.fret)}`,
    text: `That’s ${where}${first.fret ? `, fret ${first.fret}` : ', open'}. The song waits until it hears this note.`,
    tone: 'cue',
    icon: '♪',
  };
}

/** One sentence for a problem ("not heard", never "wrong"). */
export function problemFeedback(p: Problem): Feedback {
  switch (p.kind) {
    case 'note':
      return {
        title: 'Not heard yet',
        text: p.fret
          ? `Pick ${noteWords(p.string, p.fret)} again. Press just behind the fret.`
          : `Pick ${noteWords(p.string, p.fret)} again, a little harder, and let it ring.`,
        tone: 'fault',
        icon: '?',
      };
    case 'chord-string':
      return {
        title: `Didn’t hear ${stringName(p.string)}`,
        text: 'Press that string down on your fingertip, and strum again.',
        tone: 'fault',
        icon: '?',
      };
    case 'extra':
      return {
        title: 'Extra string rang',
        text: `${stringNameCapital(p.string)} rang. Start or stop your strum where the picture shows.`,
        tone: 'fault',
        icon: '!',
      };
    case 'sounds-like':
      return {
        title: `That sounded like ${p.like}`,
        text: `Change to ${p.chord ?? 'the chord'}: put your fingers where the picture shows.`,
        tone: 'fault',
        icon: '?',
      };
    case 'early':
    case 'late':
      return {
        title: p.kind === 'early' ? 'A little early' : 'A little late',
        text:
          p.kind === 'early'
            ? 'Wait for the click before you play.'
            : 'Get ready for the next note sooner.',
        tone: 'fault',
        icon: '!',
      };
  }
}

// ---------------------------------------------------------------- strums

/**
 * A strum good enough for the chord: clean, an extra string (the chord itself was there),
 * or unsure with most of its strings heard and none missing. (Another of the song's chords
 * is told apart by the tracker's "sounds like" candidates, song-view.ts; a check here on
 * which strings were heard, the chord's root and third say, was tried and dropped: on the
 * mic a right E or Em often hears neither its low E nor its open high E, and lost 4 of 72
 * right strums on the synthetic mic takes.)
 */
export function strumCounts(r: StrumResult): boolean {
  if (r.single) return false;
  if (r.verdict === 'clean' || r.verdict === 'extra') return true;
  if (r.verdict !== 'unsure') return false;
  const heard = r.strings.filter((s) => s === 'heard').length;
  const missing = r.strings.filter((s) => s === 'not-heard').length;
  const played = r.strings.filter((s) => s !== 'silent' && s !== 'extra').length;
  return missing === 0 && heard >= Math.max(2, Math.ceil((played * 2) / 3));
}

function strumProblem(r: StrumResult, chord: string | null): Problem | undefined {
  if (r.verdict === 'sounds-like' && r.soundsLike)
    return { kind: 'sounds-like', chord, like: r.soundsLike };
  if (r.verdict === 'not-heard' && r.faultString !== null)
    return { kind: 'chord-string', chord, string: r.faultString };
  if (r.verdict === 'extra' && r.faultString !== null)
    return { kind: 'extra', chord, string: r.faultString };
  return undefined;
}

// ---------------------------------------------------------------- wait for me

export interface WaitState {
  mode: 'wait';
  steps: SongStep[];
  /** The step being waited for; steps.length when the pass is over. */
  at: number;
  results: StepResult[];
  feedback: Feedback | null;
  /** Earlier passes through the bars (for "up from …" and the per-bar view). */
  passes: StepResult[][];
  loop: boolean;
  /** The pass is over and the bars are not looped. */
  done: boolean;
}

export type WaitAction =
  | { type: 'note'; note: NoteResult }
  | { type: 'strum'; strum: StrumResult }
  /** A pick with no pitch result (dead-note steps listen to any onset). */
  | { type: 'skip' }
  | { type: 'restart' }
  | { type: 'loop'; on: boolean };

export function emptyResults(steps: SongStep[]): StepResult[] {
  return steps.map((s) => ({ outcome: s.kind === 'auto' ? 'auto' : 'pending', tries: 0 }));
}

/** Moves past steps that are never waited for (ties, hammer-ons …). */
function skipAuto(state: WaitState): WaitState {
  let at = state.at;
  while (at < state.steps.length && state.steps[at]!.kind === 'auto') at++;
  if (at < state.steps.length) return { ...state, at };
  // End of the bars: loop round, or done.
  if (state.loop && state.steps.some((s) => s.kind !== 'auto')) {
    const passes = [...state.passes, state.results];
    const fresh = { ...state, passes, results: emptyResults(state.steps), at: 0 };
    let a = 0;
    while (a < fresh.steps.length && fresh.steps[a]!.kind === 'auto') a++;
    return { ...fresh, at: a };
  }
  return { ...state, at, done: true };
}

export function initialWait(steps: SongStep[], loop = false): WaitState {
  return skipAuto({
    mode: 'wait',
    steps,
    at: 0,
    results: emptyResults(steps),
    feedback: null,
    passes: [],
    loop,
    done: false,
  });
}

function advance(state: WaitState, result: StepResult, feedback: Feedback | null): WaitState {
  const results = [...state.results];
  results[state.at] = result;
  return skipAuto({ ...state, results, at: state.at + 1, feedback });
}

function retry(state: WaitState, problem: Problem | undefined): WaitState {
  const results = [...state.results];
  const r = results[state.at]!;
  results[state.at] = { ...r, tries: r.tries + 1, ...(problem ? { problem } : {}) };
  const step = state.steps[state.at]!;
  const p: Problem =
    problem ??
    (step.kind === 'note' && step.event.notes[0]
      ? { kind: 'note', string: step.event.notes[0].string, fret: step.event.notes[0].fret }
      : { kind: 'chord-string', chord: step.event.chordName ?? null, string: 0 });
  const feedback =
    problem || step.kind === 'note'
      ? problemFeedback(p)
      : {
          title: 'Not heard yet',
          text: 'Strum the chord again.',
          tone: 'fault' as const,
          icon: '?',
        };
  return { ...state, results, feedback };
}

export function waitReducer(state: WaitState, action: WaitAction): WaitState {
  if (action.type === 'restart') return initialWait(state.steps, state.loop);
  if (action.type === 'loop') return { ...state, loop: action.on };
  if (state.done || state.at >= state.steps.length) return state;
  const step = state.steps[state.at]!;
  const current = state.results[state.at]!;
  const heardResult = (problem?: Problem): StepResult => ({
    outcome: current.tries ? 'retried' : 'first',
    tries: current.tries,
    ...((problem ?? current.problem) ? { problem: problem ?? current.problem } : {}),
  });
  switch (action.type) {
    case 'skip':
      return advance(state, { ...current, outcome: 'skipped' }, null);
    case 'note': {
      const n = action.note;
      if (n.heard && n.id === step.event.id) return advance(state, heardResult(), null);
      if (!n.heard && (step.kind === 'note' || step.kind === 'any')) {
        const first = step.event.notes[0];
        return retry(
          state,
          first && step.kind === 'note'
            ? { kind: 'note', string: first.string, fret: first.fret }
            : undefined,
        );
      }
      return state;
    }
    case 'strum': {
      if (step.kind !== 'chord') return state;
      const r = action.strum;
      const chord = step.event.chordName ?? null;
      if (strumCounts(r)) {
        const extra = strumProblem(r, chord);
        const fb = extra ? problemFeedback(extra) : null;
        return advance(state, heardResult(extra), fb);
      }
      if (r.single || r.verdict === 'unsure') return state;
      return retry(state, strumProblem(r, chord));
    }
  }
}

// ---------------------------------------------------------------- play along

export interface AlongTiming {
  sampleRate: number;
  /** Capture frame where the practised bars start (after any count-in). */
  startFrame: number;
  /** Song time at startFrame (ms): the first practised bar's start. */
  fromMs: number;
  /** 0.5 = half speed. */
  speed: number;
  /** Input latency (calibration). */
  latencyMs: number;
  /** ±window for "on time" (input profile: 80 USB, 120 mic). */
  windowMs: number;
}

export interface AlongState {
  mode: 'along';
  steps: SongStep[];
  timing: AlongTiming;
  results: StepResult[];
  passes: StepResult[][];
  feedback: Feedback | null;
  /** Bars whose feedback has been given (by seq), this pass. */
  barsDone: number[];
  done: boolean;
}

/** Beyond the timing window, a note this much further out still counts as early or late. */
export const ALONG_SLACK_MS = 250;
/** Strums are reported late (about 0.6-0.9 s), so a chord's window closes this much later. */
const STRUM_REPORT_MS = 1200;
const NOTE_REPORT_MS = 500;

/** Expected capture frame of a step (before latency). */
export function stepFrame(step: SongStep, t: AlongTiming): number {
  return t.startFrame + (((step.event.timeMs - t.fromMs) / t.speed) * t.sampleRate) / 1000;
}

/** The note windows to send to the detection worker for play along. */
export function alongWindows(
  steps: SongStep[],
  t: AlongTiming,
): { id: string; from: number; to: number }[] {
  const reach = ((t.windowMs + ALONG_SLACK_MS) * t.sampleRate) / 1000;
  const lat = (t.latencyMs * t.sampleRate) / 1000;
  return steps
    .filter((s) => s.kind === 'note' || s.kind === 'any')
    .map((s) => {
      const f = stepFrame(s, t) + lat;
      return { id: s.event.id, from: Math.round(f - reach), to: Math.round(f + reach) };
    });
}

export function initialAlong(steps: SongStep[], timing: AlongTiming): AlongState {
  return {
    mode: 'along',
    steps,
    timing,
    results: emptyResults(steps),
    passes: [],
    feedback: null,
    barsDone: [],
    done: false,
  };
}

export type AlongAction =
  | { type: 'note'; note: NoteResult }
  | { type: 'strum'; strum: StrumResult }
  | { type: 'tick'; frame: number }
  /** Start the bars again from `timing` (looping, or the restart button). */
  | { type: 'restart'; timing: AlongTiming }
  | { type: 'stop' };

function judgeTime(offMs: number, windowMs: number): 'on' | 'early' | 'late' {
  if (Math.abs(offMs) <= windowMs) return 'on';
  return offMs < 0 ? 'early' : 'late';
}

function heardAt(state: AlongState, i: number, frame: number, problem?: Problem): AlongState {
  const t = state.timing;
  const off = ((frame - stepFrame(state.steps[i]!, t)) / t.sampleRate) * 1000 - t.latencyMs;
  const outcome = judgeTime(off, t.windowMs);
  const results = [...state.results];
  const timingProblem: Problem | undefined =
    outcome === 'on' ? undefined : { kind: outcome, ms: Math.round(off) };
  const p = problem ?? timingProblem;
  results[i] = { outcome, tries: 0, offMs: Math.round(off), ...(p ? { problem: p } : {}) };
  return { ...state, results };
}

/** After a bar's steps are all judged: one sentence about its problems, or nothing. */
function barFeedback(state: AlongState): AlongState {
  let next = state;
  const bySeq = new Map<number, number[]>();
  state.steps.forEach((s, i) => bySeq.set(s.seq, [...(bySeq.get(s.seq) ?? []), i]));
  for (const [seq, idx] of [...bySeq.entries()].sort((a, b) => a[0] - b[0])) {
    if (next.barsDone.includes(seq)) continue;
    if (idx.some((i) => next.results[i]!.outcome === 'pending')) break;
    const missed = idx.filter((i) => next.results[i]!.outcome === 'missed');
    const early = idx.filter((i) => next.results[i]!.outcome === 'early').length;
    const late = idx.filter((i) => next.results[i]!.outcome === 'late').length;
    let fb: Feedback | null;
    if (missed.length) {
      const step = next.steps[missed[0]!]!;
      const n = step.event.notes[0];
      const what =
        step.kind === 'chord'
          ? `the ${step.event.chordName ?? ''} chord`.replace('  ', ' ')
          : n
            ? noteWords(n.string, n.fret)
            : 'a muted pick';
      fb = {
        title: missed.length === 1 ? 'One note not heard' : `${missed.length} notes not heard`,
        text: `In the last bar: ${what}${missed.length > 1 ? ', and more' : ''}.`,
        tone: 'fault',
        icon: '?',
      };
    } else if (early + late) {
      fb = problemFeedback({ kind: early >= late ? 'early' : 'late', ms: 0 });
    } else {
      fb = null;
    }
    next = { ...next, feedback: fb, barsDone: [...next.barsDone, seq] };
  }
  return next;
}

export function alongReducer(state: AlongState, action: AlongAction): AlongState {
  if (action.type === 'restart') {
    const passes = state.results.some((r) => r.outcome !== 'pending' && r.outcome !== 'auto')
      ? [...state.passes, state.results]
      : state.passes;
    return { ...initialAlong(state.steps, action.timing), passes };
  }
  if (action.type === 'stop') return { ...state, done: true };
  if (state.done) return state;
  const t = state.timing;
  const frames = (ms: number) => (ms * t.sampleRate) / 1000;
  switch (action.type) {
    case 'note': {
      const n = action.note;
      if (!n.heard || n.id === null) return state;
      const i = state.steps.findIndex((s) => s.event.id === n.id);
      if (i < 0 || state.results[i]!.outcome !== 'pending') return state;
      return barFeedback(heardAt(state, i, n.frame));
    }
    case 'strum': {
      const r = action.strum;
      if (r.single) return state;
      // The pending chord step nearest the strum, within its window.
      const reach = frames(t.windowMs + ALONG_SLACK_MS);
      let best = -1;
      let bestD = Infinity;
      state.steps.forEach((s, i) => {
        if (s.kind !== 'chord' || state.results[i]!.outcome !== 'pending') return;
        const d = Math.abs(r.frame - (stepFrame(s, t) + frames(t.latencyMs)));
        if (d <= reach && d < bestD) {
          best = i;
          bestD = d;
        }
      });
      if (best < 0) return state;
      const chord = state.steps[best]!.event.chordName ?? null;
      if (strumCounts(r)) return barFeedback(heardAt(state, best, r.frame, strumProblem(r, chord)));
      if (r.verdict === 'unsure') return state;
      const results = [...state.results];
      const p = strumProblem(r, chord);
      results[best] = { outcome: 'missed', tries: 1, ...(p ? { problem: p } : {}) };
      return barFeedback({ ...state, results });
    }
    case 'tick': {
      let changed = false;
      const results = state.results.map((r, i) => {
        const s = state.steps[i]!;
        if (r.outcome !== 'pending') return r;
        const close =
          stepFrame(s, t) +
          frames(t.latencyMs + t.windowMs + ALONG_SLACK_MS) +
          frames(s.kind === 'chord' ? STRUM_REPORT_MS : NOTE_REPORT_MS);
        if (action.frame < close) return r;
        changed = true;
        const n = s.event.notes[0];
        const problem: Problem | undefined =
          s.kind === 'note' && n
            ? { kind: 'note', string: n.string, fret: n.fret }
            : s.kind === 'chord'
              ? { kind: 'chord-string', chord: s.event.chordName ?? null, string: n?.string ?? 0 }
              : undefined;
        return { outcome: 'missed' as const, tries: 0, ...(problem ? { problem } : {}) };
      });
      return changed ? barFeedback({ ...state, results }) : state;
    }
  }
}

/** Every step judged (play along): the pass is over. */
export function alongPassOver(state: AlongState): boolean {
  return state.results.every((r) => r.outcome !== 'pending');
}

/** Song time (ms) at a capture frame, in play along. */
export function songMsAt(frame: number, t: AlongTiming): number {
  return t.fromMs + ((frame - t.startFrame) / t.sampleRate) * 1000 * t.speed;
}
