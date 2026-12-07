// Test helper: synthetic strummed guitar for the chord detection harness (Node only).
// Karplus-Strong per string (Jaffe & Smith's extensions: fractional delay by an all-pass,
// a decay set per string, a pick-position comb on the excitation), a strum spread across
// the strings, then an "input": amp over USB (clean, 16-bit), a webcam-like mic (weak
// fundamentals, hiss: spike 1), or a high-gain preset (tanh drive).
//
// Two variants, so the tests don't lean on one synth's strengths:
// - 'even' (default): bright excitation, a crisp pick click, string levels within ±3 dB;
// - 'rough' (M3 validation): a darker excitation, a weak dull pick, a pickup-position comb
//   on the output, and string levels scattered by about ±6 dB.
// asInput can add mains hum and room noise (pink, shaped by the mic) at a level below the
// take's peak.

export const OPEN_MIDI = [40, 45, 50, 55, 59, 64];

export type Frets = readonly (number | null)[];

export interface StrumSpec {
  /** Time of the first string (s). */
  atS: number;
  /** What the fretting hand holds: low E → high E, null = the string is not strummed. */
  frets: Frets;
  /** Strings that are strummed but damped by a finger (a dull thud, no note). */
  muted?: readonly number[];
  direction?: 'down' | 'up';
  /** Time between strings (ms). */
  spreadMs?: number;
  /** Peak-ish amplitude of one string. */
  amplitude?: number;
  /** A short noise burst at each string's attack (the pick). */
  pick?: boolean;
  /** Pitch offset per string (cents). */
  detuneCents?: readonly number[];
  seed?: number;
}

export type SynthVariant = 'even' | 'rough';

export type InputKind = 'amp' | 'mic' | 'driven';

/** Deterministic random numbers (so tests never flake). */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function midiToHz(m: number): number {
  return 440 * 2 ** ((m - 69) / 12);
}

/** One plucked string, Karplus-Strong, added into `out` from sample `start` to `stop`. */
function addString(
  out: Float32Array,
  sr: number,
  start: number,
  stop: number,
  hz: number,
  amplitude: number,
  random: () => number,
  pick: boolean,
  variant: SynthVariant,
): void {
  const rough = variant === 'rough';
  // Delay line with the two-point average (half a sample) and an all-pass for the fraction.
  const d = sr / hz - 0.5;
  const n = Math.floor(d - 0.1);
  const frac = d - n;
  const c = (1 - frac) / (1 + frac);
  const line = new Float64Array(n);
  // Excitation: smoothed noise with a pick-position comb (about 1/7 of the string).
  const beta = Math.max(
    1,
    Math.round(n * (rough ? 0.08 + 0.12 * random() : 0.13 + 0.04 * random())),
  );
  let lp = 0;
  const raw = new Float64Array(n);
  const smooth = rough ? 0.8 : 0.55;
  for (let i = 0; i < raw.length; i++) {
    lp = smooth * lp + (1 - smooth) * (random() * 2 - 1);
    raw[i] = lp;
  }
  let mean = 0;
  for (let i = 0; i < raw.length; i++) {
    line[i] = raw[i]! - (i >= beta ? raw[i - beta]! : 0);
    mean += line[i]!;
  }
  mean /= line.length;
  let peak = 1e-9;
  for (let i = 0; i < line.length; i++) {
    line[i] = line[i]! - mean;
    peak = Math.max(peak, Math.abs(line[i]!));
  }
  for (let i = 0; i < line.length; i++) line[i] = (line[i]! / peak) * amplitude;
  // Decay: thick strings ring longer (T60 about 6 s at E2, 3 s at E4).
  const t60 = Math.max(1.5, 6 - (hz - 82) / 80);
  const g = 10 ** (-3 / (hz * t60));
  let idx = 0;
  let prev = 0;
  let apX = 0;
  let apY = 0;
  const len = line.length;
  const end = Math.min(out.length, stop + Math.round(0.01 * sr));
  // 'rough': a pickup a little way along the string (a comb on the output).
  const pickup = new Float64Array(Math.max(1, Math.round((0.12 + 0.14 * random()) * len)));
  let pi = 0;
  for (let i = start; i < end; i++) {
    const y = line[idx]!;
    const next = line[(idx + 1) % len]!;
    // Loss and the two-point average, then the fractional all-pass.
    const avg = g * 0.5 * (y + next);
    const ap = c * avg + apX - c * apY;
    apX = avg;
    apY = ap;
    line[idx] = ap;
    idx = (idx + 1) % len;
    let v = prev * 0.2 + y * 0.8;
    prev = y;
    if (rough) {
      const delayed = pickup[pi]!;
      pickup[pi] = v;
      pi = (pi + 1) % pickup.length;
      v -= 0.5 * delayed;
    }
    if (i >= stop) v *= 1 - (i - stop) / (0.01 * sr); // re-struck or damped: fade out
    out[i] = out[i]! + v;
  }
  if (pick) {
    if (rough) addBurst(out, sr, start, amplitude * 0.15, 0.003, random, false);
    else addBurst(out, sr, start, amplitude * 0.6, 0.003, random, true);
  }
}

