// Small numeric helpers shared by the analysis code. Pure: no DOM, no Web Audio.

/** Amplitude (0..1) to dBFS. Silence maps to a very low number, never -Infinity. */
export function toDb(amplitude: number): number {
  return 20 * Math.log10(Math.abs(amplitude) + 1e-12);
}

/** dBFS to amplitude. */
export function fromDb(db: number): number {
  return 10 ** (db / 20);
}

export function mean(values: readonly number[]): number {
  if (!values.length) return NaN;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

/** Sample standard deviation (n - 1). */
export function sd(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  let sum = 0;
  for (const v of values) sum += (v - m) ** 2;
  return Math.sqrt(sum / (values.length - 1));
}

export function median(values: readonly number[]): number {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** A spread estimate that ignores a few wild values: 1.4826 × the median absolute deviation. */
export function robustSd(values: readonly number[]): number {
  const m = median(values);
  return 1.4826 * median(values.map((v) => Math.abs(v - m)));
}

/** The p-th fraction (0..1) of the values, nearest rank. */
export function percentile(values: ArrayLike<number>, p: number): number {
  if (!values.length) return NaN;
  const s = Float64Array.from(values).sort();
  const i = Math.min(s.length - 1, Math.max(0, Math.floor(p * s.length)));
  return s[i]!;
}

/** Energy at one frequency (Goertzel, Hann window), in dB. */
export function goertzelDb(x: ArrayLike<number>, sampleRate: number, hz: number): number {
  const n = x.length;
  const k = 2 * Math.cos((2 * Math.PI * hz) / sampleRate);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    const s = x[i]! * w + k * s1 - s2;
    s2 = s1;
    s1 = s;
  }
  const power = (s1 * s1 + s2 * s2 - k * s1 * s2) / (n * n);
  return 10 * Math.log10(Math.max(power, 0) + 1e-20);
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Frequency to the nearest MIDI note and the distance from it in cents. */
export function hzToNote(hz: number): { midi: number; cents: number; name: string } {
  const exact = 69 + 12 * Math.log2(hz / 440);
  const midi = Math.round(exact);
  const name = `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
  return { midi, cents: (exact - midi) * 100, name };
}

export function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}
