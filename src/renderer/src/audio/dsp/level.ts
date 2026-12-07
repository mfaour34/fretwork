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

/** After an attack, the floor learns nothing for this long... */
export const FLOOR_HOLD_S = 1.5;
/** ...and after that only from levels this close to the floor (dB)... */
export const FLOOR_NEAR_DB = 10;
/** ...unless there has been no attack for this long: then anything is background. */
export const FLOOR_LONG_QUIET_S = 6;
/** The floor rises at most this fast (dB/s) once something has been played... */
export const FLOOR_RISE_DB_PER_S = 1;
/** ...and this fast before the first attack, to learn a mic's hiss within a few seconds. */
export const FLOOR_FIRST_RISE_DB_PER_S = 10;
/** The first levels this long give the starting floor. */
export const FLOOR_INIT_S = 0.25;

/**
 * The noise floor: a low percentile of recent levels, learned only while nobody plays.
 *
 * M2 validation found that a floor which simply waits 1.5 s after each attack learns the
 * ringing of a chord that is left to ring, and once it sits at the chord's level, new
 * strums no longer stand out. So:
 * - it starts from the first FLOOR_INIT_S of sound, unless that was already the guitar
 *   (an attack, or a tonal spectrum: the input opened while strings ring); then it starts
 *   at MIN_FLOOR_DB, a conservative guess;
 * - after an attack, it learns only from levels near the floor as it was, i.e. once the
 *   strings have died down, or from anything after FLOOR_LONG_QUIET_S without an attack
 *   (a fan or hum that comes on);
 * - it falls at once, but rises slowly (FLOOR_RISE_DB_PER_S), faster only before the first
 *   attack.
 */
export class NoiseFloor {
  private readonly levels: Float64Array;
  private count = 0;
  private next = 0;
  private sinceUpdate = 0;
  private value = MIN_FLOOR_DB;
  private lastPush: number | null = null;
  /** Learning time since the last update (s): time with nobody playing. */
  private learnedS = 0;
  private lastAttack = -Infinity;
  private attacked = false;
  private startTime: number | null = null;
  private initialised = false;
  private soundAtStart = false;

  /**
   * @param windowSize levels kept for the percentile
   * @param fraction the percentile (0.05 = 5th)
   * @param updateEvery recompute after this many pushes
   */
  constructor(
    windowSize: number,
    private readonly fraction = 0.1,
    private readonly updateEvery = 8,
  ) {
    this.levels = new Float64Array(Math.max(8, Math.round(windowSize)));
  }

  /** The input opened on a tonal sound (strings ringing): don't learn from the start. */
  markSoundAtStart(): void {
    this.soundAtStart = true;
  }

  /** An attack (onset) at `timeS`. */
  noteAttack(timeS: number): void {
    this.lastAttack = Math.max(this.lastAttack, timeS);
    this.attacked = true;
  }

  /** One level (dBFS) at `timeS`; it is used only if nobody seems to be playing. */
  push(db: number, timeS: number): void {
    if (this.startTime === null) this.startTime = timeS;
    if (!this.initialised) {
      this.store(db);
      if (timeS - this.startTime < FLOOR_INIT_S) return;
      this.initialised = true;
      if (this.attacked || this.soundAtStart) {
        // Opened mid-note: what we heard was the guitar, not the room.
        this.attacked = true;
        this.count = 0;
        this.next = 0;
        this.value = MIN_FLOOR_DB;
      } else {
        this.value = Math.max(
          MIN_FLOOR_DB,
          percentile(this.levels.subarray(0, this.count), this.fraction),
        );
      }
      this.lastPush = timeS;
      return;
    }
    const since = timeS - this.lastAttack;
    const quiet =
      !this.attacked ||
      since > FLOOR_LONG_QUIET_S ||
      (since > FLOOR_HOLD_S && db <= this.value + FLOOR_NEAR_DB);
    if (!quiet) return;
    // Only time spent learning counts towards the rise (gaps while someone plays don't).
    if (this.lastPush !== null) this.learnedS += Math.min(0.2, Math.max(0, timeS - this.lastPush));
    this.lastPush = timeS;
    this.store(db);
    // Sorting a few hundred numbers is cheap, but there is no need to do it every time.
    if (++this.sinceUpdate < this.updateEvery) return;
    this.sinceUpdate = 0;
    const target = Math.max(
      MIN_FLOOR_DB,
      percentile(this.levels.subarray(0, this.count), this.fraction),
    );
    const dt = this.learnedS;
    this.learnedS = 0;
    const rate = this.attacked ? FLOOR_RISE_DB_PER_S : FLOOR_FIRST_RISE_DB_PER_S;
    this.value = target <= this.value ? target : Math.min(target, this.value + rate * dt);
  }

  private store(db: number): void {
    this.levels[this.next] = db;
    this.next = (this.next + 1) % this.levels.length;
    this.count = Math.min(this.count + 1, this.levels.length);
  }

  /** The floor, dBFS (MIN_FLOOR_DB until it has learned something). */
  get db(): number {
    return this.value;
  }
}