/** A short noise burst: a pick click (bright) or a damped string's thud (dull). */
function addBurst(
  out: Float32Array,
  sr: number,
  start: number,
  amplitude: number,
  tauS: number,
  random: () => number,
  bright: boolean,
): void {
  let lp = 0;
  let prev = 0;
  const n = Math.round(tauS * 6 * sr);
  for (let i = 0; i < n && start + i < out.length; i++) {
    const w = random() * 2 - 1;
    lp = bright ? w - prev : 0.9 * lp + 0.1 * w;
    prev = w;
    out[start + i] = out[start + i]! + amplitude * lp * Math.exp(-i / (tauS * sr));
  }
}

/** Renders strums into a buffer of `durationS` seconds (dry strings, before the input). */
export function renderStrums(
  durationS: number,
  sr: number,
  strums: readonly StrumSpec[],
  variant: SynthVariant = 'even',
): Float32Array {
  const out = new Float32Array(Math.round(durationS * sr));
  // Each string stops ringing when it is struck again.
  const strikes: { s: number; at: number; spec: StrumSpec; muted: boolean }[] = [];
  for (const spec of strums) {
    const order = spec.direction === 'up' ? [5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5];
    let k = 0;
    for (const s of order) {
      const played = spec.frets[s] !== null && spec.frets[s] !== undefined;
      const muted = spec.muted?.includes(s) ?? false;
      if (!played && !muted) continue;
      strikes.push({ s, at: spec.atS + (k++ * (spec.spreadMs ?? 12)) / 1000, spec, muted });
    }
  }
  strikes.sort((a, b) => a.at - b.at);
  strikes.forEach((st, i) => {
    const random = rng((st.spec.seed ?? 7) * 31 + st.s * 7 + i);
    const start = Math.round(st.at * sr);
    const scatter = variant === 'rough' ? 6 : 3;
    const amp = (st.spec.amplitude ?? 0.05) * 10 ** (((random() * 2 - 1) * scatter) / 20);
    if (st.muted) {
      addBurst(out, sr, start, amp * 0.5, 0.012, random, false);
      return;
    }
    const later = strikes.find((o, j) => j > i && o.s === st.s);
    const stop = later ? Math.round(later.at * sr) : out.length;
    const fret = st.spec.frets[st.s] ?? 0;
    const cents = st.spec.detuneCents?.[st.s] ?? 0;
    const hz = midiToHz(OPEN_MIDI[st.s]! + fret) * 2 ** (cents / 1200);
    addString(out, sr, start, stop, hz, amp, random, st.spec.pick ?? true, variant);
  });
  return out;
}

