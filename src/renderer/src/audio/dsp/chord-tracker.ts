// The chord tracker: turns onsets into judged strums for the expected chord (plan 5.2).
// Runs inside the Detector (and so in the detection worker) once a chord target is set.
//
// - Each onset is analysed 80-400 ms after it (chord-analysis.ts). The stretch ends early
//   if the next onset comes first, and starts later if strings are still being struck.
// - Slow strums (M2 carry-forward a): a strum spread over 250-450 ms gives two onsets. The
//   two are one strum if strings were still being struck between them, or if the second
//   onset brings energy only at the strings the first part hadn't sounded. It is judged
//   after the second onset and timed from the first. A second onset within MERGE_S that is
//   neither, and brings no rise in level, is dropped (it isn't a new strum either). A very
//   slow strum may chain three onsets (round 2). With a metronome the window is at most 0.6
//   of the beat (the target's beatS).
// - Each strum is judged against the target due at its onset: a target can say from which
//   frame it applies (fromFrame), and strums before it still pending keep the previous one.
// - Strums in hiss with no pick noise (M2 carry-forward d): the M2 onset detector sums
//   rises over the whole spectrum, so in loud hiss a re-strum of a still-ringing chord gets
//   lost. With a chord expected, the tracker also watches the energy at that chord's own
//   partials, where hiss is weak, and adds an onset when it jumps on at least two strings,
//   still sounds 100-150 ms later, and the main detector found none nearby.
// - Driven sound (M2 carry-forward c): distortion compresses the sound, so the M2 onset
//   detector finds false onsets while a chord sustains. On driven sound a strum that brings
//   no rise in level is dropped.
// - Evidence (validation rounds 1 and 2): a knock, a thump or a voice is not a strum. A
//   result needs two strings heard (one where only two can be judged), or another chord's
//   notes for "sounds like". Voices are told apart first: a sound that fades much faster
//   than strings, stops or starts again within the stretch, a clear pitch that glides while
//   the level holds, clear pitches mostly not notes of the chord, or one held note. One
//   steady note whose harmonics explain the sound and that dies away is a single pluck
//   (`single`, always "unsure": only the string check uses it).
// - The room (validation rounds 1 and 2): the Detector keeps the input's background
//   spectrum (background.ts), so a partial is compared with the noise at its own frequency;
//   mains hum (found by the Detector) masks its harmonics.
// - Chord changes (M4, M3 carry-over c): an unplayed string still ringing from the previous
//   chord (the open A after A → D) is an extra string only if this strum struck it again:
//   its partials' phase and level carry on across the onset if not (notStruckAgain).
// - Talking (M4, M3 carry-overs a and d): a syllable's pitch glides one way as it fades, and
//   its level drops sharply as it ends; strings do neither.
// Results come out about 0.6-1 s after the strum (onsets are reported 160 ms late, and the
// stretch must be complete).

import {
  type AnalyseOptions,
  type ChordAnalysis,
  type ShapeSpec,
  OPEN_MIDI,
  Spectrum,
  TOLERANCE_CENTS,
  analyseChord,
  faultDetectable,
  partialsOf,
  seriesShare,
} from './chord-analysis';
import type { BackgroundModel } from './background';
import type { PitchReading } from './pitch';
import { median, midiToHz } from './stats';

