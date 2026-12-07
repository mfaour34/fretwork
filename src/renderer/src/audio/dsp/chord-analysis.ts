// Chord analysis for a known fingering (plan 5.2), on one stretch of audio after a strum.
// Pure: no DOM, no Web Audio. The chord tracker (chord-tracker.ts) decides which stretch.
//
// 1. Spectrum: Hann window over the stretch (80-400 ms after the onset), zero-padded FFT.
// 2. Per expected string: its sounding pitch (open MIDI + fret) and harmonics 1-3. A partial
//    another expected string also makes (an octave, a twelfth …) can't tell whether this
//    string rang, so only the string's own partials count. Heard / not heard / unsure; a
//    string with no partial of its own is "unsure" by design and never a fault.
// 3. Muted strings: energy at an open string's own partials means an extra string.
// 4. Chroma (12 pitch classes from the spectral peaks) against templates built from each
//    candidate's voicing and its harmonics, with the root and the 3rd weighted. A different
//    best match with a clear margin "sounds like" that chord. Power chords have no 3rd; they
//    are only compared with other power chords.
// 5. Two stable frames: the chord must match in both halves of the stretch to count clean.
// 6. One verdict by the priority rule: sounds like > not heard > extra > clean. A string whose
//    own partials all sit under mains hum can't be judged: then the strum is "unsure", not
//    clean (M4: a muted D3 under 50 Hz hum was "clean").
// High-gain (driven) sound fills the spectrum with distortion products, so there only the
// chroma match decides, and string faults become "unsure".

import { Fft } from './fft';
import { midiToHz } from './stats';

export const OPEN_MIDI = [40, 45, 50, 55, 59, 64] as const;

/** A chord to listen for: its voicing and the pitch classes that weigh most. */
export interface ShapeSpec {
  name: string;
  /** Low E → high E; null = not played. */
  frets: (number | null)[];
  /** Root pitch class (0 = C). */
  root: number;
  /** Third pitch class; null for power chords. */
  third: number | null;
}

export type StringState =
  /** Expected and heard. */
  | 'heard'
  /** Expected, not heard. */
  | 'not-heard'
  /** Expected, can't tell (shares every partial with another string, in-between level, or off pitch). */
  | 'unsure'
  /** Not part of the shape, but it rang. */
  | 'extra'
  /** Not part of the shape, and quiet (or can't be told apart). */
  | 'silent';

/**
 * Why a string is unsure: 'overlap' it shares every partial with another string (by design);
 * 'weak' in between heard and not heard; 'pitch' clearly off pitch; 'driven' distortion;
 * 'mic-low' a mic can't hear its only partial; 'buried' its own partials sit on mains hum
 * or in loud background noise, so its absence can't be heard (M3 carry-over b).
 */
export type UnsureReason = 'overlap' | 'weak' | 'pitch' | 'driven' | 'mic-low' | 'buried';

export type ChordVerdict = 'clean' | 'sounds-like' | 'not-heard' | 'extra' | 'unsure';

export interface ChordAnalysis {
  verdict: ChordVerdict;
  strings: StringState[];
  /** Why each unsure string is unsure. */
  unsureWhy: (UnsureReason | null)[];
  /** The string the sentence is about (not heard, extra, or the sounds-like fix). */
  faultString: number | null;
  soundsLike: string | null;
  /** The chord matched in both halves (plan 5.2 step 5). */
  stable: boolean;
  /** High-gain sound detected. */
  driven: boolean;
  /** Each string's own evidence: its best partial, dB relative to the loudest partial. */
  levels: (number | null)[];
  /** Each string's measured pitch offset (cents), where its own partial was clear. */
  cents: (number | null)[];
  /** Best chroma match and the expected chord's score (for tuning and the harness). */
  scores: { name: string; score: number }[];
}

/**
 * The room's own sound, kept per frequency while nobody plays (chord-tracker.ts): hum,
 * a fan, room noise. Power per bin, divided by the window's Σw², so it scales to any
 * stretch length.
 */
export interface Background {
  binHz: number;
  power: Float64Array;
}

export interface AnalyseOptions {
  sampleRate: number;
  /** Input noise floor (hop RMS, dBFS). */
  floorDb: number;
  /** A mic hears little of the thickest strings' fundamentals (spike 1). */
  kind?: 'usb-amp' | 'mic';
  /** The background spectrum, if one has been learned. */
  background?: Background | null;
  /** Mains hum heard (50 or 60 Hz): its harmonics are never evidence. */
  humHz?: number | null;
  /**
   * Unplayed strings still ringing from an earlier strum and not struck again (the open A
   * string of an A chord after changing to D): they are not extra strings, but their notes
   * still explain energy (M3 carry-over c; the tracker decides which).
   */
  ringingOn?: readonly number[];
}

// ---------------------------------------------------------------- thresholds