function highPass(x: Float32Array, sr: number, hz: number, order: 1 | 2): void {
  // Biquad (RBJ) high-pass, Q 0.707, or a one-pole for order 1.
  if (order === 1) {
    const a = Math.exp((-2 * Math.PI * hz) / sr);
    let px = 0;
    let py = 0;
    for (let i = 0; i < x.length; i++) {
      const y = a * (py + x[i]! - px);
      px = x[i]!;
      py = y;
      x[i] = y;
    }
    return;
  }
  const w = (2 * Math.PI * hz) / sr;
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const cw = Math.cos(w);
  const b0 = (1 + cw) / 2;
  const b1 = -(1 + cw);
  const b2 = b0;
  const a0 = 1 + alpha;
  const a1 = -2 * cw;
  const a2 = 1 - alpha;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    const y = (b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = v;
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
}

function addNoise(x: Float32Array, rmsDb: number, seed: number): void {
  const random = rng(seed);
  const a = 10 ** (rmsDb / 20) * Math.sqrt(3);
  for (let i = 0; i < x.length; i++) x[i] = x[i]! + a * (random() * 2 - 1);
}

function scaleTo(x: Float32Array, peakDb: number): void {
  let peak = 1e-12;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const g = 10 ** (peakDb / 20) / peak;
  for (let i = 0; i < x.length; i++) x[i] = x[i]! * g;
}

export interface InputOptions {
  seed?: number;
  /** Mains hum (fundamental and harmonics, as the validator's probe), its RMS this far below the peak (dB). */
  humBelowPeakDb?: number;
  humHz?: 50 | 60;
  /** Room noise (pink), this far below the dry peak, before the input's filters (dB). */
  pinkBelowPeakDb?: number;
}

/** Adds pink-ish noise (white plus a leaky integrator) at an RMS relative to the peak. */
function addPink(x: Float32Array, belowPeakDb: number, seed: number): void {
  const random = rng(seed * 13 + 5);
  const noise = new Float64Array(x.length);
  let p = 0;
  let sum = 0;
  for (let i = 0; i < x.length; i++) {
    let u = 0;
    for (let k = 0; k < 6; k++) u += random();
    const w = (u - 3) / Math.SQRT1_2;
    p = 0.97 * p + 0.12 * w;
    noise[i] = 0.6 * w + p;
    sum += noise[i]! ** 2;
  }
  let peak = 1e-12;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const g = (peak * 10 ** (-belowPeakDb / 20)) / Math.sqrt(sum / x.length);
  for (let i = 0; i < x.length; i++) x[i] = x[i]! + g * noise[i]!;
}

function addHum(x: Float32Array, sr: number, belowPeakDb: number, hz: number): void {
  let peak = 1e-12;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const a = peak * 10 ** (-belowPeakDb / 20) * Math.SQRT2;
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    x[i] =
      x[i]! +
      a *
        (Math.sin(2 * Math.PI * hz * t) +
          0.5 * Math.sin(2 * Math.PI * 2 * hz * t + 1) +
          0.35 * Math.sin(2 * Math.PI * 3 * hz * t + 2) +
          0.2 * Math.sin(2 * Math.PI * 5 * hz * t));
  }
}

/**
 * The dry strings as an input hears them:
 * - amp: USB from a clean preset, peaks near -20 dB, 16-bit, a little hiss (-88 dB);
 * - mic: a webcam mic (spike 1): weak fundamentals on the thick strings (12 dB/oct below
 *   about 180 Hz), hiss at -62 dB;
 * - driven: a high-gain preset (tanh drive, 30x), peaks near -10 dB.
 * Hum and room noise are optional (InputOptions).
 */
export function asInput(
  dry: Float32Array,
  sr: number,
  kind: InputKind,
  options: number | InputOptions = 99,
): Float32Array {
  const o: InputOptions = typeof options === 'number' ? { seed: options } : options;
  const seed = o.seed ?? 99;
  const x = Float32Array.from(dry);
  if (o.pinkBelowPeakDb !== undefined) addPink(x, o.pinkBelowPeakDb, seed);
  if (kind === 'amp') {
    highPass(x, sr, 70, 1);
    scaleTo(x, -20);
    if (o.humBelowPeakDb !== undefined) addHum(x, sr, o.humBelowPeakDb, o.humHz ?? 50);
    addNoise(x, -88, seed);
    for (let i = 0; i < x.length; i++) x[i] = Math.round(x[i]! * 32767) / 32767;
  } else if (kind === 'mic') {
    highPass(x, sr, 180, 2);
    scaleTo(x, -22);
    if (o.humBelowPeakDb !== undefined) addHum(x, sr, o.humBelowPeakDb, o.humHz ?? 50);
    addNoise(x, -62, seed);
  } else {
    highPass(x, sr, 70, 1);
    scaleTo(x, -20);
    for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i]! * 30 * 10);
    scaleTo(x, -10);
    addNoise(x, -80, seed);
  }
  return x;
}
