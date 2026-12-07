// Sharp, short sounds: the calibration clicks as a microphone hears them from the speakers
// (loopback calibration). The onset detector ignores sounds that die away within 100 ms,
// so clicks need their own detector: a jump of 15 dB in 1 ms energy within a few ms.

import { percentile } from './stats';

const RING = 1 << 14; // samples kept (about 340 ms at 48 kHz)
const ENV_RING = 1 << 12; // 1 ms energies kept
const FLOOR_MS = 2000; // the background level is the 20th percentile of the last 2 s
const JUMP_DB = 15;
const ABOVE_FLOOR_DB = 20;
const REFRACTORY_MS = 200;

export class TransientDetector {
  private readonly h: number;
  private readonly ring = new Float32Array(RING);
  private readonly power = new Float64Array(ENV_RING);
  private origin: number | null = null;
  private written = 0;
  private envCount = 0;
  private blockSum = 0;
  private blockN = 0;
  private next = 30;
  private last = -Infinity;
  private floorDb = -Infinity;

  constructor(sampleRate: number) {
    this.h = Math.max(1, Math.round(sampleRate / 1000));
  }

  private db(from: number, to: number): number {
    let sum = 0;
    for (let j = from; j < to; j++) sum += this.power[j & (ENV_RING - 1)]!;
    return 10 * Math.log10(sum / (to - from) + 1e-24);
  }

  /** Feed consecutive samples; returns the frames of new transients. */
  push(x: ArrayLike<number>, startFrame: number): number[] {
    if (this.origin === null) this.origin = startFrame;
    const out: number[] = [];
    for (let i = 0; i < x.length; i++) {
      const v = x[i]!;
      this.ring[this.written & (RING - 1)] = v;
      this.written++;
      this.blockSum += v * v;
      if (++this.blockN < this.h) continue;
      this.power[this.envCount & (ENV_RING - 1)] = this.blockSum / this.h;
      this.envCount++;
      this.blockSum = 0;
      this.blockN = 0;
      if (this.envCount % 100 === 0) {
        const n = Math.min(this.envCount, FLOOR_MS);
        const levels = new Float64Array(n);
        for (let j = 0; j < n; j++) {
          levels[j] =
            10 * Math.log10(this.power[(this.envCount - 1 - j) & (ENV_RING - 1)]! + 1e-24);
        }
        this.floorDb = percentile(levels, 0.2);
      }
      while (this.next + 4 <= this.envCount) {
        const j = this.next++;
        if (j - this.last < REFRACTORY_MS) continue;
        const now = this.db(j, j + 3);
        if (now < this.floorDb + ABOVE_FLOOR_DB) continue;
        if (now - this.db(j - 25, j - 5) < JUMP_DB) continue;
        this.last = j;
        // The first sample above a quarter of the click's early peak.
        const from = (j - 2) * this.h;
        let peak = 0;
        for (let s = from; s < (j + 4) * this.h; s++)
          peak = Math.max(peak, Math.abs(this.sample(s)));
        let s = from;
        while (s < (j + 4) * this.h && Math.abs(this.sample(s)) < 0.25 * peak) s++;
        out.push(this.origin + s);
      }
    }
    return out;
  }

  private sample(s: number): number {
    return this.ring[s & (RING - 1)]!;
  }
}