export interface ChordTarget {
  expected: ShapeSpec;
  /** Chords it might sound like instead. */
  candidates: ShapeSpec[];
  /**
   * The capture frame this target applies from: strums before it that are still waiting to
   * be judged are judged against the previous target (validation round 2: on the beat, a
   * strum just before the change was judged against the next chord, or dropped).
   */
  fromFrame?: number;
  /** The time between the beats the player strums on (s), when a metronome sets it. */
  beatS?: number;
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
/** One strum's onsets span at most this (s): six strings at about 110 ms each. */
const MAX_STRUM_SPAN_S = 0.7;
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
/** A second onset rising this much (dB, 30 ms over the 50 ms before) is a new strum. */
const FRESH_RISE_DB = 10;
/** ...while the strings already sounding rise less than this (dB). */
const KEEP_RISE_DB = 4;
/** Clear pitch readings within this range (cents) are one steady note. */
const STEADY_CENTS = 12;
/** A voice: this many clear readings moving smoothly, or... */
const VOICE_READINGS = 6;
/** ...this many, mostly not notes of the chord. */
const OFF_CHORD_READINGS = 3;
/** A plucked single note dies away at least this much across the stretch (dB). */
const SINGLE_DECAY_DB = 1;
/**
 * Voices (validation round 2). Strings die away at most about 55 dB/s over a strum's first
 * 0.4 s (all three synth families; a real strum is slower); a spoken syllable that ends in
 * the stretch fades at 60-400 dB/s.
 */
const VOICE_FADE_DB_PER_S = 70;
/** The fade is measured over stretches at least this long (s). */
const FADE_MIN_S = 0.12;
/** A level this far below its peak within the stretch: the sound stopped (dB). */
const VOICE_DIP_DB = 25;
/** A level rising this much after falling within the stretch: a new syllable (dB). */
const VOICE_RERISE_DB = 12;
/** A sound fading slower than this holds its level (dB/s): a hummed or sung note. */
const HELD_DB_PER_S = 4;
/** A steady pitch fading slower than this (dB/s) is held: strings die away faster. */
const SUNG_DB_PER_S = 1;
/** A glide wider than this (cents, middle 80% of the readings) is pitch-reading errors. */
const VOICE_MAX_GLIDE_CENTS = 300;
/**
 * Talking (M3 carry-overs a and d; the round-3 validator's syllable trains). A strummed
 * chord's clear pitch holds within about 10 cents over the stretch (all synth families, 48
 * and 44.1 kHz; beating strings make it wobble up to about 30 cents, but around one value);
 * a spoken syllable's pitch glides one way, and it fades fast. A clear pitch whose last third
 * sits more than this (cents) from its first third, fading faster than VOICE_GLIDE_FADE_DB_PER_S,
 * is a voice. (A chord with a string a semitone off its neighbour can drift 20-30 cents as
 * the two beat, but it dies away at under 20 dB/s.)
 */
const VOICE_GLIDE_CENTS = 20;
/** ...see VOICE_GLIDE_CENTS (dB/s; strums: 95% under 30, all under 45). */
const VOICE_GLIDE_FADE_DB_PER_S = 30;
/**
 * ...and its level dies evenly: at most about 9.5 dB in any 50 ms of the stretch. A syllable
 * ending in it drops 8-24 dB in 50 ms. A drop of more than this (dB) is a voice.
 */
const VOICE_DROP_DB = 12;
const VOICE_DROP_S = 0.05;
/** A level rising faster than this across the stretch (dB/s) is not a strum dying away. */
const VOICE_RISE_DB_PER_S = 40;
/** One harmonic series explaining this share of the sound is a single note, not a chord. */
const SINGLE_SERIES_SHARE = 0.85;
/** Over a chord still ringing, a new strum re-excites a string by this much (dB): a knock on
 * the guitar or the desk doesn't. */
const RESTRIKE_RISE_DB = 3;
/** ...and another string by at least this much (dB). */
const RESTRIKE_LIFT_DB = 2;
/** The re-excitation check applies to onsets at least this long after the previous (s). */
const RESTRIKE_AFTER_S = 0.6;
/** An unplayed string ringing before a strum was struck again if one of its own partials
 * rises this much (dB) at the strum (M3 carry-over c). */
const STRUCK_AGAIN_RISE_DB = 3;
/** ...or if the phase of one of them moved by more than this (radians, 45°) from where a
 * string ringing on would be. */
const STRUCK_AGAIN_TURN = Math.PI / 4;
/** A single pluck: at least this many clear pitch readings. */
const SINGLE_READINGS = 4;
const RING = 1 << 18; // about 5.5 s at 48 kHz
const ASSIST_WINDOW = 2048;
const ASSIST_HISTORY = 160;
const ASSIST_MAX_HOPS = 140;

interface Pending {
  frame: number;
  assisted: boolean;
  /** Where the stretch starts from: the last onset merged into it so far. */
  from?: number;
  merged?: boolean;
  /** Merging has been decided. */
  mergeDone?: boolean;
}

interface AssistCandidate {
  frame: number;
  db: number;
}

/** Harmonics 1-8 of a note, in semitones above it. */
const SERIES_SEMITONES = [0, 12, 19, 24, 28, 31, 34, 36];

/** Is `midi` the note `root` or one of its first eight harmonics? */
function inSeries(midi: number, root: number): boolean {
  return SERIES_SEMITONES.includes(midi - root);
}

/** The notes a shape plays (MIDI). */
function notesOf(shape: ShapeSpec): number[] {
  return shape.frets.flatMap((f, s) => (f === null || f === undefined ? [] : [OPEN_MIDI[s]! + f]));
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
  /** The previous target, for strums before the current one's fromFrame. */
  private earlier: { target: ChordTarget; partialHz: number[][]; until: number } | null = null;
  private readonly energy = new Float64Array(ASSIST_HISTORY);
  private readonly stringEnergy: Float64Array[] = [];
  private hops = 0;
  private sinceHop = 0;
  private assistCandidates: AssistCandidate[] = [];
  private lastAssist = -Infinity;
  private readonly hann = new Float64Array(ASSIST_WINDOW);
  /** The input's background spectrum (kept by the Detector, shared across targets). */
  private background: BackgroundModel | null = null;
  /** The notes of the chord expected before this one (carry-over c). */
  private lastNotes: number[] = [];

  constructor(sampleRate: number, target: ChordTarget, kind: AnalyseOptions['kind'] = 'usb-amp') {
    this.sampleRate = sampleRate;
    this.kind = kind;
    this.target = target;
    for (let i = 0; i < ASSIST_WINDOW; i++)
      this.hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (ASSIST_WINDOW - 1));
    this.setTarget(target);
  }