/** Pitch tolerance for a heard string (plan: about ±35 cents). */
export const TOLERANCE_CENTS = 35;
/** Peaks between the tolerance and this are "off pitch": unsure, and counted for tuning. */
const OFF_PITCH_CENTS = 80;
/** Two partials closer than this (cents) can't be told apart. */
const SAME_PARTIAL_CENTS = 60;
/** ...or closer than this many Hz (the window's resolution at low pitches). */
const SAME_PARTIAL_HZ = 3.5;
/** Partials of other strings up to this order are considered when looking for overlaps. */
const MAX_OVERLAP_ORDER = 8;
/** Harmonics of each string looked at. */
const OWN_HARMONICS = 3;
/** Partials above this are not used (the metronome click is at 1.5 and 2 kHz). */
const MAX_PARTIAL_HZ = 1400;
/** Heard: own partial at least this far above the noise... */
const HEARD_ABOVE_NOISE_DB = 12;
/** ...and no more than this below the loudest partial. */
const HEARD_BELOW_REF_DB = 36;
/** Not heard: every own partial below this (relative to the loudest)... */
const NOT_HEARD_BELOW_REF_DB = 44;
/** ...or no peak this far above the noise (hiss makes random peaks a few dB up). */
const NOT_HEARD_ABOVE_NOISE_DB = 9;
/** A partial whose background noise is within this of the loudest partial can't be judged. */
const BURIED_BELOW_REF_DB = 35;
/**
 * A peak at least this far over the background (dB) at a buried partial may be the string:
 * under hum, a muted string leaves no peak of its own there at all, only the hum line's
 * skirt (all synth families, hum 35-45 dB under the strums), while a sounding one shows a
 * peak of its own 2-35 dB over the line's skirt (M3 carry-over b).
 */
const OVER_BACKGROUND_DB = 0;
/**
 * A peak at a hum harmonic less than this (dB) over the hum line's height there is the line
 * itself: with the string muted it stands within 0.4 dB of it (all synth families, hum 35-45
 * dB under the strums); a string sounding with it lifts it further.
 */
const HUM_LINE_PEAK_DB = 1;
/** Extra string: an open string's own partial this close to the loudest, and above noise. */
const EXTRA_BELOW_REF_DB = 30;
const EXTRA_ABOVE_NOISE_DB = 15;
/**
 * An unplayed string whose other partials are all explained by other notes is named only on
 * its fundamental, or on an octave at most this far under the chord (dB; validation round 2:
 * a weak "octave" on the flank of a played string's partial named the low E).
 */
const STRONG_OCTAVE_BELOW_REF_DB = 20;
/** A peak this far off (cents) towards a partial this much stronger (dB) is its flank. */
const FLANK_CENTS = 20;
const FLANK_DB = 6;
/** "Sounds like": the other chord's own note must be this close to the loudest partial. */
const CANDIDATE_BELOW_REF_DB = 24;
/** Halves shorter than this are too coarse to judge on their own (fast strumming). */
const MIN_HALF_S = 0.12;
/** "Sounds like": the other chord's score must beat the expected one by this much. */
const SOUNDS_LIKE_MARGIN = 0.05;
/** ...and twice that on driven sound. */
const SOUNDS_LIKE_MARGIN_DRIVEN = 0.1;
/** Root and third weigh this much more in the chroma match (plan 5.2 step 4). */
const ROOT_THIRD_WEIGHT = 1.5;
/** Harmonic weights for the chroma templates (fundamental first). */
const TEMPLATE_HARMONICS = [1, 0.8, 0.6, 0.45, 0.35];
/** Crest factor (peak over RMS, dB) below which the sound is heavily driven (distortion). */
export const DRIVEN_CREST_DB = 7;
/** On a mic, a string whose only own partial is a fundamental below this can't be "not heard"
 * (spike 1; validation round 1: a small mic and its room cut D3 and C3 by 10-20 dB). */
const MIC_WEAK_FUNDAMENTAL_HZ = 170;

// ---------------------------------------------------------------- spectrum

/** A mains-hum line in the background spectrum spreads over this many bins either side (its
 * window's main lobe, and the first frames' smoothing). */
const HUM_LINE_BINS = 4;

/**
 * How much of a sinusoid a Hann window of n samples lets through `d` bins (of 1/n) away
 * from it (dB): the main lobe out to 2 bins, then side lobes about 31 dB down, falling 18 dB
 * per octave (as in peakNear).
 */
function hannLeakDb(d: number): number {
  if (d < 1e-6) return 0;
  const side = -31.5 - 18 * Math.max(0, Math.log2(d / 2.5));
  if (d >= 2) return side;
  const main = Math.abs(d - 1) < 1e-6 ? 0.5 : Math.sin(Math.PI * d) / (Math.PI * d) / (1 - d * d);
  return Math.max(side, 20 * Math.log10(Math.abs(main) + 1e-12));
}

const ffts = new Map<number, Fft>();
const hanns = new Map<number, Float64Array>();

function fftOf(size: number): Fft {
  let f = ffts.get(size);
  if (!f) {
    f = new Fft(size);
    ffts.set(size, f);
  }
  return f;
}

function hannOf(n: number): Float64Array {
  let w = hanns.get(n);
  if (!w) {
    w = new Float64Array(n);
    for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    hanns.set(n, w);
  }
  return w;
}

/** A magnitude spectrum in dB, with helpers to find peaks near a frequency. */
export class Spectrum {
  readonly db: Float64Array;
  readonly binHz: number;
  /** Expected level (dB) of the input's noise floor in one bin. */
  readonly noiseDb: number;
  /** The highest sample's level over the RMS (dB): low for distorted sound. */
  readonly crestDb: number;
  private readonly background: Background | null;
  /** Half the Hann main lobe, in (zero-padded) bins. */
  private readonly lobe: number;
  /** 10·log10(Σw²) for this window: scales the background to this stretch. */
  private readonly windowDb: number;
  private readonly n: number;
  private readonly sampleRate: number;
  /** Mains hum heard (50 or 60 Hz), or null. */
  private readonly humHz: number | null;

