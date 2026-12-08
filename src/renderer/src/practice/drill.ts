// The chord drill engine (plan M3): a state machine that moves through the steps by itself.
//   1. String check: pick each string of the shape until each is heard twice.
//   2. Hold: strum the chord on the click until it rings clean.
//   3. Changes: pairs of chords, with the anchor or guide finger shown.
//   4. Mix: the set's chords on repeat until the player presses "I'm done".
// "Move on when clean": the next chord (or step) comes after clean strums. "On the beat": the
// chord changes every bar and the steps last a fixed number of bars.
// Pure (a reducer), so the screen keeps it in useReducer and the tests drive it directly.

import type { StringIndex } from '../../../shared/model';
import type { StrumResult } from '../audio/dsp/chord-tracker';
import { CHORDS, type ChordName, playedStrings, shapeMidi } from '../music/chords';
import { type Feedback, type Timing, strumFeedback } from '../music/feedback';
import { guideFinger } from '../music/guide';
import { setLabel } from '../music/sets';
import { OPEN_MIDI, stringName } from '../music/strings';
import { type SessionStrums, emptySession, pairKey } from './progress';

export type Stage = 'string-check' | 'hold' | 'changes' | 'mix';
export const STAGES: readonly Stage[] = ['string-check', 'hold', 'changes', 'mix'];
export const STAGE_NAMES: Record<Stage, string> = {
  'string-check': 'String check',
  hold: 'Hold',
  changes: 'Changes',
  mix: 'Mix',
};

export type MoveOn = 'clean' | 'beat';
export type Speed = 0.5 | 0.75 | 1;
export const SPEEDS: readonly Speed[] = [0.5, 0.75, 1];
/** Metronome tempo at 100% (beats per minute). */
export const BASE_BPM = 80;
export const BEATS_PER_BAR = 4;

/** Plucks per string in the string check. */
export const CHECKS_PER_STRING = 2;
/** "Move on when clean": clean strums to finish Hold, clean changes to finish a pair. */
export const HOLD_CLEAN = 8;
export const CHANGES_CLEAN = 10;
/** "On the beat": bars per step. */
export const HOLD_BARS = 4;
export const CHANGES_BARS = 8;
/** The streak the player is aiming for. */
export const STREAK_GOAL = 10;
/** Change times longer than this aren't changes (the player stopped). */
const MAX_CHANGE_MS = 10_000;

export interface Step {
  stage: Stage;
  chords: ChordName[];
}

/** The per-string state the diagram shows. */
export type StringView = 'ok' | 'miss' | 'extra' | 'unsure' | 'off' | 'todo';

export interface DrillState {
  set: ChordName[];
  steps: Step[];
  step: number;
  moveOn: MoveOn;
  /** Position in the step's chord cycle. */
  cycle: number;
  streak: number;
  bestStreak: number;
  /** String check: plucks heard per string. */
  checked: number[];
  /** Clean strums (Hold) or clean changes (Changes, Mix) in this step. */
  progress: number;
  beats: number;
  feedback: Feedback | null;
  /** What the diagram shows for each string of the target chord. */
  strings: StringView[];
  /** The chord before the current target (for the lane). */
  previous: ChordName | null;
  /** When the current target became due (capture clock, s), for change times. */
  changeFrom: number | null;
  /** The current target's change has been timed. */
  changeTimed: boolean;
  session: SessionStrums;
}

export type DrillAction =
  | { type: 'strum'; result: StrumLikeResult; time: number; timing?: Timing }
  | { type: 'beat'; time: number }
  | { type: 'skip' }
  | { type: 'move-on'; moveOn: MoveOn }
  | { type: 'reset'; set: ChordName[] };

export type StrumLikeResult = Pick<
  StrumResult,
  'verdict' | 'faultString' | 'soundsLike' | 'driven' | 'strings' | 'pitch' | 'chord' | 'single'
>;

/** The steps for a set: string check and hold per chord, then pairs, then the mix. */
export function stepsFor(set: readonly ChordName[]): Step[] {
  const steps: Step[] = [];
  for (const c of set) {
    steps.push({ stage: 'string-check', chords: [c] });
    steps.push({ stage: 'hold', chords: [c] });
  }
  // Each chord with the next; with three or more, the last goes back to the first.
  const pairs = set.length === 2 ? 1 : set.length > 2 ? set.length : 0;
  for (let i = 0; i < pairs; i++) {
    steps.push({ stage: 'changes', chords: [set[i]!, set[(i + 1) % set.length]!] });
  }
  steps.push({ stage: 'mix', chords: [...set] });
  return steps;
}

