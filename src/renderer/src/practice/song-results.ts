// Song results (design/Results.dc.html): the score, each bar's state, one coaching tip (the
// most common problem, and the bar where it happens most), and the weak bars to practise
// slower. Pure: the Play screen hands over its passes; the Results screen shows them.

import { stringName } from '../music/strings';
import type { ConvertedSong } from '../songs/types';
import {
  type BarRange,
  type Mode,
  type Problem,
  type SongStep,
  type StepResult,
  noteWords,
  scored,
} from './song-practice';

/** A finished practice of one song, as the Results screen gets it. */
export interface SongSession {
  songId: string;
  title: string;
  /** "Verse" or "Bars 5-8", if only part of the song was practised. */
  part?: string;
  mode: Mode;
  speed: number;
  range: BarRange;
  trackIndex: number;
  difficulty: ConvertedSong['difficulty'];
  steps: SongStep[];
  /** Each pass through the bars, oldest first; the last may be unfinished. */
  passes: StepResult[][];
  /** Chord name per bar seq, for the bar tiles. */
  barChords: Record<number, string | undefined>;
  minutes: number;
  /** The last pass reached the end of the bars. */
  completed: boolean;
}

export type BarState = 'clean' | 'work' | 'unplayed';

export interface BarView {
  seq: number;
  chord: string;
  state: BarState;
  /** "Clean", "Early", "Late", "Note missing", "Skipped", "Retried". */
  label: string;
}

export interface Tip {
  title: string;
  text: string;
}

export interface SongReport {
  /** 0-100, the last pass (or the best finished one). */
  score: number;
  /** The first pass, when there was more than one. */
  firstScore: number | null;
  bars: BarView[];
  tip: Tip | null;
  /** Bars that need work (seq), for "practise the weak bars slower". */
  weak: BarRange | null;
  /** Scored steps played (heard, missed or skipped) in the reported pass. */
  played: number;
  headline: string;
}

/** A step counts as right: heard at the first try (wait) or on time (play along). */
export function isRight(r: StepResult): boolean {
  return r.outcome === 'first' || r.outcome === 'on';
}

function played(r: StepResult): boolean {
  return r.outcome !== 'pending' && r.outcome !== 'auto';
}

/** Percent of the scored steps played right in one pass (null if none was played). */
export function passScore(
  steps: readonly SongStep[],
  results: readonly StepResult[],
): number | null {
  let n = 0;
  let right = 0;
  results.forEach((r, i) => {
    if (!scored(steps[i]!) || !played(r)) return;
    n++;
    if (isRight(r)) right++;
  });
  return n ? Math.round((100 * right) / n) : null;
}

function barLabel(results: readonly StepResult[]): { state: BarState; label: string } {
  const p = results.filter(played);
  if (!p.length) return { state: 'unplayed', label: 'Not played' };
  if (p.every(isRight)) return { state: 'clean', label: 'Clean' };
  const count = (o: StepResult['outcome']) => p.filter((r) => r.outcome === o).length;
  const options: [number, string][] = [
    [count('missed'), 'Note missing'],
    [count('skipped'), 'Skipped'],
    [count('early'), 'Early'],
    [count('late'), 'Late'],
    [count('retried'), 'Took a few tries'],
  ];
  options.sort((a, b) => b[0] - a[0]);
  return { state: 'work', label: options[0]![1] };
}

/** The pass the report is about: the last one with anything played. */
function reportPass(s: SongSession): StepResult[] {
  for (let i = s.passes.length - 1; i >= 0; i--) if (s.passes[i]!.some(played)) return s.passes[i]!;
  return s.passes[s.passes.length - 1] ?? [];
}

function problemKey(p: Problem): string {
  switch (p.kind) {
    case 'note':
      return `note:${p.string}`;
    case 'chord-string':
      return `chord:${p.chord}:${p.string}`;
    case 'extra':
      return `extra:${p.chord}:${p.string}`;
    case 'sounds-like':
      return `like:${p.chord}:${p.like}`;
    case 'early':
    case 'late':
      return p.kind;
  }
}

