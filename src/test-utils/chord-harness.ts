// Test helper: the chord detection regression harness (plan section 6). Runs the real
// pipeline (Detector → onsets → chord tracker → chord analysis) over synthetic takes or real
// recordings, and scores each strum against its label. Node only.

import { faultDetectable } from '../renderer/src/audio/dsp/chord-analysis';
import type { StrumResult } from '../renderer/src/audio/dsp/chord-tracker';
import { Detector } from '../renderer/src/audio/dsp/detector';
import { CHORDS, type ChordName } from '../renderer/src/music/chords';
import { targetFor } from '../renderer/src/music/targets';
import {
  type InputKind,
  type InputOptions,
  type StrumSpec,
  type SynthVariant,
  asInput,
  renderStrums,
  rng,
} from './guitar-synth';
import {
  type Hit,
  type Tone,
  chain as additiveChain,
  render as renderAdditive,
} from './additive-synth';

export type Fault = 'clean' | 'missing' | 'extra' | 'wrong';

export interface TakeLabel {
  chord: ChordName;
  fault: Fault;
  /** The muted string (missing) or the extra string. */
  string?: number;
  /** The chord actually played (wrong). */
  playedName?: string;
}

export interface StrumScore {
  label: TakeLabel;
  input: InputKind | 'real';
  /** null: no strum was reported for this strike. */
  result: StrumResult | null;
  /** The label's fault can't be heard by design (the string shares all its partials). */
  byDesign: boolean;
}

/** Runs the detector with the chord target over a take; returns every judged strum. */
export function detectStrums(
  x: Float32Array,
  sampleRate: number,
  chord: ChordName,
  kind: 'usb-amp' | 'mic',
  set: readonly ChordName[] = [],
  {
    targetAtS = 0,
    changes = [],
  }: {
    /** The drill opens (the target is set) this long after the input (s). */
    targetAtS?: number;
    /** Later target changes, in time order (one-minute changes: the next chord of the pair). */
    changes?: readonly { atS: number; chord: ChordName }[];
  } = {},
): StrumResult[] {
  const detector = new Detector({ sampleRate, levelEveryHops: 8 });
  const target = { ...targetFor(chord, set), kind };
  let targetSet = false;
  let next = 0;
  const out: StrumResult[] = [];
  for (let s = 0; s < x.length; s += 128) {
    if (!targetSet && s >= targetAtS * sampleRate) {
      detector.setChordTarget(target);
      targetSet = true;
    }
    while (targetSet && next < changes.length && s >= changes[next]!.atS * sampleRate) {
      detector.setChordTarget({ ...targetFor(changes[next]!.chord, set), kind });
      next++;
    }
    for (const e of detector.push(x.subarray(s, Math.min(x.length, s + 128)), s)) {
      if (e.type === 'strum') out.push(e.strum);
    }
  }
  // Let the last strum finish: a second of silence.
  const tail = new Float32Array(128);
  for (let s = x.length; s < x.length + sampleRate; s += 128) {
    for (const e of detector.push(tail, s)) if (e.type === 'strum') out.push(e.strum);
  }
  return out;
}

/** Can this fault be heard at all on this input (plan 5.2: shared partials are "unsure")? */
export function faultByDesign(label: TakeLabel, kind: 'usb-amp' | 'mic'): boolean {
  if (label.fault !== 'missing' || label.string === undefined) return false;
  return !faultDetectable(CHORDS[label.chord].frets, label.string, kind);
}

/** Strum results matched to the strikes at `times` (first reported within -50…+150 ms). */
export function matchStrums(
  results: StrumResult[],
  times: number[],
  sr: number,
): (StrumResult | null)[] {
  const used = new Set<StrumResult>();
  return times.map((t) => {
    const r = results.find(
      (q) => !used.has(q) && q.frame / sr >= t - 0.05 && q.frame / sr <= t + 0.15,
    );
    if (r) used.add(r);
    return r ?? null;
  });
}

export interface SynthOptions {
  strums?: number;
  gapS?: number;
  seed?: number;
  spreadMs?: [number, number];
  pick?: boolean;
  detuneCents?: number;
  /** Synth family: our Karplus-Strong ('even', 'rough') or the additive one (round 2). */
  variant?: SynthVariant | 'additive';
  /** Hum and room noise (guitar-synth.ts InputOptions). */
  noise?: Omit<InputOptions, 'seed'>;
  /** Strum direction for strum k (default: every third strum is up). */
  direction?: (k: number) => 'up' | 'down';
}