export function currentStep(s: DrillState): Step {
  return s.steps[s.step]!;
}

export function target(s: DrillState): ChordName {
  const st = currentStep(s);
  return st.chords[s.cycle % st.chords.length]!;
}

/** The chords in the lane: one past, the current one, and four to come. */
export function lane(s: DrillState): { past: ChordName | null; now: ChordName; next: ChordName[] } {
  const st = currentStep(s);
  const next: ChordName[] = [];
  for (let k = 1; k <= 4; k++) next.push(st.chords[(s.cycle + k) % st.chords.length]!);
  return { past: s.previous, now: target(s), next };
}

function todoStrings(chord: ChordName): StringView[] {
  return CHORDS[chord].frets.map((f) => (f === null ? 'off' : 'todo'));
}

function intro(step: Step, moveOn: MoveOn): Feedback {
  const [a, b] = step.chords;
  switch (step.stage) {
    case 'string-check':
      return {
        title: `Pick each string of ${a}`,
        text: 'Put your fingers where the picture shows, then pick the strings one at a time, from the thickest.',
        tone: 'neutral',
        icon: '1',
      };
    case 'hold':
      return {
        title: `Strum ${a} on the click`,
        text:
          moveOn === 'beat'
            ? 'One strum on each click. Let it ring.'
            : 'Let it ring. Clean strums count.',
        tone: 'neutral',
        icon: '2',
      };
    case 'changes':
      return {
        title: `Change between ${a} and ${b}`,
        text: guideFinger(a!, b!).text,
        tone: 'neutral',
        icon: '3',
      };
    default:
      if (step.chords.length === 1) {
        return {
          title: `Keep strumming ${a}`,
          text: "Let each strum ring. Keep going until you press I'm done.",
          tone: 'neutral',
          icon: '4',
        };
      }
      return {
        title: `Mix: ${setLabel(step.chords)}`,
        text: "Keep going round until you press I'm done.",
        tone: 'neutral',
        icon: '4',
      };
  }
}

function enterStep(s: DrillState, index: number, time: number | null): DrillState {
  const step = Math.min(index, s.steps.length - 1);
  const st = s.steps[step]!;
  return {
    ...s,
    step,
    cycle: 0,
    progress: 0,
    beats: 0,
    checked: [0, 0, 0, 0, 0, 0],
    feedback: intro(st, s.moveOn),
    strings: todoStrings(st.chords[0]!),
    changeFrom: time,
    changeTimed: false,
  };
}

export function initialDrill(set: readonly ChordName[], moveOn: MoveOn = 'clean'): DrillState {
  const steps = stepsFor(set.length ? set : ['A']);
  const base: DrillState = {
    set: [...set],
    steps,
    step: 0,
    moveOn,
    cycle: 0,
    streak: 0,
    bestStreak: 0,
    checked: [0, 0, 0, 0, 0, 0],
    progress: 0,
    beats: 0,
    feedback: null,
    strings: [],
    previous: null,
    changeFrom: null,
    changeTimed: false,
    session: emptySession(),
  };
  return enterStep(base, 0, null);
}

/** Has the current step done its job? */
function stepDone(s: DrillState): boolean {
  const st = currentStep(s);
  switch (st.stage) {
    case 'string-check':
      return playedStrings(CHORDS[st.chords[0]!].frets).every(
        (str) => s.checked[str]! >= CHECKS_PER_STRING,
      );
    case 'hold':
      return s.moveOn === 'clean' ? s.progress >= HOLD_CLEAN : s.beats >= HOLD_BARS * BEATS_PER_BAR;
    case 'changes':
      return s.moveOn === 'clean'
        ? s.progress >= CHANGES_CLEAN
        : s.beats >= CHANGES_BARS * BEATS_PER_BAR;
    default:
      return false;
  }
}

/** Moves to the next chord in the cycle. */
function advanceCycle(s: DrillState, time: number): DrillState {
  return { ...s, previous: target(s), cycle: s.cycle + 1, changeFrom: time, changeTimed: false };
}