  constructor(
    x: ArrayLike<number>,
    sampleRate: number,
    floorDb: number,
    background: Background | null = null,
    humHz: number | null = null,
  ) {
    this.background = background;
    this.humHz = humHz;
    this.sampleRate = sampleRate;
    const n = x.length;
    this.n = n;
    let size = 8192;
    while (size < 2 * n) size *= 2;
    const fft = fftOf(size);
    const w = hannOf(n);
    let peak = 0;
    let sum = 0;
    for (let i = 0; i < size; i++) {
      if (i < n) {
        const v = x[i]!;
        fft.re[i] = v * w[i]!;
        const a = v < 0 ? -v : v;
        if (a > peak) peak = a;
        sum += v * v;
      } else fft.re[i] = 0;
      fft.im[i] = 0;
    }
    fft.run();
    const half = size / 2;
    this.db = new Float64Array(half);
    for (let k = 0; k < half; k++) {
      this.db[k] = 10 * Math.log10(fft.re[k]! * fft.re[k]! + fft.im[k]! * fft.im[k]! + 1e-30);
    }
    this.binHz = sampleRate / size;
    this.lobe = Math.ceil((2 * size) / n);
    // White noise of RMS σ in a Hann window of n samples: σ·√(3n/8) per bin.
    const floor = Math.max(-100, floorDb);
    this.windowDb = 10 * Math.log10((3 * n) / 8);
    this.noiseDb = floor + this.windowDb;
    this.crestDb = 20 * Math.log10((peak + 1e-12) / Math.sqrt(sum / Math.max(1, n) + 1e-24));
  }

  /**
   * The noise level (dB, one bin) at a frequency: the input's white floor, or the learned
   * background there if that is higher (hum, room noise and a mic's low rumble are not
   * flat). The background is measured through a window about as long as a stretch, so its
   * own leakage (a hum line's skirt) is about what this stretch sees; it is read at the
   * nearest background bins only.
   *
   * With mains hum known, its lines are taken apart (M3 carry-over b): a line puts into this
   * stretch at `hz` only what this window's response lets through at that distance (a D3
   * 3 Hz from the 150 Hz line sees it 6 dB down; an A2 10 Hz from the 100 Hz line sees only
   * its far side lobes), not the line's full height.
   */
  noiseAt(hz: number): number {
    const bg = this.background;
    if (!bg) return this.noiseDb;
    const span = bg.binHz;
    const lo = Math.max(0, Math.floor((hz - span) / bg.binHz));
    const hi = Math.min(bg.power.length - 1, Math.ceil((hz + span) / bg.binHz));
    const hum = this.humHz;
    const lineReach = HUM_LINE_BINS * bg.binHz;
    const onLine = (f: number) =>
      hum !== null && f >= hum - lineReach && Math.abs(f - Math.round(f / hum) * hum) <= lineReach;
    let p = 0;
    for (let k = lo; k <= hi; k++) if (!onLine(k * bg.binHz)) p = Math.max(p, bg.power[k]!);
    // A noise spectrum measured over a few frames scatters by several dB from bin to bin;
    // a dip would make a noise peak in this stretch look like a string. The median of the
    // neighbouring ±8 bins (×2, about its mean for noise) sets a floor; it ignores hum lines.
    const near: number[] = [];
    for (let k = Math.max(0, lo - 8); k <= Math.min(bg.power.length - 1, hi + 8); k++)
      near.push(bg.power[k]!);
    near.sort((a, b) => a - b);
    p = Math.max(p, 2 * near[near.length >> 1]!);
    if (hum !== null) {
      // The nearest hum lines, as this window sees them from `hz`. (A line's height in the
      // background scales with that window's length, a sinusoid's here with this one's.)
      const scale = this.n / (this.sampleRate / bg.binHz);
      const k0 = Math.round(hz / hum);
      for (let m = Math.max(1, k0 - 1); m <= k0 + 1; m++) {
        const at = m * hum;
        let line = 0;
        const c = Math.round(at / bg.binHz);
        for (
          let k = Math.max(0, c - HUM_LINE_BINS);
          k <= Math.min(bg.power.length - 1, c + HUM_LINE_BINS);
          k++
        )
          line = Math.max(line, bg.power[k]!);
        const d = (Math.abs(hz - at) * this.n) / this.sampleRate;
        p = Math.max(p, line * scale * 10 ** (hannLeakDb(d) / 10));
      }
    }
    return Math.max(this.noiseDb, 10 * Math.log10(p + 1e-30) + this.windowDb);
  }

  /**
   * The strongest peak within ±cents of `hz`: its level (dB), frequency and offset in cents.
   * `peak` is false when there is no local maximum there (then `db` is the highest level).
   */
  peakNear(hz: number, cents: number): { db: number; hz: number; cents: number; peak: boolean } {
    const lo = Math.max(1, Math.floor((hz * 2 ** (-cents / 1200)) / this.binHz));
    const hi = Math.min(this.db.length - 2, Math.ceil((hz * 2 ** (cents / 1200)) / this.binHz));
    let best = -1;
    let bestDb = -Infinity;
    let maxDb = -Infinity;
    for (let k = lo; k <= hi; k++) {
      const v = this.db[k]!;
      if (v > maxDb) maxDb = v;
      if (v >= this.db[k - 1]! && v >= this.db[k + 1]! && v > bestDb) {
        bestDb = v;
        best = k;
      }
    }
    if (best < 0) return { db: maxDb, hz, cents: 0, peak: false };
    // A local maximum that is only a side lobe of a stronger partial nearby is not a
    // partial of its own (validation round 1: a strong voice 80 cents from D3 made side-lobe
    // "peaks" at D3). Hann side lobes are about 31 dB down 2.5 bins away, falling 18 dB per
    // octave of distance; inside 2 bins it is the stronger partial's main lobe.
    const reach = 2 * this.lobe;
    let strongest = -1;
    for (let k = Math.max(1, best - reach); k <= Math.min(this.db.length - 1, best + reach); k++) {
      if (this.db[k]! > bestDb + 0.01 && (strongest < 0 || this.db[k]! > this.db[strongest]!))
        strongest = k;
    }
    if (strongest >= 0) {
      const d = (Math.abs(strongest - best) / this.lobe) * 2; // in un-padded bins
      const sideLobe =
        d < 2 ? Infinity : this.db[strongest]! - (31.5 + 18 * Math.log2(d / 2.5)) + 3;
      if (bestDb <= sideLobe) return { db: maxDb, hz, cents: 0, peak: false };
    }
    // Parabolic interpolation on the dB values.
    const a = this.db[best - 1]!;
    const b = this.db[best]!;
    const c = this.db[best + 1]!;
    const d = a - 2 * b + c;
    const p = d === 0 ? 0 : (0.5 * (a - c)) / d;
    const f = (best + p) * this.binHz;
    return { db: b - 0.25 * (a - c) * p, hz: f, cents: 1200 * Math.log2(f / hz), peak: true };
  }
}

