// Test helper: synthetic guitar-like signals (Node only, never used by the app).

/** Harmonic levels in dB, fundamental first. Like spike 1's clean low E: the 2nd and 3rd are louder. */
export const LOW_E_HARMONICS_DB = [-9, -6, 0, -5, -16, -18];

export interface PluckOptions {
  hz: number;
  /** Peak amplitude of the sum, roughly. */
  amplitude?: number;
  /** Decay time constant, seconds. */
  decayS?: number;
  harmonicsDb?: readonly number[];
}

/** Adds a plucked note starting at `atS` (seconds) into `out`. */
export function addPluck(
  out: Float32Array,
  sampleRate: number,
  atS: number,
  { hz, amplitude = 0.05, decayS = 0.4, harmonicsDb = LOW_E_HARMONICS_DB }: PluckOptions,
): void {
  const start = Math.round(atS * sampleRate);
  const gains = harmonicsDb.map((db) => 10 ** (db / 20));
  const norm = gains.reduce((s, g) => s + g, 0);
  for (let i = start; i < out.length; i++) {
    const t = (i - start) / sampleRate;
    const env = Math.exp(-t / decayS);
    if (env < 1e-4) break;
    let v = 0;
    for (let h = 0; h < gains.length; h++)
      v += gains[h]! * Math.cos(2 * Math.PI * hz * (h + 1) * t);
    out[i] = out[i]! + (amplitude * env * v) / norm;
  }
}

/** Deterministic noise (so tests never flake), uniform in ±amplitude. */
export function addNoise(out: Float32Array, amplitude: number, seed = 1): void {
  let s = seed >>> 0;
  for (let i = 0; i < out.length; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out[i] = out[i]! + amplitude * ((s / 2 ** 32) * 2 - 1);
  }
}

/** One frame of a steady tone with the given harmonics (for pitch tests). */
export function tone(
  length: number,
  sampleRate: number,
  hz: number,
  harmonicsDb: readonly (number | null)[],
  amplitude = 0.2,
): Float32Array {
  const out = new Float32Array(length);
  harmonicsDb.forEach((db, h) => {
    if (db === null) return;
    const g = amplitude * 10 ** (db / 20);
    for (let i = 0; i < length; i++)
      out[i] = out[i]! + g * Math.sin(2 * Math.PI * hz * (h + 1) * (i / sampleRate) + h);
  });
  return out;
}

export interface NoteOptions {
  /** Decay time constant, seconds. */
  tau?: number;
  /** Vibrato depth (±cents) and rate. */
  vibCents?: number;
  vibHz?: number;
  /** Tremolo depth (±dB), at the vibrato rate. */
  tremDb?: number;
  /** A palm stop this long after the start: the level drops by stopDropDb, then fades. */
  stopS?: number;
  stopDropDb?: number;
  residualTau?: number;
  /** A pick click: a burst of noise this long (ms) at the start. */
  pickMs?: number;
  harmonicsDb?: readonly number[];
}

/**
 * A plucked string with optional vibrato, tremolo and a palm stop, added into `out`
 * (from the M2 validation probes).
 */
export function addNote(
  out: Float32Array,
  sampleRate: number,
  atS: number,
  hz: number,
  amplitude: number,
  {
    tau = 1.5,
    vibCents = 0,
    vibHz = 5.5,
    tremDb = 0,
    stopS = Infinity,
    stopDropDb = 13,
    residualTau = 3,
    harmonicsDb = LOW_E_HARMONICS_DB,
    pickMs = 0,
  }: NoteOptions = {},
): void {
  let seed = Math.round(atS * 1000) + 7;
  const gains = harmonicsDb.map((d) => 10 ** (d / 20));
  const norm = gains.reduce((a, b) => a + b, 0);
  const phase = new Float64Array(gains.length);
  const drop = 10 ** (-stopDropDb / 20);
  for (let i = Math.round(atS * sampleRate); i < out.length; i++) {
    const t = i / sampleRate - atS;
    let env = Math.exp(-t / tau);
    if (t > stopS) env = Math.exp(-stopS / tau) * drop * Math.exp(-(t - stopS) / residualTau);
    else if (t > stopS - 0.02) env *= 1 - (1 - drop) * ((t - (stopS - 0.02)) / 0.02);
    if (env < 1e-5) break;
    const f = hz * 2 ** ((vibCents / 1200) * Math.sin(2 * Math.PI * vibHz * t));
    const trem = 10 ** ((tremDb * Math.sin(2 * Math.PI * vibHz * t)) / 20);
    let v = 0;
    for (let h = 0; h < gains.length; h++) {
      phase[h] = phase[h]! + (2 * Math.PI * f * (h + 1)) / sampleRate;
      v += gains[h]! * Math.sin(phase[h]!);
    }
    let pick = 0;
    if (pickMs > 0 && t >= 0 && t < pickMs / 1000) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      pick = amplitude * 0.5 * ((seed / 2 ** 32) * 2 - 1) * (1 - t / (pickMs / 1000));
    }
    out[i] = out[i]! + (amplitude * env * trem * v) / norm + pick;
  }
}

/** Rounds to 16-bit steps, as the amp's USB input delivers. */
export function quantise16(out: Float32Array): void {
  for (let i = 0; i < out.length; i++) out[i] = Math.round(out[i]! * 32767) / 32767;
}

/** Noise at a given RMS level (dBFS), deterministic. */
export function addNoiseDb(out: Float32Array, rmsDb: number, seed = 12345): void {
  addNoise(out, 10 ** (rmsDb / 20) * Math.sqrt(3), seed);
}
