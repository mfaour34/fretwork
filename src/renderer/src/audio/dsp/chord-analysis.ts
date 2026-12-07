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
// 6. One verdict by the priority rule: sounds like > not heard > extra > clean.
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

export type UnsureReason = 'overlap' | 'weak' | 'pitch' | 'driven' | 'mic-low';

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

export interface AnalyseOptions {
  sampleRate: number;
  /** Input noise floor (hop RMS, dBFS). */
  floorDb: number;
  /** A mic hears little of the thickest strings' fundamentals (spike 1). */
  kind?: 'usb-amp' | 'mic';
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
/** Extra string: an open string's own partial this close to the loudest, and above noise. */
const EXTRA_BELOW_REF_DB = 30;
const EXTRA_ABOVE_NOISE_DB = 15;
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
/** On a mic, a string whose only own partial is a fundamental below this can't be "not heard". */
const MIC_WEAK_FUNDAMENTAL_HZ = 130;

// ---------------------------------------------------------------- spectrum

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

  constructor(x: ArrayLike<number>, sampleRate: number, floorDb: number) {
    const n = x.length;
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
    // White noise of RMS σ in a Hann window of n samples: σ·√(3n/8) per bin.
    const floor = Math.max(-100, floorDb);
    this.noiseDb = floor + 10 * Math.log10((3 * n) / 8);
    this.crestDb = 20 * Math.log10((peak + 1e-12) / Math.sqrt(sum / Math.max(1, n) + 1e-24));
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

/** Harmonics 1-3 of a note, marking those no other note in `others` shares. */
export function partialsOf(midi: number, others: readonly number[]): Partial[] {
  const f0 = midiToHz(midi);
  const out: Partial[] = [];
  for (let h = 1; h <= OWN_HARMONICS; h++) {
    const hz = f0 * h;
    if (hz > MAX_PARTIAL_HZ) break;
    out.push({ hz, order: h, own: !overlaps(hz, others) });
  }
  return out;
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
    const v = Math.min(60, p.db - spec.noiseDb - 6);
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

type NoteState = 'heard' | 'absent' | 'between' | 'off' | 'none';

interface NoteEvidence {
  state: NoteState;
  /** Best level near the note's own partials, dB relative to the loudest partial. */
  level: number | null;
  /** Offset of its clearest own partial (cents), in tune or off. */
  cents: number | null;
}

interface Levels {
  refDb: number;
  noiseDb: number;
}

/**
 * Is `midi` sounding, judged only on its partials that none of `others` makes?
 * 'none': it has no partial of its own; 'off': a clear peak just outside the tolerance.
 */
function evaluateNote(
  spec: Spectrum,
  midi: number,
  others: readonly number[],
  { refDb, noiseDb }: Levels,
  heardBelowRef = HEARD_BELOW_REF_DB,
): NoteEvidence {
  const own = partialsOf(midi, others).filter((p) => p.own);
  if (!own.length) return { state: 'none', level: null, cents: null };
  let bestIn = -Infinity;
  let bestAny = -Infinity;
  let measured: number | null = null;
  let off: number | null = null;
  const clear = (db: number) => db >= noiseDb + HEARD_ABOVE_NOISE_DB && db >= refDb - heardBelowRef;
  for (const p of own) {
    const near = spec.peakNear(p.hz, TOLERANCE_CENTS);
    bestAny = Math.max(bestAny, near.db);
    if (near.peak && near.db > bestIn) {
      bestIn = near.db;
      if (clear(near.db)) measured = near.cents;
    }
    const wide = spec.peakNear(p.hz, OFF_PITCH_CENTS);
    if (
      off === null &&
      wide.peak &&
      Math.abs(wide.cents) > TOLERANCE_CENTS &&
      clear(wide.db) &&
      !overlaps(wide.hz, others)
    ) {
      off = wide.cents;
    }
  }
  const level = Number.isFinite(bestAny) ? bestAny - refDb : null;
  if (clear(bestIn)) return { state: 'heard', level, cents: measured };
  if (off !== null) return { state: 'off', level, cents: off };
  // Absent: no peak of its own that stands out of the noise, or far below the chord.
  if (bestIn < refDb - NOT_HEARD_BELOW_REF_DB || bestIn < noiseDb + NOT_HEARD_ABOVE_NOISE_DB)
    return { state: 'absent', level, cents: null };
  return { state: 'between', level, cents: null };
}

// ---------------------------------------------------------------- sounds like

/**
 * String by string, does the sound fit `candidate` better than `expected`? On each string
 * where the two differ: the candidate's note heard or the expected note absent is a vote
 * for it; the expected note heard or the candidate's note absent is a vote against. It wins
 * with at least one vote for and none against.
 */
function votesFor(
  spec: Spectrum,
  expected: ShapeSpec,
  candidate: ShapeSpec,
  levels: Levels,
): boolean {
  const e = soundingMidi(expected.frets);
  const c = soundingMidi(candidate.frets);
  const union = [...e, ...c].filter((m): m is number => m !== null);
  let votes = 0;
  for (let s = 0; s < 6; s++) {
    const em = e[s] ?? null;
    const cm = c[s] ?? null;
    if (em === cm) continue;
    const othersOf = (m: number) => {
      const out = [...union];
      out.splice(out.indexOf(m), 1);
      return out.filter((o) => o !== m);
    };
    const es = em === null ? null : evaluateNote(spec, em, othersOf(em), levels).state;
    // The other chord's note must be clearly there: pick noise and a string starting inside
    // the stretch spread a little energy everywhere.
    const cs =
      cm === null
        ? null
        : evaluateNote(spec, cm, othersOf(cm), levels, CANDIDATE_BELOW_REF_DB).state;
    const forIt = cs === 'heard' || es === 'absent';
    const against = es === 'heard' || cs === 'absent';
    if (against && !forIt) return false;
    if (forIt && !against) votes++;
  }
  return votes > 0;
}

/** The candidate the sound fits better than the expected chord, if any. */
function soundsLikeIn(
  spec: Spectrum,
  shapes: readonly ShapeSpec[],
  levels: Levels,
  driven: boolean,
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
    if (!votesFor(spec, expected, c, levels)) return;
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
  { sampleRate, floorDb, kind = 'usb-amp' }: AnalyseOptions,
): ChordAnalysis {
  const spec = new Spectrum(x, sampleRate, floorDb);
  const half = Math.floor(x.length / 2);
  const halves =
    half >= MIN_HALF_S * sampleRate
      ? [x.subarray(0, half), x.subarray(x.length - half)].map(
          (h) => new Spectrum(h, sampleRate, floorDb),
        )
      : [];
  const driven = spec.crestDb < DRIVEN_CREST_DB;

  const midi = soundingMidi(expected.frets);
  const expectedNotes = midi.filter((m): m is number => m !== null);
  const levels: Levels = { refDb: refOf(spec, expectedNotes), noiseDb: spec.noiseDb };

  const strings: StringState[] = [];
  const unsureWhy: (UnsureReason | null)[] = [];
  const stringLevels: (number | null)[] = [];
  const cents: (number | null)[] = [];

  for (let s = 0; s < 6; s++) {
    const m = midi[s];
    if (m === null || m === undefined) {
      // A muted string: does its open note ring (on partials of its own)?
      const ev = evaluateNote(spec, OPEN_MIDI[s]!, expectedNotes, levels, EXTRA_BELOW_REF_DB);
      const rang =
        ev.state === 'heard' &&
        ev.level !== null &&
        ev.level + levels.refDb >= levels.noiseDb + EXTRA_ABOVE_NOISE_DB;
      // Distortion makes partials everywhere: an extra string can't be told apart.
      strings.push(rang && !driven ? 'extra' : 'silent');
      unsureWhy.push(null);
      stringLevels.push(ev.level);
      cents.push(null);
      continue;
    }
    const others = midi.filter((o, t): o is number => o !== null && t !== s);
    const ev = evaluateNote(spec, m, others, levels);
    stringLevels.push(ev.level);
    cents.push(ev.cents);
    if (ev.state === 'heard') {
      strings.push('heard');
      unsureWhy.push(null);
    } else if (ev.state === 'none') {
      strings.push('unsure');
      unsureWhy.push('overlap');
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
  const shapes = comparable(expected, candidates);
  const like = soundsLikeIn(spec, shapes, levels, driven);
  const halfLike = halves.map((h) =>
    soundsLikeIn(h, shapes, { refDb: refOf(h, expectedNotes), noiseDb: h.noiseDb }, driven),
  );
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
    faultString = extras.reduce((a, b) =>
      (stringLevels[b] ?? -99) > (stringLevels[a] ?? -99) ? b : a,
    );
  } else if (stable) {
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