// ---------------------------------------------------------------- partials

interface Partial {
  hz: number;
  order: number;
  /** No other expected string makes a partial here. */
  own: boolean;
}

function soundingMidi(frets: readonly (number | null)[]): (number | null)[] {
  return frets.map((f, s) => (f === null || f === undefined ? null : OPEN_MIDI[s]! + f));
}

function samePartial(a: number, b: number): boolean {
  const d = Math.abs(a - b);
  return d < SAME_PARTIAL_HZ || Math.abs(1200 * Math.log2(a / b)) < SAME_PARTIAL_CENTS;
}

/** Does any of `others` (MIDI notes) make a partial at `hz`? */
function overlaps(hz: number, others: readonly number[]): boolean {
  for (const m of others) {
    const f0 = midiToHz(m);
    for (let h = 1; h <= MAX_OVERLAP_ORDER; h++) {
      if (samePartial(hz, f0 * h)) return true;
    }
  }
  return false;
}

/** Within 30 cents of a mains-hum harmonic (up to the 12th)? */
function onHum(hz: number, humHz: number | null | undefined): boolean {
  if (!humHz) return false;
  const k = Math.round(hz / humHz);
  return k >= 1 && k <= 12 && Math.abs(1200 * Math.log2(hz / (k * humHz))) < 30;
}

/**
 * Harmonics 1-3 of a note, marking those no other note in `others` shares (and none on a
 * mains-hum harmonic).
 */
export function partialsOf(
  midi: number,
  others: readonly number[],
  humHz: number | null = null,
): Partial[] {
  const f0 = midiToHz(midi);
  const out: Partial[] = [];
  for (let h = 1; h <= OWN_HARMONICS; h++) {
    const hz = f0 * h;
    if (hz > MAX_PARTIAL_HZ) break;
    out.push({ hz, order: h, own: !overlaps(hz, others) && !onHum(hz, humHz) });
  }
  return out;
}

/**
 * The share of the stretch's spectral peaks (70-1400 Hz, within 40 dB of the loudest) that
 * one harmonic series on `f0` explains, if `f0` itself sounds (within 30 dB of the
 * loudest); otherwise 0. A voice or a single plucked string is one series; a chord is
 * several (a D major chord is the series of D2 without its fundamental, which is why the
 * fundamental must be there).
 */
export function seriesShare(x: Float32Array, sampleRate: number, f0: number): number {
  const spec = new Spectrum(x, sampleRate, -100);
  const lo = Math.ceil(70 / spec.binHz);
  const hi = Math.floor(MAX_PARTIAL_HZ / spec.binHz);
  let top = -Infinity;
  for (let k = lo; k <= hi; k++) top = Math.max(top, spec.db[k]!);
  const fundamental = spec.peakNear(f0, 40);
  if (!fundamental.peak || fundamental.db < top - 30) return 0;
  let total = 0;
  let explained = 0;
  for (let k = lo; k <= hi; k++) {
    const v = spec.db[k]!;
    if (v < top - 40 || v < spec.db[k - 1]! || v < spec.db[k + 1]!) continue;
    const p = 10 ** (v / 10);
    total += p;
    const hz = k * spec.binHz;
    const h = Math.round(hz / f0);
    if (h >= 1 && Math.abs(1200 * Math.log2(hz / (h * f0))) < 40) explained += p;
  }
  return total > 0 ? explained / total : 0;
}

/**
 * Can "string s not heard" be said at all for this shape and input? It needs a partial of
 * its own; on a mic, a thick string's fundamental alone is not enough (spike 1).
 */
export function faultDetectable(
  frets: readonly (number | null)[],
  s: number,
  kind: 'usb-amp' | 'mic',
): boolean {
  const midi = soundingMidi(frets);
  const m = midi[s];
  if (m === null || m === undefined) return false;
  const others = midi.filter((o, t): o is number => o !== null && t !== s);
  const own = partialsOf(m, others).filter((p) => p.own);
  if (!own.length) return false;
  return !(kind === 'mic' && own.every((p) => p.order === 1 && p.hz < MIC_WEAK_FUNDAMENTAL_HZ));
}

/** Which expected strings have at least one partial of their own in this shape. */
export function checkableStrings(frets: readonly (number | null)[]): boolean[] {
  const midi = soundingMidi(frets);
  return midi.map((m, s) => {
    if (m === null) return false;
    const others = midi.filter((o, t): o is number => o !== null && t !== s);
    return partialsOf(m, others).some((p) => p.own);
  });
}