/** The fretting for a take: the chord, with the fault applied. */
export function takeShape(label: TakeLabel): { frets: (number | null)[]; muted: number[] } {
  const chord = CHORDS[label.chord];
  const frets = [...chord.frets];
  if (label.fault === 'missing' && label.string !== undefined) {
    frets[label.string] = null;
    return { frets, muted: [label.string] };
  }
  if (label.fault === 'extra' && label.string !== undefined) {
    frets[label.string] = 0;
    return { frets, muted: [] };
  }
  if (label.fault === 'wrong') {
    const like = chord.tips.soundsLike.find((s) => s.name === label.playedName);
    if (!like) throw new Error(`No neighbour ${label.playedName} for ${label.chord}`);
    return { frets: [...like.frets], muted: [] };
  }
  return { frets, muted: [] };
}

/** A synthetic take: a few strums of one labelled shape on one input. */
export function synthTake(
  label: TakeLabel,
  input: InputKind,
  {
    strums = 4,
    gapS = 1.4,
    seed = 1,
    spreadMs = [8, 20],
    pick = true,
    detuneCents = 8,
    variant = 'even',
    noise = {},
    direction: dir = (k) => (k % 3 === 2 ? 'up' : 'down'),
  }: SynthOptions = {},
  sr = 48000,
): { x: Float32Array; times: number[] } {
  const random = rng(seed * 7919 + label.chord.length * 13 + (label.string ?? 9) * 101);
  const { frets, muted } = takeShape(label);
  const specs: StrumSpec[] = [];
  const times: number[] = [];
  let t = 0.6;
  for (let k = 0; k < strums; k++) {
    const spread = spreadMs[0] + random() * (spreadMs[1] - spreadMs[0]);
    const direction = dir(k);
    specs.push({
      atS: t,
      frets,
      muted,
      direction,
      spreadMs: spread,
      amplitude: 0.05 * 10 ** (((random() * 2 - 1) * 3) / 20),
      pick,
      detuneCents: [0, 1, 2, 3, 4, 5].map(() => (random() * 2 - 1) * detuneCents),
      seed: seed * 100 + k,
    });
    times.push(t);
    t += gapS + (random() * 2 - 1) * 0.2;
  }
  return { x: renderSpecs(specs, t + 0.8, input, variant, noise, seed, sr), times };
}

/** One strum of a sequence: when, and what is played. */
export interface SequenceStrum {
  atS: number;
  label: TakeLabel;
  direction?: 'up' | 'down';
}

/**
 * A take of any sequence of strums (validation round 2: a strum right as the drill opens,
 * then strums with a muted string; a chord change).
 */
export function synthSequence(
  strums: readonly SequenceStrum[],
  input: InputKind,
  {
    seed = 1,
    spreadMs = [8, 20],
    pick = true,
    detuneCents = 8,
    variant = 'even',
    noise = {},
    tailS = 1.5,
  }: Omit<SynthOptions, 'strums' | 'gapS' | 'direction'> & { tailS?: number } = {},
  sr = 48000,
): Float32Array {
  const random = rng(seed * 104729 + strums.length);
  const specs: StrumSpec[] = strums.map((st, k) => {
    const { frets, muted } = takeShape(st.label);
    return {
      atS: st.atS,
      frets,
      muted,
      direction: st.direction ?? (k % 2 ? 'up' : 'down'),
      spreadMs: spreadMs[0] + random() * (spreadMs[1] - spreadMs[0]),
      amplitude: 0.05 * 10 ** (((random() * 2 - 1) * 3) / 20),
      pick,
      detuneCents: [0, 1, 2, 3, 4, 5].map(() => (random() * 2 - 1) * detuneCents),
      seed: seed * 100 + k,
    };
  });
  const end = Math.max(...strums.map((st) => st.atS)) + tailS;
  return renderSpecs(specs, end, input, variant, noise, seed, sr);
}

