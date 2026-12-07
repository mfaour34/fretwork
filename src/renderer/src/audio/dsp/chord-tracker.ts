// The chord tracker: turns onsets into judged strums for the expected chord (plan 5.2).
// Runs inside the Detector (and so in the detection worker) once a chord target is set.
//
// - Each onset is analysed 80-400 ms after it (chord-analysis.ts). The stretch ends early
//   if the next onset comes first, and starts later if strings are still being struck.
// - Slow strums (M2 carry-forward a): a strum spread over 250-450 ms gives two onsets. The
//   two are one strum if strings were still being struck between them, or if the second
//   onset brings energy only at the strings the first part hadn't sounded. It is judged
//   after the second onset and timed from the first. A second onset within MERGE_S that is
//   neither, and brings no rise in level, is dropped (it isn't a new strum either).
// - Strums in hiss with no pick noise (M2 carry-forward d): the M2 onset detector sums
//   rises over the whole spectrum, so in loud hiss a re-strum of a still-ringing chord gets
//   lost. With a chord expected, the tracker also watches the energy at that chord's own
//   partials, where hiss is weak, and adds an onset when it jumps on at least two strings,
//   still sounds 100-150 ms later, and the main detector found none nearby.
// - Driven sound (M2 carry-forward c): distortion compresses the sound, so the M2 onset
//   detector finds false onsets while a chord sustains. On driven sound a strum that brings
//   no rise in level is dropped.
// - Evidence (validation round 1): a knock, a thump or a voice is not a strum. A result
//   needs at least half the strings that can be judged heard (or another chord's notes,
//   for "sounds like"); otherwise nothing is reported, except a single clear, steady note of
//   the shape, which is reported as a single pluck (for the string check).
// - The room (validation round 1): while nobody plays, the tracker keeps the spectrum of
//   the background (hum, a fan, room noise), so a partial is compared with the noise at its
//   own frequency; mains hum (found by the Detector) masks its harmonics.
// Results come out about 0.6-1 s after the strum (onsets are reported 160 ms late, and the
// stretch must be complete).

import {
  type AnalyseOptions,
  type Background,
  type ChordAnalysis,
  type ShapeSpec,
  OPEN_MIDI,
  analyseChord,
  faultDetectable,
  seriesShare,
} from './chord-analysis';
import { Fft } from './fft';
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
  /**
   * A single clear note of the shape, not a strum: too few strings for a chord verdict
   * (always 'unsure'). Only the string check uses these.
   */
  single?: boolean;
}

export const ANALYSE_FROM_S = 0.08;
export const ANALYSE_TO_S = 0.4;
/** Onsets closer than this may be one slow strum (M2 carry-forward a). */
export const MERGE_S = 0.5;
/** Onsets reach the tracker about this late (onsets.ts sustain check). */
const ONSET_REPORT_DELAY_S = 0.2;
/** Shortest stretch worth analysing. */
const MIN_STRETCH_S = 0.06;
/** Assisted onsets: the chord's partials must jump this much (dB)... */
const ASSIST_RISE_DB = 6;
/** ...on at least this many strings... */
const ASSIST_MIN_STRINGS = 2;
/** ...back to within this of their loudest in the last 1.5 s (a re-strum, not a wobble)... */
const ASSIST_NEAR_MAX_DB = 6;
/** ...and carry at least this share of the sound (another chord ringing doesn't). */
const ASSIST_MIN_SHARE = 0.3;
/** ...stand this far above the noise in those partials (dB)... */
const ASSIST_ABOVE_NOISE_DB = 20;
/** ...still sound 100-150 ms later, no more than this lower (a knock has died away)... */
const ASSIST_SUSTAIN_DROP_DB = 12;
/** ...and be this far from any main onset (s). */
const ASSIST_CLEAR_S = 0.3;
/** Driven sound: a strum with less rise than this (dB) is the sustain wobbling. */
const DRIVEN_MIN_RISE_DB = 1;
/** A normal strum has struck all its strings this long after its onset (s). */
const STRUM_OVER_S = 0.12;
/** The stretch starts at most this long after the onset, however slow the strum (s). */
const MAX_START_S = 0.45;
/** A string starting: its partials' energy jumping this much between 30 ms windows (dB). */
const STRING_START_DB = 10;
/** A string's attack: high-frequency energy jumping this much (dB). */
const STRIKE_JUMP_DB = 6;
/** A second onset in the merge window is a fresh strum only with this much rise (dB). */
const RESTRUM_RISE_DB = 3;
/** At a slow strum's second onset, a string that wasn't sounding rises this much (dB)... */
const JOIN_RISE_DB = 10;
/** ...while the strings already sounding rise less than this (dB). */
const KEEP_RISE_DB = 4;
/** Clear pitch readings spread wider than this (cents) are a voice, not strings. */
const GLIDE_CENTS = 40;
const GLIDE_READINGS = 8;
/** One harmonic series explaining this share of the sound is a single note, not a chord. */
const SINGLE_SERIES_SHARE = 0.85;
/** Over a chord still ringing, a new strum re-excites a string by this much (dB): a knock on
 * the guitar or the desk doesn't. */