/**
 * The level (dB, independent of the stretch's length) at each played string's
 * fundamental, shared or not; null for strings the shape doesn't play. Used to see whether a
 * second onset brought in strings the first part of a slow strum didn't have.
 */
export function fundamentalLevels(
  x: Float32Array,
  frets: readonly (number | null)[],
  sampleRate: number,
): (number | null)[] {
  const spec = new Spectrum(x, sampleRate, -100);
  const norm = 20 * Math.log10(x.length / 4);
  return soundingMidi(frets).map((m) =>
    m === null ? null : spec.peakNear(midiToHz(m), TOLERANCE_CENTS).db - norm,
  );
}

// ---------------------------------------------------------------- chroma

const CHROMA_LO = 38;
const CHROMA_HI = 88;

function chromaOf(spec: Spectrum): Float64Array {
  const c = new Float64Array(12);
  for (let n = CHROMA_LO; n <= CHROMA_HI; n++) {
    const f = midiToHz(n);
    if (f > MAX_PARTIAL_HZ) break;
    const p = spec.peakNear(f, 50);
    if (!p.peak) continue;
    const v = Math.min(60, p.db - spec.noiseAt(f) - 6);
    const pc = ((n % 12) + 12) % 12;
    if (v > 0) c[pc] = c[pc]! + v;
  }
  return c;
}

function templateOf(shape: ShapeSpec): Float64Array {
  const c = new Float64Array(12);
  for (const m of soundingMidi(shape.frets)) {
    if (m === null) continue;
    TEMPLATE_HARMONICS.forEach((w, i) => {
      const n = Math.round(m + 12 * Math.log2(i + 1));
      c[n % 12] = c[n % 12]! + w;
    });
  }
  return c;
}

function weightedCosine(a: Float64Array, b: Float64Array, shape: ShapeSpec): number {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < 12; i++) {
    const w = i === shape.root || i === shape.third ? ROOT_THIRD_WEIGHT : 1;
    const x = a[i]! * w;
    const y = b[i]! * w;
    ab += x * y;
    aa += x * x;
    bb += y * y;
  }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
}

function isPower(shape: ShapeSpec): boolean {
  return shape.third === null;
}

/** The candidates a chord may "sound like": power chords only among power chords. */
function comparable(expected: ShapeSpec, candidates: readonly ShapeSpec[]): ShapeSpec[] {
  const out = [expected];
  for (const c of candidates) {
    if (c.name === expected.name || out.some((o) => o.name === c.name)) continue;
    if (isPower(c) !== isPower(expected)) continue;
    out.push(c);
  }
  return out;
}

function scoresOf(spec: Spectrum, shapes: readonly ShapeSpec[]) {
  const chroma = chromaOf(spec);
  return shapes.map((s) => ({ name: s.name, score: weightedCosine(chroma, templateOf(s), s) }));
}

/** The best other chord, if it beats the expected one by `margin`. */
function soundsLikeOf(scores: { name: string; score: number }[], margin: number): string | null {
  const expected = scores[0]!;
  let best = expected;
  for (const s of scores) if (s.score > best.score) best = s;
  return best !== expected && best.score - expected.score >= margin ? best.name : null;
}

// ---------------------------------------------------------------- one note

/**
 * 'none': no partial of its own (by design); 'buried': it has partials of its own, but every
 * one sits on a mains-hum harmonic or in loud background noise, and none stands out there.
 */
type NoteState = 'heard' | 'absent' | 'between' | 'off' | 'none' | 'buried';

interface NoteEvidence {
  state: NoteState;
  /** Best level near the note's own partials, dB relative to the loudest partial. */
  level: number | null;
  /** Offset of its clearest own partial (cents), in tune or off. */
  cents: number | null;
}

interface Levels {
  refDb: number;
  humHz: number | null;
}

interface Thresholds {
  /** Only partials up to this order count (default: all, up to the 3rd). */
  maxOrder?: number;
  /** Heard: this close to the loudest partial (dB)... */
  belowRef?: number;
  /** ...and this far over the noise at that frequency (dB). */
  aboveNoise?: number;
  /**
   * A peak pulled towards a much stronger partial within a semitone is that partial's
   * shoulder (beating strings spread it), not a note of its own (round 2: E3 "heard" 36
   * cents sharp, on the flank of a Bb5's F3, named the low E).
   */
  flank?: boolean;
}

/**
 * Is `midi` sounding, judged only on its partials that none of `others` makes (and none on
 * a mains-hum harmonic)? Each partial is compared with the noise at its own frequency.
 * 'none': it has no partial of its own; 'buried': it has, but hum or loud background noise
 * covers every one; 'off': a clear peak just outside the tolerance.
 */