  setTarget(target: ChordTarget): void {
    if (target.expected.name !== this.target.expected.name)
      this.lastNotes = notesOf(this.target.expected);
    this.earlier =
      target.fromFrame !== undefined && this.partialHz.length && this.target !== target
        ? { target: this.target, partialHz: this.partialHz, until: target.fromFrame }
        : null;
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

  /** The input's background spectrum, kept by the Detector. */
  setBackground(model: BackgroundModel | null): void {
    this.background = model;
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
      // A strum played before the target changed is judged against the one it was played for.
      const current = { target: this.target, partialHz: this.partialHz };
      const before = this.earlier !== null && p.frame < this.earlier.until;
      if (before) {
        this.target = this.earlier!.target;
        this.partialHz = this.earlier!.partialHz;
      }
      const result = this.process(p, end);
      if (before) {
        this.target = current.target;
        this.partialHz = current.partialHz;
      }
      if (result === 'wait') break;
      if (result) out.push(result);
    }
    return out;
  }

  /** One pending strum: its result, null (nothing to report), or 'wait' (not complete yet). */
  private process(p: Pending, end: number): StrumResult | null | 'wait' {
    {
      // Wait until any next onset of a slow strum has been reported. A very slow strum
      // (90 ms a string) can bring three onsets.
      while (!p.mergeDone) {
        const at = p.from ?? p.frame;
        if (end < at + this.s(this.mergeS() + ONSET_REPORT_DELAY_S)) return 'wait';
        this.decideMerge(p);
      }
      const from = p.from!;
      if (end < from + this.s(MAX_START_S + 0.02)) return 'wait';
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
      if (end < stop + this.s(ONSET_REPORT_DELAY_S) && !(next && end >= stop)) return 'wait';
      this.pending.splice(this.pending.indexOf(p), 1);
      return this.judge(p, start, stop);
    }
  }