/** Which string a single pluck was, from its pitch (string check). */
export function pluckedString(
  chord: ChordName,
  pitch: { midi: number; cents: number },
): { string: StringIndex; open: boolean } | null {
  const frets = CHORDS[chord].frets;
  const midi = shapeMidi(frets);
  if (Math.abs(pitch.cents) > 35) return null;
  const direct = midi.findIndex((m) => m === pitch.midi);
  if (direct >= 0) return { string: direct as StringIndex, open: false };
  // A string that should be fretted, sounding open: the finger isn't pressing it.
  const open = OPEN_MIDI.findIndex((m, s) => m === pitch.midi && (frets[s] ?? 0) > 0);
  if (open >= 0) return { string: open as StringIndex, open: true };
  // A weak fundamental can read an octave up (a mic: spike 1).
  const octave = midi.flatMap((m, s) => (m !== null && m + 12 === pitch.midi ? [s] : []));
  if (octave.length === 1 && !midi.includes(pitch.midi))
    return { string: octave[0] as StringIndex, open: false };
  return null;
}

function stringCheck(s: DrillState, r: StrumLikeResult): DrillState {
  const chord = target(s);
  const frets = CHORDS[chord].frets;
  const played = playedStrings(frets);
  const hit = r.pitch ? pluckedString(chord, r.pitch) : null;
  if (!hit) {
    return {
      ...s,
      feedback: {
        title: 'Pick one string at a time',
        text: `Start with ${stringName(played.find((p) => s.checked[p]! < CHECKS_PER_STRING) ?? played[0]!)}, and let it ring.`,
        tone: 'neutral',
        icon: '…',
      },
    };
  }
  if (hit.open) {
    return {
      ...s,
      strings: s.strings.map((v, i) => (i === hit.string ? 'miss' : v)),
      feedback: {
        title: `That was ${stringName(hit.string)}, open`,
        text: `Press it at fret ${frets[hit.string]}, just behind the fret, on your fingertip.`,
        tone: 'fault',
        icon: '?',
      },
    };
  }
  const checked = s.checked.map((c, i) =>
    i === hit.string ? Math.min(CHECKS_PER_STRING, c + 1) : c,
  );
  const strings = s.strings.map((v, i) =>
    i === hit.string ? 'ok' : v === 'miss' && checked[i]! >= CHECKS_PER_STRING ? 'ok' : v,
  );
  const next = played.find((p) => checked[p]! < CHECKS_PER_STRING);
  return {
    ...s,
    checked,
    strings,
    feedback: {
      title: `Heard ${stringName(hit.string)}`,
      text:
        next === undefined
          ? 'Every string rings. Now strum the whole chord.'
          : `Now pick ${stringName(next)}.`,
      tone: 'clean',
      icon: '✓',
    },
  };
}

function viewOf(r: StrumLikeResult): StringView[] {
  return r.strings.map((st, i) => {
    if (r.verdict === 'not-heard' && r.faultString === i) return 'miss';
    if (st === 'not-heard') return 'miss';
    if (st === 'extra') return 'extra';
    if (st === 'heard') return 'ok';
    if (st === 'unsure') return 'unsure';
    return 'off';
  });
}