function evaluateNote(
  spec: Spectrum,
  midi: number,
  others: readonly number[],
  { refDb, humHz }: Levels,
  {
    belowRef = HEARD_BELOW_REF_DB,
    aboveNoise = HEARD_ABOVE_NOISE_DB,
    maxOrder = 3,
    flank = false,
  }: Thresholds = {},
): NoteEvidence {
  const own = partialsOf(midi, others, humHz).filter((p) => p.own && p.order <= maxOrder);
  if (!own.length) {
    // No partial of its own by design (an octave of another string), or only because a
    // mains-hum harmonic covers the ones it has (M3 carry-over b).
    const mine = partialsOf(midi, others).some((p) => p.own && p.order <= maxOrder);
    return { state: mine ? 'buried' : 'none', level: null, cents: null };
  }
  // A partial buried in the background (a hum line next to it, loud room noise) can still
  // be heard clearly over it, but its absence says nothing.
  const buried = (hz: number) => spec.noiseAt(hz) > refDb - BURIED_BELOW_REF_DB;
  let judgeable = 0;
  let bestIn = -Infinity;
  let bestAny = -Infinity;
  let measured: number | null = null;
  let off: number | null = null;
  // How far each partial's peak stands over its own noise and under the chord.
  let bestClear = -Infinity;
  let anyStandsOut = false;
  // Some peak stands a little over its own background (hum, room): it may be the string.
  let overBackground = false;
  for (const p of own) {
    const noise = spec.noiseAt(p.hz);
    const clear = (db: number) => db >= noise + aboveNoise && db >= refDb - belowRef;
    let near = spec.peakNear(p.hz, TOLERANCE_CENTS);
    if (flank && near.peak && Math.abs(near.cents) > FLANK_CENTS) {
      const towards = spec.peakNear(p.hz * 2 ** ((Math.sign(near.cents) * 100) / 1200), 60);
      if (towards.peak && towards.db >= near.db + FLANK_DB) near = { ...near, peak: false };
    }
    // The search reaches a bin past the tolerance: a hum line just outside it (B2 is 49
    // cents over 60 Hz hum's 120 Hz line), no louder than the hum there, is the hum, not the
    // string (M3 carry-over b).
    if (near.peak && onHum(near.hz, humHz) && near.db < spec.noiseAt(near.hz) + HUM_LINE_PEAK_DB)
      near = { ...near, peak: false };
    bestAny = Math.max(bestAny, near.db);
    if (!buried(p.hz)) judgeable++;
    if (near.peak) {
      bestIn = Math.max(bestIn, near.db);
      if (clear(near.db) && near.db > bestClear) {
        bestClear = near.db;
        measured = near.cents;
      }
      if (near.db >= noise + OVER_BACKGROUND_DB && near.db >= refDb - NOT_HEARD_BELOW_REF_DB)
        overBackground = true;
      // A peak at the level of a sounding string is never "absent", even if the room is
      // almost as loud there (validation round 1: a mic in a noisy room).
      if (
        (near.db >= noise + NOT_HEARD_ABOVE_NOISE_DB &&
          near.db >= refDb - NOT_HEARD_BELOW_REF_DB) ||
        near.db >= refDb - belowRef
      )
        anyStandsOut = true;
    }
    const wide = spec.peakNear(p.hz, OFF_PITCH_CENTS);
    if (
      off === null &&
      wide.peak &&
      Math.abs(wide.cents) > TOLERANCE_CENTS &&
      clear(wide.db) &&
      !overlaps(wide.hz, others) &&
      !onHum(wide.hz, humHz)
    ) {
      off = wide.cents;
    }
  }
  const level = Number.isFinite(bestAny) ? bestAny - refDb : null;
  if (Number.isFinite(bestClear)) return { state: 'heard', level, cents: measured };
  if (off !== null) return { state: 'off', level, cents: off };
  // Every partial buried in the background: something standing out there may be the string
  // (it can't be called absent); nothing standing out says nothing either way (M3 carry-over
  // b: a muted D3 under a 50 Hz hum's 150 Hz line was "clean").
  if (!judgeable) return { state: overBackground ? 'none' : 'buried', level, cents: null };
  // Absent: no peak of its own that stands out of the noise there, or far below the chord.
  if (!anyStandsOut || !Number.isFinite(bestIn)) return { state: 'absent', level, cents: null };
  return { state: 'between', level, cents: null };
}

// ---------------------------------------------------------------- sounds like

function without(list: readonly number[], m: number): number[] {
  return list.filter((o) => o !== m);
}

/**
 * String by string, does the sound fit `candidate` better than `expected`? On each string
 * where the two differ: the candidate's note heard or the expected note absent is a vote
 * for it; the expected note heard or the candidate's note absent is a vote against. It wins
 * with at least one vote for and none against.
 *
 * `ringing` are the open notes of unplayed strings found ringing: their harmonics explain
 * energy that would otherwise look like the candidate's note (validation round 1: C with
 * the low E ringing has B3, the low E's 3rd harmonic, where C major 7 has its B string).
 */
function votesFor(
  spec: Spectrum,
  expected: ShapeSpec,
  candidate: ShapeSpec,
  levels: Levels,
  ringing: readonly number[],
): boolean {
  const e = soundingMidi(expected.frets);
  const c = soundingMidi(candidate.frets);
  const union = [...e, ...c, ...ringing].filter((m): m is number => m !== null);
  let votes = 0;
  // The other chord must actually be there: its own notes heard on at least half the
  // strings where it differs and can be judged (a voice or a glide makes the expected
  // notes absent without being another chord).
  let candHeard = 0;
  let candJudged = 0;
  for (let s = 0; s < 6; s++) {
    const em = e[s] ?? null;
    const cm = c[s] ?? null;
    if (em === cm) continue;
    const es = em === null ? null : evaluateNote(spec, em, without(union, em), levels).state;
    // Where the expected note can't be judged (it shares all its partials), the other
    // chord's note counts only on its own fundamental, and only with no unplayed string
    // ringing (whose harmonics could be it).
    const blind = es === 'none' || es === 'buried';
    if (blind && ringing.length) continue;
    // The other chord's note must be clearly there: pick noise and a string starting inside
    // the stretch spread a little energy everywhere.
    const cs =
      cm === null
        ? null
        : evaluateNote(spec, cm, without(union, cm), levels, {
            belowRef: CANDIDATE_BELOW_REF_DB,
            ...(blind ? { maxOrder: 1 } : {}),
          }).state;
    if (cs === 'heard' || cs === 'absent' || cs === 'between') candJudged++;
    if (cs === 'heard') candHeard++;
    const forIt = cs === 'heard' || es === 'absent';
    const against = es === 'heard' || cs === 'absent';
    if (against && !forIt) return false;
    if (forIt && !against) votes++;
  }
  return votes > 0 && candHeard >= 1 && candHeard >= Math.ceil(candJudged / 2);
}