function renderSpecs(
  specs: readonly StrumSpec[],
  durationS: number,
  input: InputKind,
  variant: SynthVariant | 'additive',
  noise: Omit<InputOptions, 'seed'>,
  seed: number,
  sr: number,
): Float32Array {
  if (variant === 'additive') {
    // The amp is a strat through USB, the mic an acoustic guitar in a room.
    const tone: Tone = input === 'mic' ? 'acoustic' : input === 'driven' ? 'humbucker' : 'strat';
    const hits: Hit[] = specs.map((sp) => ({
      at: sp.atS,
      frets: [...sp.frets],
      muted: sp.muted ? [...sp.muted] : undefined,
      spreadMs: sp.spreadMs,
      up: sp.direction === 'up',
      amp: 0.2 * ((sp.amplitude ?? 0.05) / 0.05),
      cents: sp.detuneCents ? [...sp.detuneCents] : undefined,
      scatterDb: 2.5,
    }));
    const peakDb = tone === 'acoustic' ? -20 : -14;
    const dryA = renderAdditive(durationS, sr, hits, seed, tone);
    const x = additiveChain(dryA, sr, {
      tone,
      peakDb,
      noiseDb:
        noise.pinkBelowPeakDb !== undefined
          ? peakDb - noise.pinkBelowPeakDb
          : tone === 'acoustic'
            ? -66
            : -86,
      humDb: noise.humBelowPeakDb !== undefined ? peakDb - noise.humBelowPeakDb : undefined,
      humHz: noise.humHz,
      pink: tone === 'acoustic' || noise.pinkBelowPeakDb !== undefined,
      seed,
    });
    return x;
  }
  const dry = renderStrums(durationS, sr, specs, variant);
  return asInput(dry, sr, input, { seed, ...noise });
}

/** Every labelled take for one chord: clean, each played string missing, each muted string extra, each neighbour. */
export function labelsFor(chord: ChordName): TakeLabel[] {
  const def = CHORDS[chord];
  const out: TakeLabel[] = [{ chord, fault: 'clean' }];
  def.frets.forEach((f, s) => {
    if (f !== null) out.push({ chord, fault: 'missing', string: s });
  });
  def.frets.forEach((f, s) => {
    if (f === null) out.push({ chord, fault: 'extra', string: s });
  });
  for (const n of def.tips.soundsLike) out.push({ chord, fault: 'wrong', playedName: n.name });
  return out;
}

// ---------------------------------------------------------------- scoring

export interface Tally {
  /** Strums whose clean / not clean call was right. */
  cleanRight: number;
  cleanTotal: number;
  /** Detectable missing strings named right. */
  namedRight: number;
  namedTotal: number;
  /** Clean strums reported "not heard". */
  falseNotHeard: number;
  cleanStrums: number;
  /** Strums with no result at all. */
  missed: number;
  /** Missing-string strums that can't be heard by design (left out of the figures). */
  byDesign: number;
  unsure: number;
  total: number;
}

export function emptyTally(): Tally {
  return {
    cleanRight: 0,
    cleanTotal: 0,
    namedRight: 0,
    namedTotal: 0,
    falseNotHeard: 0,
    cleanStrums: 0,
    missed: 0,
    byDesign: 0,
    unsure: 0,
    total: 0,
  };
}

/** Adds one strum to a tally. Unsure counts as "not clean"; a missed strum as wrong. */
export function addScore(t: Tally, s: StrumScore): void {
  t.total++;
  const r = s.result;
  if (!r) t.missed++;
  if (r?.verdict === 'unsure') t.unsure++;
  if (s.byDesign) {
    t.byDesign++;
    return;
  }
  const labelClean = s.label.fault === 'clean';
  t.cleanTotal++;
  if (r && (r.verdict === 'clean') === labelClean) t.cleanRight++;
  if (labelClean) {
    t.cleanStrums++;
    if (r?.verdict === 'not-heard') t.falseNotHeard++;
  }
  if (s.label.fault === 'missing') {
    t.namedTotal++;
    if (r?.verdict === 'not-heard' && r.faultString === s.label.string) t.namedRight++;
  }
}

export function pct(a: number, b: number): string {
  return b ? `${((100 * a) / b).toFixed(1)}%` : '-';
}

export function describe(s: StrumScore): string {
  const r = s.result;
  const l = s.label;
  const lab = `${l.chord} ${l.fault}${l.string !== undefined ? ` s${l.string}` : ''}${l.playedName ? ` (${l.playedName})` : ''}`;
  if (!r) return `${lab}: no strum`;
  const str = r.strings
    .map((st, i) => (st === 'unsure' ? (r.unsureWhy[i] ?? 'u')[0]!.toUpperCase() : st[0]))
    .join('');
  return `${lab}: ${r.verdict}${r.faultString !== null ? ` s${r.faultString}` : ''}${r.soundsLike ? ` like ${r.soundsLike}` : ''} [${str}] lv ${r.levels.map((v) => (v === null ? '-' : v.toFixed(0))).join(',')}${r.driven ? ' driven' : ''}${r.merged ? ' merged' : ''}`;
}
