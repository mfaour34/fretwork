// The chord tracker: turns onsets into judged strums for the expected chord (plan 5.2).
// Runs inside the Detector (and so in the detection worker) once a chord target is set.
//
// - Each onset is analysed 80-400 ms after it (chord-analysis.ts). The stretch ends early
//   if the next onset comes first.
// - Slow strums (M2 carry-forward a): a strum spread over 250-400 ms gives two onsets. If a
//   second onset follows within MERGE_S and the first stretch heard only some of the
//   expected strings (nothing extra, nothing that sounds like another chord), the two are
//   one strum: it is judged after the second onset and timed from the first.
// - Strums in hiss with no pick noise (M2 carry-forward d): the M2 onset detector sums
//   rises over the whole spectrum, so in loud hiss a re-strum of a still-ringing chord gets
//   lost. With a chord expected, the tracker also watches the energy at that chord's own
//   partials, where hiss is weak, and adds an onset when it jumps and the main detector
//   found none nearby.
// - Driven sound (M2 carry-forward c): distortion compresses the sound, so the M2 onset
//   detector finds false onsets while a chord sustains. On driven sound a strum that brings
//   no rise in level is dropped.
// Results come out about 0.6-0.9 s after the strum (onsets are reported 160 ms late, and the
// stretch must be complete).

import {
  type AnalyseOptions,
  type ChordAnalysis,
  type ShapeSpec,
  OPEN_MIDI,
  analyseChord,
} from './chord-analysis';
import type { PitchReading } from './pitch';
import { median, midiToHz } from './stats';

export interface ChordTarget {
  expected: ShapeSpec;
  /** Chords it might sound like instead. */
  candidates: ShapeSpec[];
}

export interface StrumResult extends ChordAnalysis {
  /** The strum's onset on the capture clock (the first onset of a merged slow strum). */
  frame: number;
  chord: string;
  /** Two onsets taken as one slow strum. */
  merged: boolean;
  /** Found by the chord's own partials rather than the main onset detector. */
  assisted: boolean;
  /** Median clear pitch in the stretch, for single plucks (string check). */
  pitch: { midi: number; cents: number } | null;
  /** Level of the strum's first 30 ms over the 50 ms before, dB. */
  riseDb: number;
}

export const ANALYSE_FROM_S = 0.08;
export const ANALYSE_TO_S = 0.4;
/** Onsets closer than this may be one slow strum (M2 carry-forward a). */
export const MERGE_S = 0.42;
/** Onsets reach the tracker about this late (onsets.ts sustain check). */
const ONSET_REPORT_DELAY_S = 0.2;
/** Shortest stretch worth analysing. */
const MIN_STRETCH_S = 0.06;
/** Assisted onsets: the chord's partials must jump this much (dB)... */
const ASSIST_RISE_DB = 6;
/** ...back to within this of their loudest in the last 1.5 s (a re-strum, not a wobble)... */
const ASSIST_NEAR_MAX_DB = 6;
/** ...and carry at least this share of the sound (another chord ringing doesn't). */
const ASSIST_MIN_SHARE = 0.3;
/** ...stand this far above the noise in those partials (dB)... */
const ASSIST_ABOVE_NOISE_DB = 20;
/** ...and be this far from any main onset (s). */
const ASSIST_CLEAR_S = 0.3;
/** Driven sound: a strum with less rise than this (dB) is the sustain wobbling. */
const DRIVEN_MIN_RISE_DB = 1;
/** A normal strum has struck all its strings this long after its onset (s). */
const STRUM_OVER_S = 0.12;
/** The stretch starts at most this long after the onset, however slow the strum (s). */
const MAX_START_S = 0.3;
/** A string's attack: high-frequency energy jumping this much (dB). */
const STRIKE_JUMP_DB = 6;
const RING = 1 << 18; // about 5.5 s at 48 kHz
const ASSIST_WINDOW = 2048;
const ASSIST_HISTORY = 160;
const ASSIST_MAX_HOPS = 140;

