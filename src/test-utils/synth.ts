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