  /**
   * Onsets closer than this may be one slow strum (s): MERGE_S, or at most 0.6 of the beat
   * when a metronome sets it (validation round 2: fast strums on the beat were merged).
   */
  private mergeS(): number {
    const beat = this.target.beatS;
    return beat ? Math.min(MERGE_S, 0.6 * beat) : MERGE_S;
  }

  private decideMerge(p: Pending): void {
    const at = p.from ?? p.frame;
    if (p.from === undefined) {
      p.from = p.frame;
      p.merged = false;
    }
    const second = this.onsets.find((o) => o.frame > at && o.frame - at <= this.s(this.mergeS()));
    if (!second || second.frame - p.frame > this.s(MAX_STRUM_SPAN_S)) {
      p.mergeDone = true;
      return;
    }
    // Still strumming: strings were still being struck well after the first onset, or the
    // second onset only brought in strings that weren't sounding yet. A normal strum has
    // struck all its strings within about 120 ms; a fresh strum re-strikes them all, and
    // this soon after the last one it brings a clear rise in level. A second onset that is
    // neither is the same strum going on (it would otherwise be reported twice).
    // A big new rise is a fresh strum whatever came before it (round 2: a syllable just
    // before a strum was merged with it, and the strum was reported at the syllable).
    const fresh = this.riseAt(second.frame) >= FRESH_RISE_DB;
    const still =
      !fresh &&
      (this.lastStrike(at + this.s(STRUM_OVER_S), second.frame - this.s(0.04)) !== null ||
        this.lastStringStart(at + this.s(STRUM_OVER_S), second.frame - this.s(0.04)) !== null ||
        this.onlyNewStrings(at, second.frame) ||
        this.riseAt(second.frame) < RESTRUM_RISE_DB);
    if (!still) {
      p.mergeDone = true;
      return;
    }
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

  /**
   * Energy (dB, per sample) at each played string's partials (or at each list of `lists`),
   * through a Hann window.
   */
  private stringLevels(x: Float32Array, lists: number[][] = this.partialHz): number[] {
    const n = x.length;
    const windowed = new Float64Array(n);
    for (let i = 0; i < n; i++)
      windowed[i] = x[i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
    return lists.map((list) => {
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

  private analyse(from: number, to: number, ringingOn: number[] = []): ChordAnalysis | null {
    const x = this.stretch(from, to);
    if (!x) return null;
    return analyseChord(x, this.target.expected, this.target.candidates, {
      sampleRate: this.sampleRate,
      floorDb: this.floorDb,
      kind: this.kind,
      background: this.background?.current ?? null,
      humHz: this.humHz,
      ringingOn,
    });
  }

  /**
   * Of the extra strings found in a strum, those that were already ringing before its onset
   * and were not struck again: the open A string of an A chord, still ringing after the
   * change to D, is not an extra string of the D (M3 carry-over c: one-minute A↔D said
   * "Extra string rang" on half the D strums).
   *
   * A string left ringing carries on: each of its own partials keeps its frequency and phase
   * and only dies away. A string struck again restarts with a new phase (and often a jump in
   * level). So for each own partial, clear in the 220 ms before the onset and in the first
   * 250 ms of the stretch (after the strum's last string): its frequency is measured before,
   * and the phase of both windows at that frequency is compared on the capture clock. The
   * string rang on only if every such partial kept its phase (within 45°) and didn't rise by
   * 3 dB. Partials another note of this chord or of the chord expected before it also makes
   * are left out (an A chord's open high E is the open A's 3rd harmonic).
   */
  private notStruckAgain(extras: number[], onset: number, from: number, to: number): number[] {
    const b0 = onset - this.s(0.25);
    const b1 = onset - this.s(0.03);
    const a1 = Math.min(to, from + this.s(0.25));
    const before = this.stretch(b0, b1);
    if (!before || !extras.length || a1 - from < this.s(0.1)) return [];
    const notes = notesOf(this.target.expected);
    const spec = new Spectrum(before, this.sampleRate, this.floorDb);
    // A phase means something 12 dB over the input's noise floor in the window's narrow band
    // (white noise of RMS σ measures σ²·(3/8)/n here).
    const noise = Math.max(-100, this.floorDb) + 10 * Math.log10(0.375 / (b1 - b0)) + 12;
    return extras.filter((s) => {
      const open = OPEN_MIDI[s]!;
      const others = [...notes, ...this.lastNotes.filter((m) => m !== open)];
      let kept = 0;
      for (const p of partialsOf(open, others, this.humHz)) {
        if (!p.own) continue;
        const peak = spec.peakNear(p.hz, TOLERANCE_CENTS);
        if (!peak.peak) continue;
        const x = this.phasor(b0, b1, peak.hz);
        const y = this.phasor(from, a1, peak.hz);
        if (x.db < noise || y.db < noise) continue;
        let turn = Math.abs(y.phase - x.phase) % (2 * Math.PI);
        if (turn > Math.PI) turn = 2 * Math.PI - turn;
        if (y.db - x.db >= STRUCK_AGAIN_RISE_DB || turn > STRUCK_AGAIN_TURN) return false;
        kept++;
      }
      // Nothing clear before the onset: it was struck now.
      return kept > 0;
    });
  }

  /**
   * One frequency's level (dB per sample, as stringLevels) and phase over [from, to) through
   * a Hann window, with the phase taken on the capture clock: a sinusoid that carries on
   * has the same phase in any window.
   */
  private phasor(from: number, to: number, hz: number): { db: number; phase: number } {
    const n = to - from;
    const w = (2 * Math.PI * hz) / this.sampleRate;
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const f = from + i;
      const v = this.ring[f & (RING - 1)]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
      const angle = w * f;
      re += v * Math.cos(angle);
      im -= v * Math.sin(angle);
    }
    return {
      db: 10 * Math.log10((re * re + im * im) / (n * n) + 1e-30),
      phase: Math.atan2(im, re),
    };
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
    let analysis = this.analyse(from, to);
    if (!analysis) return null;
    // Extra strings that only ring on from before the strum are not extra (carry-over c).
    const extras = analysis.strings.flatMap((st, s) => (st === 'extra' ? [s] : []));
    const ringingOn = this.notStruckAgain(extras, p.frame, from, to);
    if (ringingOn.length) analysis = this.analyse(from, to, ringingOn) ?? analysis;
    const riseDb = this.riseAt(p.frame);
    if (analysis.driven && riseDb < DRIVEN_MIN_RISE_DB) return null;
    // (A clear pitch on a mains hum harmonic is the hum, not a voice or the guitar.)
    const hum = this.humHz;
    const readings = this.pitches.filter(
      (r) =>
        r.frame >= from &&
        r.frame <= to &&
        !(
          hum &&
          Math.abs(
            1200 * Math.log2(r.reading.hz / (hum * Math.max(1, Math.round(r.reading.hz / hum)))),
          ) < 30
        ),
    );
    // How the level moves: a string dies away slowly and evenly; a syllable stops, and the
    // next one starts.
    const lengthS = (to - from) / this.sampleRate;
    const fall = this.levelDb(from, from + this.s(0.08)) - this.levelDb(to - this.s(0.08), to);
    const fade = lengthS >= FADE_MIN_S ? fall / (lengthS - 0.08) : 0;
    const shape = this.envelopeShape(p.from ?? p.frame, to);
    // Drive compresses a strum: it holds its level and its pitch can wobble. Only a sound with
    // two strings heard counts as driven guitar here (a steady vowel looks "driven" too).
    const drivenChord =
      analysis.driven && analysis.strings.filter((st) => st === 'heard').length >= 2;
    let pitch: StrumResult['pitch'] = null;
    let steady = false;
    let sung = false;
    // A voice (speech, humming, singing, a whistle; validation round 2), never a chord:
    // - it fades much faster than a string (a syllable ends), or falls far below its peak, or
    //   rises again after falling (the next syllable);
    //   or drops sharply somewhere (a syllable ending), or rises across it (one starting);
    let voice =
      fade > VOICE_FADE_DB_PER_S ||
      shape.dip > VOICE_DIP_DB ||
      shape.reRise > VOICE_RERISE_DB ||
      this.sharpestDrop(from, to) > VOICE_DROP_DB ||
      fade < -VOICE_RISE_DB_PER_S;
    if (readings.length) {
      const hz = median(readings.map((r) => r.reading.hz));
      const exact = 69 + 12 * Math.log2(hz / 440);
      pitch = { midi: Math.round(exact), cents: (exact - Math.round(exact)) * 100 };
      // The range of the middle 80% of the clear readings, and how often they jump.
      const path = readings.map((r) => 1200 * Math.log2(r.reading.hz / hz));
      const cents = [...path].sort((a, b) => a - b);
      const range =
        cents[Math.ceil(cents.length * 0.9) - 1]! - cents[Math.floor(cents.length * 0.1)]!;
      let jumps = 0;
      for (let k = 1; k < path.length; k++) if (Math.abs(path[k]! - path[k - 1]!) > 50) jumps++;
      steady = readings.length >= SINGLE_READINGS && range <= STEADY_CENTS;
      // - a clear pitch that moves smoothly (vibrato, a glide) while the level holds (a
      //   strummed chord's pitch can wobble too, but it dies away);
      const smooth =
        readings.length >= VOICE_READINGS &&
        range > STEADY_CENTS &&
        range < VOICE_MAX_GLIDE_CENTS &&
        jumps <= path.length * 0.2;
      // - or clear pitches that are mostly not notes of the chord, nor of a chord it may
      //   sound like (a neighbour played instead is "sounds like", not a voice).
      const pcs = new Set(
        [this.target.expected, ...this.target.candidates].flatMap((c) =>
          c.frets.flatMap((f, s) =>
            f === null || f === undefined ? [] : [(OPEN_MIDI[s]! + f) % 12],
          ),
        ),
      );
      const off = readings.filter((r) => {
        const e = 69 + 12 * Math.log2(r.reading.hz / 440);
        const m = Math.round(e);
        return Math.abs(e - m) > 0.4 || !pcs.has(((m % 12) + 12) % 12);
      }).length;
      // - or one steady pitch that does not die away at all (a sung or hummed note whose
      //   weak fundamental hides its harmonic series);
      sung =
        readings.length >= VOICE_READINGS &&
        range <= STEADY_CENTS &&
        lengthS >= FADE_MIN_S &&
        fade < SUNG_DB_PER_S;
      // - a clear pitch that glides further than a chord's ever wobbles (a spoken syllable);
      const third = Math.floor(path.length / 3);
      const glide =
        smooth &&
        third >= 2 &&
        Math.abs(median(path.slice(-third)) - median(path.slice(0, third))) > VOICE_GLIDE_CENTS &&
        fade > VOICE_GLIDE_FADE_DB_PER_S;
      voice ||=
        ((glide || (smooth && fade < HELD_DB_PER_S)) && !drivenChord) ||
        (readings.length >= OFF_CHORD_READINGS && off > readings.length / 2);
    }
    // A string heard that is neither that pitch nor one of its harmonics is a second note:
    // a chord (a power chord's fifth, or a ringing extra string), not one note.
    const oneSeries =
      pitch !== null &&
      analysis.strings.every(
        (st, s) =>
          (st !== 'heard' && st !== 'extra') ||
          inSeries(OPEN_MIDI[s]! + (this.target.expected.frets[s] ?? 0), pitch.midi),
      );
    // One clear, steady pitch whose harmonics explain the sound: one note. Dying away like a
    // string, it is a single pluck; holding its level, a hummed or sung note.
    const x = steady && pitch ? this.stretch(from, to) : null;
    const oneNote =
      x !== null &&
      oneSeries &&
      seriesShare(x, this.sampleRate, midiToHz(pitch!.midi + pitch!.cents / 100)) >=
        SINGLE_SERIES_SHARE;
    const dies = fall >= SINGLE_DECAY_DB;
    // (A held steady pitch is a voice only if it is one note: strings of the chord heard
    // apart from its harmonics make it a chord, whose beating can hold its level a while.)
    if (sung && oneSeries && !drivenChord) voice = true;
    // (Through drive a power chord is one harmonic series, from its difference tone, and
    // holds its level: a chord.)
    if (oneNote && !dies && !drivenChord) voice = true;
    if (voice) return null;
    const result: StrumResult = {
      ...analysis,
      frame: p.frame,
      chord: this.target.expected.name,
      merged: p.merged ?? false,
      assisted: p.assisted,
      pitch,
      riseDb,
    };
    // A single note is never a chord verdict (validation round 2: a hummed D3 said "Didn't
    // hear …"): a pluck of the shape for the string check, or nothing.
    if (oneNote && dies) {
      if (!pitch || !this.noteOfShape(pitch.midi)) return null;
      return { ...result, verdict: 'unsure', faultString: null, soundsLike: null, single: true };
    }
    // (Distortion compresses the sound: a driven re-strum shows no rise in its partials.)
    if (!this.enoughEvidence(analysis) || (!analysis.driven && !this.restruck(p.frame)))
      return null;
    return result;
  }

  /** The largest fall in level over VOICE_DROP_S anywhere in [from, to), 10 ms blocks (dB). */
  private sharpestDrop(from: number, to: number): number {
    const block = this.s(0.01);
    const span = Math.round(VOICE_DROP_S / 0.01);
    const env: number[] = [];
    for (let f = from; f + block <= to; f += block) env.push(this.levelDb(f, f + block));
    let drop = 0;
    for (let k = 0; k + span < env.length; k++) drop = Math.max(drop, env[k]! - env[k + span]!);
    return drop;
  }

  /**
   * The level's shape from the onset to the end of the stretch, in 10 ms blocks: how far it
   * falls below its peak (dip) and how far it rises again after its lowest point (reRise).
   */
  private envelopeShape(from: number, to: number): { dip: number; reRise: number } {
    const block = this.s(0.01);
    const env: number[] = [];
    for (let f = from; f + block <= to; f += block) env.push(this.levelDb(f, f + block));
    if (env.length < 3) return { dip: 0, reRise: 0 };
    let peak = 0;
    for (let k = 1; k < env.length; k++) if (env[k]! > env[peak]!) peak = k;
    let low = env[peak]!;
    let reRise = 0;
    for (let k = peak + 1; k < env.length; k++) {
      low = Math.min(low, env[k]!);
      reRise = Math.max(reRise, env[k]! - low);
    }
    return { dip: env[peak]! - Math.min(...env.slice(peak)), reRise };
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
    // One string by RESTRIKE_RISE_DB and another lifted a little too (validation round 2: a
    // sung D4 or a whistle over a ringing chord raised only the one string at its pitch).
    const rises = a.map((v, k) => b[k]! - v);
    const rising = rises.filter((r) => r >= RESTRIKE_RISE_DB).length;
    const lifted = rises.filter((r) => r >= RESTRIKE_LIFT_DB).length;
    return rising >= 1 && lifted >= Math.min(2, a.length);
  }

  /**
   * Enough of the chord to say anything about it: at least two strings heard. For "sounds
   * like", half the strings both chords share (where any can be judged), at least one.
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
      const why = a.unsureWhy[s];
      if (st === 'unsure' && (why === 'overlap' || why === 'mic-low' || why === 'buried')) return;
      if (!faultDetectable(frets, s, this.kind ?? 'usb-amp') && st !== 'heard') return;
      judgeable++;
      if (st === 'heard') heard++;
    });
    if (like) return heard >= Math.ceil(judgeable / 2);
    // Two strings at least: one voice, hum or knock can light up one (validation round 2).
    // Where only two strings can be judged at all (a power chord, or a mic that cuts the
    // low strings' fundamentals and leaves octaves that share every partial), one: voices
    // are told apart before this (judge).
    return heard >= 2 || (judgeable <= 2 && heard >= 1);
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