/** One tip from the most common problem; the bar where it happens most names the change. */
export function coachingTip(s: SongSession, results: readonly StepResult[]): Tip | null {
  const tally = new Map<string, { p: Problem; n: number; bars: Map<number, number> }>();
  results.forEach((r, i) => {
    if (!r.problem || isRight(r)) return;
    const k = problemKey(r.problem);
    const t = tally.get(k) ?? { p: r.problem, n: 0, bars: new Map() };
    t.n++;
    const seq = s.steps[i]!.seq;
    t.bars.set(seq, (t.bars.get(seq) ?? 0) + 1);
    tally.set(k, t);
  });
  const skipped = results.filter((r) => r.outcome === 'skipped').length;
  const top = [...tally.values()].sort((a, b) => b.n - a.n)[0];
  if (!top) {
    return skipped
      ? {
          title: `You skipped ${skipped === 1 ? 'one bit' : `${skipped} bits`}`,
          text: 'Try those bars again slower, in Wait for me mode, before playing along.',
        }
      : null;
  }
  const bar = [...top.bars.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const chord = s.barChords[bar];
  const before = s.barChords[bar - 1];
  const change = chord && before && before !== chord ? chord : null;
  const p = top.p;
  switch (p.kind) {
    case 'early':
      return change
        ? {
            title: `You rush the change into ${change}`,
            text: `Count the last beat of the ${before} bar out loud, then move.`,
          }
        : {
            title: 'You play a little early',
            text: 'Wait for the click, and count along out loud.',
          };
    case 'late':
      return change
        ? {
            title: `The change into ${change} comes late`,
            text: `Look at the ${change} box before the bar ends, and start moving on the last beat.`,
          }
        : {
            title: 'You play a little late',
            text: 'Look ahead to the next note while this one rings.',
          };
    case 'note':
      return {
        title: `${stringName(p.string).replace(/^the/, 'The')} is often not heard`,
        text: `For notes like ${noteWords(p.string, s.steps.find((st) => st.event.notes[0]?.string === p.string)?.event.notes[0]?.fret ?? 0)}, pick a little harder and press just behind the fret.`,
      };
    case 'chord-string':
      return {
        title: `In ${p.chord ?? 'the chord'}, ${stringName(p.string)} is often not heard`,
        text: 'Come up onto your fingertips so no finger leans on that string.',
      };
    case 'extra':
      return {
        title: `In ${p.chord ?? 'the chord'}, ${stringName(p.string)} rings when it shouldn’t`,
        text: 'Start your strum on the first string the picture shows.',
      };
    case 'sounds-like':
      return {
        title: `${p.chord ?? 'The chord'} sometimes sounds like ${p.like}`,
        text: 'Check each finger against the picture before you strum.',
      };
  }
}

/** The smallest range of bars covering the ones that need work, or null. */
export function weakBars(bars: readonly BarView[]): BarRange | null {
  const work = bars.filter((b) => b.state === 'work').map((b) => b.seq);
  if (!work.length) return null;
  return { from: Math.min(...work), to: Math.max(...work) };
}

export function songReport(s: SongSession): SongReport {
  const pass = reportPass(s);
  const scores = s.passes.map((p) => passScore(s.steps, p)).filter((x): x is number => x !== null);
  const score = scores[scores.length - 1] ?? 0;
  const firstScore = scores.length > 1 ? scores[0]! : null;
  const bySeq = new Map<number, StepResult[]>();
  s.steps.forEach((st, i) => {
    if (!scored(st)) return;
    bySeq.set(st.seq, [...(bySeq.get(st.seq) ?? []), pass[i] ?? { outcome: 'pending', tries: 0 }]);
  });
  const bars: BarView[] = [...bySeq.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([seq, rs]) => ({ seq, chord: s.barChords[seq] ?? `Bar ${seq + 1}`, ...barLabel(rs) }));
  const tip = coachingTip(s, pass);
  const weak = weakBars(bars);
  const headline =
    score >= 95
      ? `${s.part ?? 'The song'} is clean`
      : score >= 75
        ? `${s.part ?? 'The song'} is nearly there`
        : score >= 40
          ? `${s.part ?? 'The song'} is coming along`
          : 'A good start';
  const played = pass.filter(
    (r, i) => s.steps[i] && scored(s.steps[i]!) && r.outcome !== 'pending',
  ).length;
  return { score, firstScore, bars, tip, weak, headline, played };
}

/** Speed for "practise the weak bars slower": 20 points slower, not under 40%. */
export function slowerSpeed(speed: number): number {
  return Math.max(0.4, Math.round((speed - 0.2) * 10) / 10);
}