interface Pending {
  frame: number;
  assisted: boolean;
  /** Set once merging has been decided. */
  from?: number;
  merged?: boolean;
}

export class ChordTracker {
  private readonly sampleRate: number;
  private readonly kind: AnalyseOptions['kind'];
  private target: ChordTarget;
  private readonly ring = new Float32Array(RING);
  /** Frame of the next sample to be written; null before the first. */
  private end: number | null = null;
  private start = 0;
  private onsets: { frame: number; assisted: boolean }[] = [];
  private pending: Pending[] = [];
  private pitches: { frame: number; reading: PitchReading }[] = [];
  private floorDb = -100;
  // Assisted onsets
  private partialHz: number[] = [];
  private readonly energy = new Float64Array(ASSIST_HISTORY);
  private hops = 0;
  private sinceHop = 0;
  private assistCandidates: number[] = [];
  private lastAssist = -Infinity;
  private readonly hann = new Float64Array(ASSIST_WINDOW);

  constructor(sampleRate: number, target: ChordTarget, kind: AnalyseOptions['kind'] = 'usb-amp') {
    this.sampleRate = sampleRate;
    this.kind = kind;
    this.target = target;
    for (let i = 0; i < ASSIST_WINDOW; i++)
      this.hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (ASSIST_WINDOW - 1));
    this.setTarget(target);
  }

  setTarget(target: ChordTarget): void {
    this.target = target;
    const hz = new Set<number>();
    target.expected.frets.forEach((f, s) => {
      if (f === null) return;
      const f0 = midiToHz(OPEN_MIDI[s]! + f);
      for (let h = 1; h <= 3 && f0 * h < 1400; h++) hz.add(Math.round(f0 * h * 10) / 10);
    });
    this.partialHz = [...hz];
    this.energy.fill(-200);
  }

  /** Samples in, in order; `frame` is the capture-clock frame of x[0]. */
  pushSamples(x: ArrayLike<number>, frame: number): void {
    if (this.end === null || frame !== this.end) {
      this.end = frame;
      this.start = frame;
    }
    for (let i = 0; i < x.length; i++) {
      this.ring[(this.end + i) & (RING - 1)] = x[i]!;
      if (++this.sinceHop === 512) {
        this.sinceHop = 0;
        this.assistHop(this.end + i + 1);
      }
    }
    this.end += x.length;
    this.start = Math.max(this.start, this.end - RING);
  }

  onset(frame: number): void {
    this.addOnset(frame, false);
  }

  pitch(frame: number, reading: PitchReading): void {
    this.pitches.push({ frame, reading });
    if (this.pitches.length > 400) this.pitches.splice(0, this.pitches.length - 400);
  }

  setFloor(db: number): void {
    this.floorDb = db;
  }

  private addOnset(frame: number, assisted: boolean): void {
    this.onsets.push({ frame, assisted });
    this.onsets.sort((a, b) => a.frame - b.frame);
    if (this.onsets.length > 64) this.onsets.splice(0, this.onsets.length - 64);
    this.pending.push({ frame, assisted });
    this.pending.sort((a, b) => a.frame - b.frame);
  }

  private s(seconds: number): number {
    return Math.round(seconds * this.sampleRate);
  }

  /** Judged strums whose stretch is complete. */
  poll(): StrumResult[] {
    if (this.end === null) return [];
    this.confirmAssists();
    const out: StrumResult[] = [];
    const end = this.end;
    for (const p of [...this.pending]) {
      // Wait until any second onset of a slow strum has been reported.
      if (p.from === undefined) {
        if (end < p.frame + this.s(MERGE_S + ONSET_REPORT_DELAY_S)) break;
        this.decideMerge(p);
      }
      const from = p.from!;
      if (end < from + this.s(MAX_START_S + 0.02)) break;
      const next = this.onsets.find((o) => o.frame > from);
      const limit = next ? next.frame - this.s(0.01) : Infinity;
      // A slow strum is still being played 80 ms after its onset: start once its last
      // string has been struck, so the stretch holds the whole chord and no attacks.
      let start = from + this.s(ANALYSE_FROM_S);
      // (The next strum's own attack may come a little before its onset time.)
      const last = this.lastStrike(
        from + this.s(0.02),
        Math.min(from + this.s(MAX_START_S), limit - this.s(0.04)),
      );
      if (last !== null && limit - (last + this.s(0.04)) >= this.s(MIN_STRETCH_S * 2))
        start = Math.min(from + this.s(MAX_START_S), Math.max(start, last + this.s(0.04)));
      const stop = Math.min(start + this.s(ANALYSE_TO_S - ANALYSE_FROM_S), limit);
      // The stretch must be complete, and any onset inside it known.
      if (end < stop + this.s(ONSET_REPORT_DELAY_S) && !(next && end >= stop)) break;
      this.pending.splice(this.pending.indexOf(p), 1);
      const result = this.judge(p, start, stop);
      if (result) out.push(result);
    }
    return out;
  }

  private decideMerge(p: Pending): void {
    p.from = p.frame;
    p.merged = false;
    const second = this.onsets.find(
      (o) => o.frame > p.frame && o.frame - p.frame <= this.s(MERGE_S),
    );
    if (!second) return;
    // Still strumming: strings were still being struck well after the first onset, so the
    // second onset adds the strings of the same strum. A normal strum has struck all its
    // strings within about 120 ms; a fresh strum follows a gap while the hand turns. (The
    // strum as a whole is then judged against the expected chord, from the second onset.)
    const still = this.lastStrike(p.frame + this.s(STRUM_OVER_S), second.frame - this.s(0.04));
    if (still === null) return;
    p.from = second.frame;
    p.merged = true;
    this.pending = this.pending.filter((q) => q.frame !== second.frame);
  }

  /**
   * The last string struck between `from` and `to` (its frame), if any. A string's attack
   * is a sudden burst of high frequencies: 4 ms frames of the first difference (which
   * favours them) that jump STRIKE_JUMP_DB over the frame before and over the median.
   */
  private lastStrike(from: number, to: number): number | null {
    if (to <= from || from < this.start + this.s(0.01)) return null;
    const n = this.s(0.004);
    const frames: number[] = [];
    for (let f = from - n; f + n <= to; f += n) {
      let e = 0;
      for (let i = f; i < f + n; i++) {
        const d = this.ring[i & (RING - 1)]! - this.ring[(i - 1) & (RING - 1)]!;
        e += d * d;
      }
      frames.push(10 * Math.log10(e / n + 1e-30));
    }
    const sorted = [...frames].sort((a, b) => a - b);
    const mid = sorted[sorted.length >> 1]!;
    let last: number | null = null;
    for (let j = 1; j < frames.length; j++) {
      if (frames[j]! - frames[j - 1]! >= STRIKE_JUMP_DB && frames[j]! - mid >= STRIKE_JUMP_DB)
        last = from - n + j * n;
    }
    return last;
  }

  private stretch(from: number, to: number): Float32Array | null {
    if (to - from < this.s(MIN_STRETCH_S) || from < this.start || this.end === null) return null;
    to = Math.min(to, this.end);
    const x = new Float32Array(to - from);
    for (let i = 0; i < x.length; i++) x[i] = this.ring[(from + i) & (RING - 1)]!;
    return x;
  }

  private analyse(from: number, to: number): ChordAnalysis | null {
    const x = this.stretch(from, to);
    if (!x) return null;
    return analyseChord(x, this.target.expected, this.target.candidates, {
      sampleRate: this.sampleRate,
      floorDb: this.floorDb,
      kind: this.kind,
    });
  }

  private levelDb(from: number, to: number): number {
    let sum = 0;
    const a = Math.max(from, this.start);
    for (let f = a; f < to; f++) {
      const v = this.ring[f & (RING - 1)]!;
      sum += v * v;
    }
    return 10 * Math.log10(sum / Math.max(1, to - a) + 1e-24);
  }

  private judge(p: Pending, from: number, to: number): StrumResult | null {
    const analysis = this.analyse(from, to);
    if (!analysis) return null;
    const riseDb =
      this.levelDb(p.frame, p.frame + this.s(0.03)) -
      this.levelDb(p.frame - this.s(0.06), p.frame - this.s(0.01));
    if (analysis.driven && riseDb < DRIVEN_MIN_RISE_DB) return null;
    const readings = this.pitches.filter((r) => r.frame >= from && r.frame <= to);
    let pitch: StrumResult['pitch'] = null;
    if (readings.length) {
      const hz = median(readings.map((r) => r.reading.hz));
      const exact = 69 + 12 * Math.log2(hz / 440);
      pitch = { midi: Math.round(exact), cents: (exact - Math.round(exact)) * 100 };
    }
    return {
      ...analysis,
      frame: p.frame,
      chord: this.target.expected.name,
      merged: p.merged ?? false,
      assisted: p.assisted,
      pitch,
      riseDb,
    };
  }

  // ---------------------------------------------------------------- assisted onsets

  private assistHop(hopEnd: number): void {
    if (hopEnd - this.start < ASSIST_WINDOW) return;
    let total = 0;
    const from = hopEnd - ASSIST_WINDOW;
    let all = 0;
    for (let i = 0; i < ASSIST_WINDOW; i++) {
      const v = this.ring[(from + i) & (RING - 1)]! * this.hann[i]!;
      all += v * v;
    }
    for (const hz of this.partialHz) {
      const k = 2 * Math.cos((2 * Math.PI * hz) / this.sampleRate);
      let s1 = 0;
      let s2 = 0;
      for (let i = 0; i < ASSIST_WINDOW; i++) {
        const v = this.ring[(from + i) & (RING - 1)]! * this.hann[i]! + k * s1 - s2;
        s2 = s1;
        s1 = v;
      }
      total += Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2);
    }
    const db = 10 * Math.log10(total + 1e-30);
    // Share of the sound in the chord's partials (a sinusoid's Goertzel power is N/3 times
    // its windowed energy): low when another chord is ringing.
    const share = (total * 3) / ASSIST_WINDOW / (all + 1e-30);
    const i = this.hops++;
    this.energy[i % ASSIST_HISTORY] = db;
    if (i < 10) return;
    let before = Infinity;
    for (let j = i - 8; j <= i - 3; j++)
      before = Math.min(before, this.energy[j % ASSIST_HISTORY]!);
    let loudest = -Infinity;
    for (let j = Math.max(0, i - ASSIST_MAX_HOPS); j <= i - 9; j++)
      loudest = Math.max(loudest, this.energy[j % ASSIST_HISTORY]!);
    // Noise in these partials: white noise of the floor's RMS through the same window.
    const noiseDb =
      Math.max(-100, this.floorDb) +
      10 * Math.log10(this.partialHz.length * ((3 * ASSIST_WINDOW) / 8));
    const frame = hopEnd - ASSIST_WINDOW / 2 - 256;
    if (
      db - before >= ASSIST_RISE_DB &&
      share >= ASSIST_MIN_SHARE &&
      db >= loudest - ASSIST_NEAR_MAX_DB &&
      db >= noiseDb + ASSIST_ABOVE_NOISE_DB &&
      frame - this.lastAssist >= this.s(ASSIST_CLEAR_S)
    ) {
      this.lastAssist = frame;
      this.assistCandidates.push(frame);
    }
  }

  /** An assisted onset counts once the main detector has had time to report its own. */
  private confirmAssists(): void {
    const end = this.end ?? 0;
    const keep: number[] = [];
    for (const c of this.assistCandidates) {
      if (end < c + this.s(ONSET_REPORT_DELAY_S + 0.05)) {
        keep.push(c);
        continue;
      }
      const near = this.onsets.some(
        (o) => o.frame > c - this.s(ASSIST_CLEAR_S) && o.frame < c + this.s(0.15),
      );
      if (!near) this.addOnset(c, true);
    }
    this.assistCandidates = keep;
  }
}
