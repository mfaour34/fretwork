// Mains hum (validation round 1, and the M2 carry-forward "plucks near a loud hum"): a hum
// repeats exactly every 20 ms (50 Hz family) or 16.7 ms (60 Hz); a guitar note near a hum
// harmonic does not. Checked four times a second on the raw input; once heard, the hum is
// remembered for half a minute, since strums on top of it hide the repetition.
// The Detector uses it to cancel the hum before onset detection, and the chord tracker to
// mask the hum's harmonics. Pure.

/** Normalised autocorrelation at the mains period above this is a hum (as M2's onsets.ts). */
const HUM_CORRELATION = 0.95;
const WINDOW = 4096;
const CHECK_S = 0.25;
/** For the first second, every 50 ms: strumming may start at once (validation round 2). */
const FIRST_CHECK_S = 0.05;
const REMEMBER_S = 30;
/**
 * The correlation is taken on the input averaged over this long (s), a low-pass near
 * 6 kHz: round 2 found that a mic's hiss (12 dB under a hum) pulled the raw correlation
 * down to about 0.82, so the hum went unnoticed. Averaging keeps the hum and its low
 * harmonics and drops most of the hiss (0.98 then); strummed chords stay below 0.3.
 */
const SMOOTH_S = 1 / 6000;

/**
 * Normalised autocorrelation at the mains periods (50 and 60 Hz) over the `n` samples
 * before `end`, of the input smoothed over SMOOTH_S. Returns the mains frequency whose
 * correlation is at least HUM_CORRELATION, or null. `sample(i)` reads sample i.
 */
export function mainsHum(
  sample: (i: number) => number,
  end: number,
  n: number,
  sampleRate: number,
): 50 | 60 | null {
  const box = Math.max(1, Math.round(SMOOTH_S * sampleRate));
  for (const mains of [50, 60] as const) {
    const lag = Math.round(sampleRate / mains);
    if (end - n - lag - box < 0) continue;
    // Running sums of the last `box` samples at i and at i - lag.
    let sa = 0;
    let sb = 0;
    for (let k = 0; k < box; k++) {
      sa += sample(end - n - k);
      sb += sample(end - n - lag - k);
    }
    let xy = 0;
    let xx = 0;
    let yy = 0;
    for (let i = end - n + 1; i <= end; i++) {
      sa += sample(i) - sample(i - box);
      sb += sample(i - lag) - sample(i - lag - box);
      xy += sa * sb;
      xx += sa * sa;
      yy += sb * sb;
    }
    if (xx > 1e-14 * box * box && xy / Math.sqrt(xx * yy + 1e-30) >= HUM_CORRELATION) return mains;
  }
  return null;
}

export class HumWatch {
  private readonly sampleRate: number;
  private readonly ring: Float32Array;
  private written = 0;
  private sinceCheck = 0;
  private found: { hz: number; at: number } | null = null;

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    this.ring = new Float32Array(8192);
  }

  /** The mains frequency (50 or 60), or null. */
  get hz(): number | null {
    return this.found?.hz ?? null;
  }

  push(x: ArrayLike<number>): void {
    const n = this.ring.length;
    for (let i = 0; i < x.length; i++) {
      this.ring[this.written % n] = x[i]!;
      this.written++;
      const every = this.written < this.sampleRate ? FIRST_CHECK_S : CHECK_S;
      if (++this.sinceCheck >= every * this.sampleRate) {
        this.sinceCheck = 0;
        this.check();
      }
    }
  }

  private check(): void {
    const n = this.ring.length;
    if (this.written < WINDOW + this.sampleRate / 50 + 64) return;
    const mains = mainsHum((i) => this.ring[i % n]!, this.written - 1, WINDOW, this.sampleRate);
    if (mains) {
      this.found = { hz: mains, at: this.written };
      return;
    }
    if (this.found && this.written - this.found.at > REMEMBER_S * this.sampleRate)
      this.found = null;
  }
}

/**
 * Cancels a hum and all its harmonics: y[n] = x[n] - x[n - P], P = one hum period. Used
 * only for finding onsets (it colours the guitar's sound).
 */
export class HumComb {
  private readonly hist: Float32Array;
  private i = 0;

  constructor(period: number) {
    this.hist = new Float32Array(Math.max(1, period));
  }

  run(x: ArrayLike<number>): Float32Array {
    const out = new Float32Array(x.length);
    for (let k = 0; k < x.length; k++) {
      const v = x[k]!;
      out[k] = v - this.hist[this.i]!;
      this.hist[this.i] = v;
      this.i = (this.i + 1) % this.hist.length;
    }
    return out;
  }
}
