// Level, noise floor and clipping, one hop (512 samples, about 10.7 ms at 48 kHz) at a time.

import { percentile, toDb } from './stats';

/** A sample at or above this is treated as clipped (16-bit full scale is 0.99997). */
export const CLIP_LEVEL = 0.999;

export interface HopLevel {
  /** Highest sample in the hop, dBFS. */
  peakDb: number;
  /** RMS of the hop, dBFS. */
  rmsDb: number;
  /** Samples at full scale. */
  clipped: number;
}

export function measureHop(hop: ArrayLike<number>): HopLevel {
  let peak = 0;
  let sum = 0;
  let clipped = 0;
  for (let i = 0; i < hop.length; i++) {
    const v = hop[i]!;
    const a = v < 0 ? -v : v;
    if (a > peak) peak = a;
    if (a >= CLIP_LEVEL) clipped++;
    sum += v * v;
  }
  return { peakDb: toDb(peak), rmsDb: toDb(Math.sqrt(sum / Math.max(1, hop.length))), clipped };
}

/** The noise floor never counts as lower than this (digital silence would be -inf). */
export const MIN_FLOOR_DB = -100;

/** After an attack, levels are kept out of the noise floor for this long. */
export const FLOOR_HOLD_S = 1.5;

/**
 * A low percentile over a sliding window of levels: the noise floor. Callers push only
 * levels from moments when nobody is playing (FLOOR_HOLD_S after the last attack), so
 * minutes of continuous strumming over ringing strings don't raise it, while a fan or hum
 * that stays on is still learned. Never below MIN_FLOOR_DB.
 */
export class RunningFloor {
  private readonly levels: Float64Array;
  private count = 0;
  private next = 0;
  private sinceUpdate = 0;
  private value = NaN;

  constructor(
    windowSize: number,
    private readonly fraction = 0.1,
    private readonly updateEvery = 8,
  ) {
    this.levels = new Float64Array(Math.max(8, Math.round(windowSize)));
  }

  push(db: number): void {
    this.levels[this.next] = db;
    this.next = (this.next + 1) % this.levels.length;
    this.count = Math.min(this.count + 1, this.levels.length);
    // Sorting a few hundred numbers is cheap, but there is no need to do it every time.
    if (++this.sinceUpdate >= this.updateEvery || Number.isNaN(this.value)) {
      this.sinceUpdate = 0;
      this.value = percentile(this.levels.subarray(0, this.count), this.fraction);
    }
  }

  /** NaN until the first value; never below MIN_FLOOR_DB. */
  get db(): number {
    return Number.isNaN(this.value) ? NaN : Math.max(MIN_FLOOR_DB, this.value);
  }
}