/** The candidate the sound fits better than the expected chord, if any. */
function soundsLikeIn(
  spec: Spectrum,
  shapes: readonly ShapeSpec[],
  levels: Levels,
  driven: boolean,
  ringing: readonly number[],
): string | null {
  const [expected, ...others] = shapes;
  if (!expected) return null;
  const scores = scoresOf(spec, shapes);
  if (driven) return soundsLikeOf(scores, SOUNDS_LIKE_MARGIN_DRIVEN);
  // The candidates that win string by string; the chroma match picks among them and must
  // not prefer the expected chord.
  let best: { name: string; score: number } | null = null;
  others.forEach((c, i) => {
    const score = scores[i + 1]!.score;
    if (score < scores[0]!.score - SOUNDS_LIKE_MARGIN) return;
    if (!votesFor(spec, expected, c, levels, ringing)) return;
    if (!best || score > best.score) best = { name: c.name, score };
  });
  return (best as { name: string } | null)?.name ?? null;
}

function refOf(spec: Spectrum, notes: readonly number[]): number {
  let ref = -Infinity;
  for (const m of notes) {
    for (let h = 1; h <= OWN_HARMONICS; h++) {
      const f = midiToHz(m) * h;
      if (f > MAX_PARTIAL_HZ) break;
      ref = Math.max(ref, spec.peakNear(f, TOLERANCE_CENTS).db);
    }
  }
  return ref;
}

// ---------------------------------------------------------------- the analysis

/**
 * Analyse one stretch of audio (80-400 ms after a strum) for the expected chord.
 * `candidates` are the chords it might sound like instead (its neighbours, the set's others).
 */