function onStrum(
  s: DrillState,
  r: StrumLikeResult,
  time: number,
  timing: Timing | undefined,
): DrillState {
  const st = currentStep(s);
  const chord = target(s);
  if (r.chord !== chord) {
    // Played just before the change, and judged against the chord it was played for (the
    // detector judges each strum against the target at its onset; validation round 2): it
    // counts for that chord. The diagram and the sentence stay on the new one.
    if (r.chord === s.previous && s.changeFrom !== null && time < s.changeFrom) {
      return countLate(s, r);
    }
    return s; // judged against a chord that is no longer the target
  }
  // A single note is only for the string check.
  if (r.single && st.stage !== 'string-check') return s;
  if (st.stage === 'string-check') {
    const checked = stringCheck(s, r);
    return stepDone(checked) ? enterStep(checked, checked.step + 1, time) : checked;
  }

  const clean = r.verdict === 'clean';
  const fault = r.verdict !== 'clean' && r.verdict !== 'unsure';
  const counts = { ...s.session.counts };
  if (r.verdict !== 'unsure') {
    const c = counts[chord] ?? { strums: 0, clean: 0 };
    counts[chord] = { strums: c.strums + 1, clean: c.clean + (clean ? 1 : 0) };
  }
  let next: DrillState = {
    ...s,
    streak: clean ? s.streak + 1 : fault ? 0 : s.streak,
    bestStreak: Math.max(s.bestStreak, clean ? s.streak + 1 : s.streak),
    feedback: strumFeedback(chord, r, s.moveOn === 'beat' ? (timing ?? null) : null),
    strings: viewOf(r),
    session: { ...s.session, counts },
  };
  if (!clean) return next;

  // A clean strum of the target: time the change into it, count it, maybe move on. Only a
  // change between two different chords is timed: a one-chord mix, or a pair step that
  // starts on the chord the last pair ended on, used to save "D to D" (the plan then
  // suggested practising D to D).
  if (
    st.stage !== 'hold' &&
    s.previous &&
    s.previous !== chord &&
    s.changeFrom !== null &&
    !s.changeTimed
  ) {
    const ms = (time - s.changeFrom) * 1000;
    if (ms > 0 && ms < MAX_CHANGE_MS) {
      const key = pairKey(s.previous, chord);
      const changes = {
        ...next.session.changes,
        [key]: [...(next.session.changes[key] ?? []), ms],
      };
      next = { ...next, session: { ...next.session, changes } };
    }
  }
  next = { ...next, progress: next.progress + 1, changeTimed: true };
  if (st.stage !== 'hold' && s.moveOn === 'clean') next = advanceCycle(next, time);
  if (stepDone(next)) next = enterStep(next, next.step + 1, time);
  return next;
}

/** A result for the chord before the change: its count and the streak, nothing else. */
function countLate(s: DrillState, r: StrumLikeResult): DrillState {
  if (r.single || r.verdict === 'unsure') return s;
  const name = r.chord as ChordName;
  const clean = r.verdict === 'clean';
  const c = s.session.counts[name] ?? { strums: 0, clean: 0 };
  return {
    ...s,
    streak: clean ? s.streak + 1 : 0,
    bestStreak: Math.max(s.bestStreak, clean ? s.streak + 1 : s.streak),
    session: {
      ...s.session,
      counts: {
        ...s.session.counts,
        [name]: { strums: c.strums + 1, clean: c.clean + (clean ? 1 : 0) },
      },
    },
  };
}

function onBeat(s: DrillState, time: number): DrillState {
  const st = currentStep(s);
  if (st.stage === 'string-check') return s;
  let next: DrillState = { ...s, beats: s.beats + 1 };
  if (s.moveOn === 'beat') {
    if (stepDone(next)) return enterStep(next, next.step + 1, time);
    if (st.stage !== 'hold' && next.beats % BEATS_PER_BAR === 0) next = advanceCycle(next, time);
  }
  return next;
}

export function drillReducer(s: DrillState, a: DrillAction): DrillState {
  switch (a.type) {
    case 'strum':
      return onStrum(s, a.result, a.time, a.timing);
    case 'beat':
      return onBeat(s, a.time);
    case 'skip': {
      const st = currentStep(s);
      if (st.stage === 'mix') return { ...advanceCycle(s, s.changeFrom ?? 0), changeFrom: null };
      return enterStep(s, s.step + 1, null);
    }
    case 'move-on':
      return { ...s, moveOn: a.moveOn };
    case 'reset':
      return { ...initialDrill(a.set, s.moveOn), session: s.session };
  }
}

/** "Skip to D", "Skip to changes": what the skip button leads to. */
export function skipLabel(s: DrillState): string {
  const st = currentStep(s);
  if (st.stage === 'mix') return st.chords.length > 1 ? lane(s).next[0]! : 'the next strum';
  const nextStep = s.steps[s.step + 1];
  if (!nextStep) return 'the mix';
  if (nextStep.stage === 'changes') return `${nextStep.chords[0]} to ${nextStep.chords[1]}`;
  if (nextStep.stage === 'mix') return 'the mix';
  if (nextStep.stage === 'hold') return `strumming ${nextStep.chords[0]}`;
  return nextStep.chords[0]!;
}

/** Beats per minute for a speed. */
export function bpmFor(speed: Speed): number {
  return Math.round(BASE_BPM * speed);
}
