// Sharp attacks (plucks, strums, clicks), found while the audio streams in.
// Adapted from detectOnsets() in spikes/03-clock/public/analysis.js:
// - the signal's energy in 1 ms blocks
// - an onset is where the energy of the next 10 ms is well above the energy of the
//   35 ms before it, and well above the noise floor. Spike 3 compared single 1 ms peaks;
//   on a ringing low string those swing by 10 dB within one cycle, so a held note looked
//   like a string of onsets (seen on the spike 1 recordings). Averaging over a few cycles
//   keeps a held note quiet and still catches the slow rise of a pluck heard by a mic.
// - its time is refined, as in spike 3, to the first sample above a quarter of the
//   attack's peak
// Each onset carries its exact frame number on the capture clock.

import { RunningFloor } from './level';
import { toDb } from './stats';

export interface Onset {
  /** Frame on the capture AudioContext clock (seconds = frame / sampleRate). */
  frame: number;
  /** Peak of the attack (first 30 ms), dBFS. */
  peakDb: number;
}

export interface OnsetOptions {
  /** How far above the noise floor the attack's energy must reach. */
  aboveFloorDb?: number;
  /** How far the next 10 ms must rise above the 35 ms before. */
  riseDb?: number;
  /** No second onset within this time. */
  refractoryMs?: number;
}

const AHEAD = 10; // ms of attack energy
const BEFORE_FROM = 40; // ms: the "before" window is 40 to 6 ms back
const BEFORE_TO = 6;
const PEAK_AHEAD = 30; // ms searched for the attack's peak
const RING = 1 << 14; // samples kept (about 340 ms at 48 kHz)
const ENV_RING = 1 << 12; // 1 ms energies kept (about 4 s)

export class OnsetDetector {
  private readonly h: number;
  private readonly aboveFloorDb: number;
  private readonly riseDb: number;
  private readonly refractoryMs: number;
  private readonly ring = new Float32Array(RING);
  /** Mean square of each 1 ms block. */
  private readonly power = new Float64Array(ENV_RING);
  /** 20th percentile of the 1 ms levels over the last 5 s (as in spike 3). */
  private readonly floor = new RunningFloor(5000, 0.2, 100);
  private origin: number | null = null;
  private written = 0; // samples written since origin
  private envCount = 0;
  private blockSum = 0;
  private blockN = 0;
  private nextCandidate = BEFORE_FROM;
  private last = -Infinity;

  constructor(
    sampleRate: number,
    { aboveFloorDb = 12, riseDb = 6, refractoryMs = 120 }: OnsetOptions = {},
  ) {
    this.h = Math.max(1, Math.round(sampleRate / 1000));
    this.aboveFloorDb = aboveFloorDb;
    this.riseDb = riseDb;
    this.refractoryMs = refractoryMs;
  }

  /** The current noise floor of the 1 ms levels (NaN at first). */
  get floorDb(): number {
    return this.floor.db;
  }

  /** Feed consecutive samples; `startFrame` is the frame of x[0]. Returns new onsets. */
  push(x: ArrayLike<number>, startFrame: number): Onset[] {
    if (this.origin === null) this.origin = startFrame;
    const out: Onset[] = [];
    for (let i = 0; i < x.length; i++) {
      const v = x[i]!;
      this.ring[this.written & (RING - 1)] = v;
      this.written++;
      this.blockSum += v * v;
      if (++this.blockN === this.h) {
        const p = this.blockSum / this.h;
        this.power[this.envCount & (ENV_RING - 1)] = p;
        this.envCount++;
        this.floor.push(10 * Math.log10(p + 1e-24));
        this.blockSum = 0;
        this.blockN = 0;
        while (this.nextCandidate + PEAK_AHEAD < this.envCount) {
          const onset = this.evaluate(this.nextCandidate++);
          if (onset) out.push(onset);
        }
      }
    }
    return out;
  }

  private meanDb(from: number, to: number): number {
    let sum = 0;
    for (let j = from; j < to; j++) sum += this.power[j & (ENV_RING - 1)]!;
    return 10 * Math.log10(sum / (to - from) + 1e-24);
  }

  private sample(s: number): number {
    return this.ring[s & (RING - 1)]!;
  }

  private evaluate(i: number): Onset | null {
    if (i - this.last < this.refractoryMs) return null;
    const ahead = this.meanDb(i, i + AHEAD);
    if (ahead < this.floor.db + this.aboveFloorDb) return null;
    if (ahead - this.meanDb(i - BEFORE_FROM, i - BEFORE_TO) < this.riseDb) return null;
    const h = this.h;
    const from = Math.max(0, (i - 2) * h);
    const to = (i + PEAK_AHEAD) * h;
    let peak = 0;
    for (let s = from; s < to; s++) peak = Math.max(peak, Math.abs(this.sample(s)));
    const threshold = peak * 0.25;
    let s = from;
    while (s < to && Math.abs(this.sample(s)) < threshold) s++;
    this.last = i;
    return { frame: this.origin! + s, peakDb: toDb(peak) };
  }
}
