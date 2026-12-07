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
const REMEMBER_S = 30;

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
      if (++this.sinceCheck >= CHECK_S * this.sampleRate) {
        this.sinceCheck = 0;
        this.check();
      }
    }
  }

  private check(): void {
    const n = this.ring.length;
    if (this.written < WINDOW + this.sampleRate / 50) return;
    for (const mains of [50, 60]) {
      const lag = Math.round(this.sampleRate / mains);
      let xy = 0;
      let xx = 0;
      let yy = 0;
      for (let i = this.written - WINDOW; i < this.written; i++) {
        const a = this.ring[i % n]!;
        const b = this.ring[(i - lag) % n]!;
        xy += a * b;
        xx += a * a;
        yy += b * b;
      }
      if (xx > 1e-14 && xy / Math.sqrt(xx * yy + 1e-30) >= HUM_CORRELATION) {
        this.found = { hz: mains, at: this.written };
        return;
      }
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