const RESTRIKE_RISE_DB = 3;
/** The re-excitation check applies to onsets at least this long after the previous (s). */
const RESTRIKE_AFTER_S = 0.6;
/** A single pluck: at least this many clear pitch readings, spread no wider (cents). */
const SINGLE_READINGS = 4;
const SINGLE_SPREAD_CENTS = 25;
/** The background: learned while nothing has been played for this long (s)... */
const QUIET_AFTER_ONSET_S = 4;
/** ...and the level is steady within this (dB). */
const QUIET_STEADY_DB = 3;
const BACKGROUND_SIZE = 16384;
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

interface AssistCandidate {
  frame: number;
  db: number;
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
  private humHz: number | null = null;
  // Assisted onsets: the expected chord's partials, grouped by string.
  private partialHz: number[][] = [];
  private readonly energy = new Float64Array(ASSIST_HISTORY);
  private readonly stringEnergy: Float64Array[] = [];
  private hops = 0;
  private sinceHop = 0;
  private assistCandidates: AssistCandidate[] = [];
  private lastAssist = -Infinity;
  private readonly hann = new Float64Array(ASSIST_WINDOW);
  // The background spectrum.
  private background: Background | null = null;
  private sinceBackground = 0;
  private readonly bgFft = new Fft(BACKGROUND_SIZE);
  private readonly bgWindow = new Float64Array(BACKGROUND_SIZE);
  private bgSumW2 = 0;
  /** Frame of the first sample heard. */
  private origin = 0;