export function analyseChord(
  x: Float32Array,
  expected: ShapeSpec,
  candidates: readonly ShapeSpec[],
  {
    sampleRate,
    floorDb,
    kind = 'usb-amp',
    background = null,
    humHz = null,
    ringingOn = [],
  }: AnalyseOptions,
): ChordAnalysis {
  const spec = new Spectrum(x, sampleRate, floorDb, background, humHz);
  const half = Math.floor(x.length / 2);
  const halves =
    half >= MIN_HALF_S * sampleRate
      ? [x.subarray(0, half), x.subarray(x.length - half)].map(
          (h) => new Spectrum(h, sampleRate, floorDb, background, humHz),
        )
      : [];
  const driven = spec.crestDb < DRIVEN_CREST_DB;

  const midi = soundingMidi(expected.frets);
  const expectedNotes = midi.filter((m): m is number => m !== null);
  // The reference level: the loudest partial of the expected chord or of any chord it might
  // sound like (when another chord is played, the expected notes alone are only noise).
  const shapes = comparable(expected, candidates);
  const allNotes = [
    ...new Set(shapes.flatMap((c) => soundingMidi(c.frets).filter((m): m is number => m !== null))),
  ];
  const levels: Levels = { refDb: refOf(spec, allNotes), humHz };
  const halfLevels: Levels[] = halves.map((h) => ({ refDb: refOf(h, allNotes), humHz }));

  const strings: StringState[] = [];
  const unsureWhy: (UnsureReason | null)[] = [];
  const stringLevels: (number | null)[] = [];
  const cents: (number | null)[] = [];

  // Unplayed strings first, thickest first: a ringing thick string's harmonics land on
  // thinner open strings' notes (the low E's 3rd and 4th harmonics are the B and high E),
  // so each string found ringing joins the notes that explain energy for the next ones.
  const extraOpts = { belowRef: EXTRA_BELOW_REF_DB, aboveNoise: EXTRA_ABOVE_NOISE_DB, flank: true };
  const extraLevel: (number | null)[] = [null, null, null, null, null, null];
  const unplayed = [0, 1, 2, 3, 4, 5].filter((s) => midi[s] === null || midi[s] === undefined);
  // Pass 1: every unplayed string with energy at a partial of its own. A partial that a note
  // of a chord it might sound like also explains (validation round 2: C major 7's open B is
  // the low E's 3rd harmonic) doesn't count: then the string needs its fundamental or octave.
  const candidateNotes = allNotes.filter((m) => !expectedNotes.includes(m));
  // Heard on its own fundamental, or on a strong octave (within STRONG_OCTAVE_BELOW_REF_DB
  // of the chord), apart from `others`' partials.
  const fundamentalOrOctave = (s: number, others: readonly number[]) =>
    evaluateNote(spec, OPEN_MIDI[s]!, others, levels, { ...extraOpts, maxOrder: 1 }).state ===
      'heard' ||
    evaluateNote(spec, OPEN_MIDI[s]!, others, levels, {
      ...extraOpts,
      maxOrder: 2,
      belowRef: STRONG_OCTAVE_BELOW_REF_DB,
    }).state === 'heard';
  let rang = unplayed.filter((s) => {
    const ev = evaluateNote(spec, OPEN_MIDI[s]!, expectedNotes, levels, extraOpts);
    extraLevel[s] = ev.level;
    if (ev.state !== 'heard') return false;
    if (!candidateNotes.length) return true;
    return (
      evaluateNote(spec, OPEN_MIDI[s]!, [...expectedNotes, ...candidateNotes], levels, extraOpts)
        .state === 'heard' || fundamentalOrOctave(s, expectedNotes)
    );
  });
  // Pass 2: with two or more, their harmonics may be each other's (a ringing B string is the
  // low E's 3rd harmonic): each must then be heard on its own fundamental or octave, apart
  // from the others' partials.
  if (rang.length > 1) {
    const sure = rang.filter((s) =>
      fundamentalOrOctave(s, [
        ...expectedNotes,
        ...rang.filter((t) => t !== s).map((t) => OPEN_MIDI[t]!),
      ]),
    );
    if (sure.length) rang = sure;
    else {
      // None stands apart: the one whose own fundamental sounds rang (an open B ringing is
      // the B, not the low E whose 3rd harmonic it matches; validation round 2).
      const withFundamental = rang.filter(
        (s) =>
          evaluateNote(spec, OPEN_MIDI[s]!, [], levels, { ...extraOpts, maxOrder: 1 }).state ===
          'heard',
      );
      const pool = withFundamental.length ? withFundamental : rang;
      rang = [pool.reduce((a, b) => ((extraLevel[b] ?? -99) > (extraLevel[a] ?? -99) ? b : a))];
    }
  }
  // Two stable frames for an extra string too: a string rings on through both halves of the
  // stretch, while a voice's harmonic on an open string's note comes and goes with its
  // syllable (M3 carry-over d: talking through strums named the low E).
  rang = rang.filter((s) =>
    halves.every(
      (h, i) =>
        evaluateNote(h, OPEN_MIDI[s]!, expectedNotes, halfLevels[i]!, extraOpts).state !== 'absent',
    ),
  );
  // Distortion makes partials everywhere: an extra string can't be told apart.
  if (driven) rang = [];
  const ringing = rang.map((s) => OPEN_MIDI[s]!);
  // A string still ringing from the previous chord, not struck again, is not played now.
  const extraState: (StringState | null)[] = [0, 1, 2, 3, 4, 5].map((s) =>
    rang.includes(s) && !ringingOn.includes(s) ? 'extra' : 'silent',
  );

  for (let s = 0; s < 6; s++) {
    const m = midi[s];
    if (m === null || m === undefined) {
      strings.push(extraState[s]!);
      unsureWhy.push(null);
      stringLevels.push(extraLevel[s]!);
      cents.push(null);
      continue;
    }
    const others = midi.filter((o, t): o is number => o !== null && t !== s);
    const ev = evaluateNote(spec, m, [...others, ...ringing], levels);
    stringLevels.push(ev.level);
    cents.push(ev.cents);
    if (ev.state === 'heard') {
      strings.push('heard');
      unsureWhy.push(null);
    } else if (ev.state === 'none') {
      strings.push('unsure');
      unsureWhy.push('overlap');
    } else if (ev.state === 'buried') {
      // Can't be judged here, though the string could be heard missing without the hum: the
      // strum can't be called clean (below). Where it could never be "not heard" anyway
      // (distortion, a mic's weak low fundamental) it is unsure for that reason instead.
      strings.push('unsure');
      unsureWhy.push(
        driven ? 'driven' : !faultDetectable(expected.frets, s, kind) ? 'mic-low' : 'buried',
      );
    } else if (ev.state === 'off') {
      strings.push('unsure');
      unsureWhy.push('pitch');
    } else if (ev.state === 'between') {
      strings.push('unsure');
      unsureWhy.push('weak');
    } else if (driven) {
      strings.push('unsure');
      unsureWhy.push('driven');
    } else if (!faultDetectable(expected.frets, s, kind)) {
      strings.push('unsure');
      unsureWhy.push('mic-low');
    } else {
      strings.push('not-heard');
      unsureWhy.push(null);
    }
  }

  // Sounds like another chord: over the whole stretch, and in both halves (two stable frames).
  const like = soundsLikeIn(spec, shapes, levels, driven, ringing);
  const halfLike = halves.map((h, i) => soundsLikeIn(h, shapes, halfLevels[i]!, driven, ringing));
  const soundsLike = like !== null && halfLike.every((h) => h === like) ? like : null;
  // Stable: in neither half does another chord fit better.
  const stable = like === null && halfLike.every((h) => h === null);

  let verdict: ChordVerdict;
  let faultString: number | null = null;
  const notHeard = strings.flatMap((st, s) => (st === 'not-heard' ? [s] : []));
  const extras = strings.flatMap((st, s) => (st === 'extra' ? [s] : []));
  if (soundsLike) {
    verdict = 'sounds-like';
  } else if (notHeard.length) {
    verdict = 'not-heard';
    // The string with the least evidence.
    faultString = notHeard.reduce((a, b) =>
      (stringLevels[b] ?? 0) < (stringLevels[a] ?? 0) ? b : a,
    );
  } else if (extras.length) {
    verdict = 'extra';
    // The thickest one: its harmonics may be what the thinner ones heard.
    faultString = extras[0]!;
  } else if (stable && !unsureWhy.includes('buried')) {
    // (A string buried in hum may be the one muted: then the strum is only "unsure".)
    verdict = 'clean';
  } else {
    verdict = 'unsure';
  }

  return {
    verdict,
    strings,
    unsureWhy,
    faultString,
    soundsLike,
    stable,
    driven,
    levels: stringLevels,
    cents,
    scores: scoresOf(spec, shapes),
  };
}