  constructor(sampleRate: number, target: ChordTarget, kind: AnalyseOptions['kind'] = 'usb-amp') {
    this.sampleRate = sampleRate;
    this.kind = kind;
    this.target = target;
    for (let i = 0; i < ASSIST_WINDOW; i++)
      this.hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (ASSIST_WINDOW - 1));
    for (let i = 0; i < BACKGROUND_SIZE; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (BACKGROUND_SIZE - 1));
      this.bgWindow[i] = w;
      this.bgSumW2 += w * w;
    }
    this.setTarget(target);
  }

  setTarget(target: ChordTarget): void {
    this.target = target;
    this.partialHz = target.expected.frets.flatMap((f, s) => {
      if (f === null) return [];
      const f0 = midiToHz(OPEN_MIDI[s]! + f);
      const list: number[] = [];
      for (let h = 1; h <= 3 && f0 * h < 1400; h++) list.push(f0 * h);
      return [list];
    });
    this.energy.fill(-200);
    this.stringEnergy.length = 0;
    for (let i = 0; i < this.partialHz.length; i++)
      this.stringEnergy.push(new Float64Array(ASSIST_HISTORY).fill(-200));
  }

  /** Samples in, in order; `frame` is the capture-clock frame of x[0]. */
  pushSamples(x: ArrayLike<number>, frame: number): void {
    if (this.end === null || frame !== this.end) {
      this.end = frame;
      this.start = frame;
      this.origin = frame;
    }
    for (let i = 0; i < x.length; i++) {
      this.ring[(this.end + i) & (RING - 1)] = x[i]!;
      if (++this.sinceHop === 512) {
        this.sinceHop = 0;
        this.assistHop(this.end + i + 1);
      }
      if (++this.sinceBackground === BACKGROUND_SIZE / 2) {
        this.sinceBackground = 0;
        this.learnBackground(this.end + i + 1);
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

  /** Mains hum found by the Detector (50 or 60 Hz), or null. */
  setHum(hz: number | null): void {
    this.humHz = hz;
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
      const searchTo = Math.min(from + this.s(MAX_START_S), limit - this.s(0.04));
      const struck = this.lastStrike(from + this.s(0.02), searchTo);
      const started = this.lastStringStart(from + this.s(0.02), searchTo);
      const last =
        struck === null ? started : started === null ? struck : Math.max(struck, started);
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
    // Still strumming: strings were still being struck well after the first onset, or the
    // second onset only brought in strings that weren't sounding yet. A normal strum has
    // struck all its strings within about 120 ms; a fresh strum re-strikes them all, and
    // this soon after the last one it brings a clear rise in level. A second onset that is
    // neither is the same strum going on (it would otherwise be reported twice).
    const still =
      this.lastStrike(p.frame + this.s(STRUM_OVER_S), second.frame - this.s(0.04)) !== null ||
      this.lastStringStart(p.frame + this.s(STRUM_OVER_S), second.frame - this.s(0.04)) !== null ||
      this.onlyNewStrings(p.frame, second.frame) ||
      this.riseAt(second.frame) < RESTRUM_RISE_DB;
    if (!still) return;
    p.from = second.frame;
    p.merged = true;
    this.pending = this.pending.filter((q) => q.frame !== second.frame);
  }

  /** Level of the 30 ms after `frame` over the 50 ms before it (dB). */
  private riseAt(frame: number): number {
    return (
      this.levelDb(frame, frame + this.s(0.03)) -
      this.levelDb(frame - this.s(0.06), frame - this.s(0.01))
    );
  }

  /**
   * At the second onset of a slow strum, the strings already sounding carry on and the
   * strings still to come start: energy rises only at the partials of strings that weren't
   * sounding. A fresh strum re-strikes the strings that were.
   */
  private onlyNewStrings(first: number, second: number): boolean {
    const before = this.stretch(Math.max(first, second - this.s(0.1)), second - this.s(0.01));
    const after = this.stretch(second + this.s(0.03), second + this.s(0.13));
    if (!before || !after) return false;
    const a = this.stringLevels(before);
    const b = this.stringLevels(after);
    let joined = 0;
    for (let k = 0; k < a.length; k++) {
      const rise = b[k]! - a[k]!;
      // A string that was already sounding (within 20 dB of the loudest) must not rise.
      const loudest = Math.max(...a);
      if (a[k]! > loudest - 20 && rise >= KEEP_RISE_DB) return false;
      if (rise >= JOIN_RISE_DB) joined++;
    }
    return joined > 0;
  }

  /** Energy (dB, per sample) at each played string's partials, through a Hann window. */
  private stringLevels(x: Float32Array): number[] {
    const n = x.length;
    const windowed = new Float64Array(n);
    for (let i = 0; i < n; i++)
      windowed[i] = x[i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
    return this.partialHz.map((list) => {
      let total = 0;
      for (const hz of list) {
        const k = 2 * Math.cos((2 * Math.PI * hz) / this.sampleRate);
        let s1 = 0;
        let s2 = 0;
        for (let i = 0; i < n; i++) {
          const v = windowed[i]! + k * s1 - s2;
          s2 = s1;
          s1 = v;
        }
        total += Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2);
      }
      return 10 * Math.log10(total / (n * n) + 1e-30);
    });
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

  /**
   * The last moment between `from` and `to` that a string of the chord started sounding:
   * its partials jump STRING_START_DB from one 30 ms window to the next. With a soft pick
   * there is little attack noise to find (lastStrike), but each string still starts.
   */
  private lastStringStart(from: number, to: number): number | null {
    const win = this.s(0.03);
    const hop = this.s(0.015);
    let prev: number[] | null = null;
    let last: number | null = null;
    if (from - win < this.start || this.end === null || to > this.end) return null;
    for (let f = from - win; f + win <= to; f += hop) {
      const x = new Float32Array(win);
      for (let i = 0; i < win; i++) x[i] = this.ring[(f + i) & (RING - 1)]!;
      const levels = this.stringLevels(x);
      if (prev && levels.some((v, k) => v - prev![k]! >= STRING_START_DB)) last = f + win;
      prev = levels;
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
      background: this.background,
      humHz: this.humHz,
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
    const riseDb = this.riseAt(p.frame);
    if (analysis.driven && riseDb < DRIVEN_MIN_RISE_DB) return null;
    const readings = this.pitches.filter((r) => r.frame >= from && r.frame <= to);
    let pitch: StrumResult['pitch'] = null;
    let steady = false;
    let gliding = false;
    if (readings.length) {
      const hz = median(readings.map((r) => r.reading.hz));
      const exact = 69 + 12 * Math.log2(hz / 440);
      pitch = { midi: Math.round(exact), cents: (exact - Math.round(exact)) * 100 };
      const spread = median(readings.map((r) => Math.abs(1200 * Math.log2(r.reading.hz / hz))));
      steady = readings.length >= SINGLE_READINGS && spread * 1.48 <= SINGLE_SPREAD_CENTS;
      // A clear pitch that wanders is a voice (or a whistle): strings in a chord hold theirs.
      // (The range of the middle 80% of the readings.)
      // A glide moves in small steps; a strum's readings jump between its notes instead.
      const path = readings.map((r) => 1200 * Math.log2(r.reading.hz / hz));
      const cents = [...path].sort((a, b) => a - b);
      const lo = cents[Math.floor(cents.length * 0.1)]!;
      const hi = cents[Math.ceil(cents.length * 0.9) - 1]!;
      let jumps = 0;
      for (let k = 1; k < path.length; k++) if (Math.abs(path[k]! - path[k - 1]!) > 50) jumps++;
      gliding =
        readings.length >= GLIDE_READINGS &&
        hi - lo > GLIDE_CENTS &&
        hi - lo < 400 &&
        jumps <= path.length * 0.15;
    }
    // One clear, steady pitch whose harmonics explain the sound: a single note (a pluck, or
    // a voice), not a strum.
    const x = steady && pitch ? this.stretch(from, to) : null;
    const single =
      x !== null &&
      seriesShare(x, this.sampleRate, midiToHz(pitch!.midi + pitch!.cents / 100)) >=
        SINGLE_SERIES_SHARE;
    const result: StrumResult = {
      ...analysis,
      frame: p.frame,
      chord: this.target.expected.name,
      merged: p.merged ?? false,
      assisted: p.assisted,
      pitch,
      riseDb,
    };
    // A voice: a wandering pitch, or one steady note that isn't the shape's.
    if (gliding) return null;
    const shapeNote = pitch !== null && this.noteOfShape(pitch.midi);
    if (single && !shapeNote) return null;
    // (Distortion compresses the sound: a driven re-strum shows no rise in its partials.)
    if (!this.enoughEvidence(analysis) || (!analysis.driven && !this.restruck(p.frame))) {
      // Not a strum of this chord. A single steady note of the shape is a pluck (the
      // string check); anything else (a knock) is not reported at all.
      if (!single) return null;
      return { ...result, verdict: 'unsure', faultString: null, soundsLike: null, single: true };
    }
    return result;
  }

  /**
   * An onset over strings that still ring (a second or more after the last one) must
   * re-excite them: a strum raises several strings' partials, a knock on the guitar body
   * or the desk raises none.
   */
  private restruck(frame: number): boolean {
    const prev = this.onsets.filter((o) => o.frame < frame).pop();
    if (!prev || frame - prev.frame < this.s(RESTRIKE_AFTER_S)) return true;
    // 50 ms either side of the onset is left out: its time may be a little off (assisted
    // onsets), and a knock has died away by then.
    const before = this.stretch(frame - this.s(0.15), frame - this.s(0.05));
    const after = this.stretch(frame + this.s(0.06), frame + this.s(0.16));
    if (!before || !after) return true;
    const a = this.stringLevels(before);
    const b = this.stringLevels(after);
    // From near silence any strum is a big rise. (stringLevels gives a sinusoid of amplitude
    // A as 20·log10(A) - 12 dB; this is a partial about 10 dB over the floor's RMS.)
    const noise = Math.max(-100, this.floorDb);
    if (Math.max(...a) < noise - 2) return true;
    return a.some((v, k) => b[k]! - v >= RESTRIKE_RISE_DB);
  }

  /**
   * Enough of the chord to say anything about it: at least a third of the strings that can
   * be judged were heard (at least one). For "sounds like", half the strings both chords
   * share (where any can be judged).
   */
  private enoughEvidence(a: ChordAnalysis): boolean {
    const frets = this.target.expected.frets;
    // "Sounds like": the other chord's own notes were heard (chord-analysis.ts); here the
    // notes both chords share must be there too, where they can be judged.
    const like =
      a.verdict === 'sounds-like'
        ? this.target.candidates.find((c) => c.name === a.soundsLike)
        : undefined;
    let judgeable = 0;
    let heard = 0;
    a.strings.forEach((st, s) => {
      if (frets[s] === null || frets[s] === undefined) return;
      if (like && like.frets[s] !== frets[s]) return;
      if (st === 'unsure' && (a.unsureWhy[s] === 'overlap' || a.unsureWhy[s] === 'mic-low')) return;
      if (!faultDetectable(frets, s, this.kind ?? 'usb-amp') && st !== 'heard') return;
      judgeable++;
      if (st === 'heard') heard++;
    });
    if (like) return heard >= Math.ceil(judgeable / 2);
    return heard >= 1 && heard >= judgeable / 3;
  }

  /**
   * A note the shape plays, an open string the shape frets, or an octave above a note. For
   * a power chord also the octave below its root: through drive, a fifth's difference tone.
   */
  private noteOfShape(midi: number): boolean {
    const power = this.target.expected.third === null;
    return this.target.expected.frets.some((f, s) => {
      if (f === null || f === undefined) return false;
      const m = OPEN_MIDI[s]! + f;
      return (
        midi === m ||
        midi === m + 12 ||
        (power && midi === m - 12) ||
        (f > 0 && midi === OPEN_MIDI[s])
      );
    });
  }

  // ---------------------------------------------------------------- the background

  /**
   * While nothing has been played for a while and the level is steady, keep the spectrum
   * of what the input hears: the room's hum, fan and noise. The frame ends a quarter
   * second back, so any onset in it has been reported.
   */
  private learnBackground(now: number): void {
    const to = now - this.s(0.25);
    const from = to - BACKGROUND_SIZE;
    if (from < this.start) return;
    const half = from + BACKGROUND_SIZE / 2;
    // No onset in the frame or the few seconds before it (strings still ring). Onsets in
    // the first half second of the stream are its start settling, not strums.
    const busy = (frame: number) =>
      frame >= Math.max(from - this.s(QUIET_AFTER_ONSET_S), this.origin + this.s(0.5)) &&
      frame <= to;
    if (this.onsets.some((o) => busy(o.frame))) return;
    if (this.assistCandidates.some((c) => busy(c.frame))) return;
    if (Math.abs(this.levelDb(from, half) - this.levelDb(half, to)) > QUIET_STEADY_DB) return;
    const fft = this.bgFft;
    for (let i = 0; i < BACKGROUND_SIZE; i++) {
      fft.re[i] = this.ring[(from + i) & (RING - 1)]! * this.bgWindow[i]!;
      fft.im[i] = 0;
    }
    fft.run();
    const bins = BACKGROUND_SIZE / 2;
    const fresh = !this.background;
    const power = this.background?.power ?? new Float64Array(bins);
    for (let k = 0; k < bins; k++) {
      const p = (fft.re[k]! * fft.re[k]! + fft.im[k]! * fft.im[k]!) / this.bgSumW2;
      power[k] = fresh ? p : 0.5 * power[k]! + 0.5 * p;
    }
    this.background = { binHz: this.sampleRate / BACKGROUND_SIZE, power };
  }

  // ---------------------------------------------------------------- assisted onsets

  private goertzel(from: number, hz: number): number {
    const k = 2 * Math.cos((2 * Math.PI * hz) / this.sampleRate);
    let s1 = 0;
    let s2 = 0;
    for (let i = 0; i < ASSIST_WINDOW; i++) {
      const v = this.ring[(from + i) & (RING - 1)]! * this.hann[i]! + k * s1 - s2;
      s2 = s1;
      s1 = v;
    }
    return Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2);
  }

  /** Energy at all the expected partials in the window ending at `hopEnd`, per string. */
  private partialEnergy(hopEnd: number): number[] {
    const from = hopEnd - ASSIST_WINDOW;
    return this.partialHz.map((list) => list.reduce((sum, hz) => sum + this.goertzel(from, hz), 0));
  }

  private assistHop(hopEnd: number): void {
    if (hopEnd - this.start < ASSIST_WINDOW) return;
    const from = hopEnd - ASSIST_WINDOW;
    let all = 0;
    for (let i = 0; i < ASSIST_WINDOW; i++) {
      const v = this.ring[(from + i) & (RING - 1)]! * this.hann[i]!;
      all += v * v;
    }
    const perString = this.partialEnergy(hopEnd);
    const total = perString.reduce((a, b) => a + b, 0);
    const db = 10 * Math.log10(total + 1e-30);
    // Share of the sound in the chord's partials (a sinusoid's Goertzel power is N/3 times
    // its windowed energy): low when another chord is ringing.
    const share = (total * 3) / ASSIST_WINDOW / (all + 1e-30);
    const i = this.hops++;
    this.energy[i % ASSIST_HISTORY] = db;
    perString.forEach(
      (e, k) => (this.stringEnergy[k]![i % ASSIST_HISTORY] = 10 * Math.log10(e + 1e-30)),
    );
    if (i < 10) return;
    const minOf = (arr: Float64Array) => {
      let m = Infinity;
      for (let j = i - 8; j <= i - 3; j++) m = Math.min(m, arr[j % ASSIST_HISTORY]!);
      return m;
    };
    const before = minOf(this.energy);
    let loudest = -Infinity;
    for (let j = Math.max(0, i - ASSIST_MAX_HOPS); j <= i - 9; j++)
      loudest = Math.max(loudest, this.energy[j % ASSIST_HISTORY]!);
    // The jump must be on several strings at once: a knock or a voice rises at a few
    // frequencies, a strum at every string's partials.
    let rising = 0;
    this.stringEnergy.forEach((arr) => {
      if (arr[i % ASSIST_HISTORY]! - minOf(arr) >= ASSIST_RISE_DB) rising++;
    });
    // Noise in these partials: white noise of the floor's RMS through the same window.
    const count = this.partialHz.reduce((n, l) => n + l.length, 0);
    const noiseDb =
      Math.max(-100, this.floorDb) + 10 * Math.log10(count * ((3 * ASSIST_WINDOW) / 8));
    const frame = hopEnd - ASSIST_WINDOW / 2 - 256;
    if (
      db - before >= ASSIST_RISE_DB &&
      rising >= Math.min(ASSIST_MIN_STRINGS, this.partialHz.length) &&
      share >= ASSIST_MIN_SHARE &&
      db >= loudest - ASSIST_NEAR_MAX_DB &&
      db >= noiseDb + ASSIST_ABOVE_NOISE_DB &&
      frame - this.lastAssist >= this.s(ASSIST_CLEAR_S)
    ) {
      this.lastAssist = frame;
      this.assistCandidates.push({ frame, db });
    }
  }

  /**
   * The attack near an assisted onset's rough time (it comes from 2048-sample windows):
   * the 2 ms frame within ±60 ms where the next 10 ms rise most over the 20 ms before.
   */
  private attackNear(frame: number): number {
    const step = this.s(0.002);
    let best = frame;
    let bestRise = -Infinity;
    for (let f = frame - this.s(0.06); f <= frame + this.s(0.06); f += step) {
      const rise = this.levelDb(f, f + this.s(0.01)) - this.levelDb(f - this.s(0.02), f);
      if (rise > bestRise) {
        bestRise = rise;
        best = f;
      }
    }
    return best;
  }

  /**
   * An assisted onset counts once the main detector has had time to report its own, and if
   * the chord still sounds 100-150 ms later (a knock or a thump has died away by then).
   */
  private confirmAssists(): void {
    const end = this.end ?? 0;
    const keep: AssistCandidate[] = [];
    for (const c of this.assistCandidates) {
      if (end < c.frame + this.s(ONSET_REPORT_DELAY_S + 0.05)) {
        keep.push(c);
        continue;
      }
      const near = this.onsets.some(
        (o) => o.frame > c.frame - this.s(ASSIST_CLEAR_S) && o.frame < c.frame + this.s(0.15),
      );
      const later = c.frame + this.s(0.125) + ASSIST_WINDOW / 2;
      const sustained =
        later <= end &&
        10 * Math.log10(this.partialEnergy(later).reduce((a, b) => a + b, 0) + 1e-30) >=
          c.db - ASSIST_SUSTAIN_DROP_DB;
      if (!near && sustained) this.addOnset(this.attackNear(c.frame), true);
    }
    this.assistCandidates = keep;
  }
}
