// What happens after the player stops the strings with a palm: a reverb or delay tail?
// Based on spikes/01-capture/test/stop-tails.mjs, which found the palm stops in the
// recordings and printed the level after each one.
//
// What the spike recordings show (thickest string, palm stops):
// - Clean preset: the level drops 12-14 dB at once to what is left of the string, then
//   stays there: about 0-3 dB lower 400 ms after the stop than 100 ms after it.
// - Reverb preset: the level drops about 11 dB, then keeps fading: 6-9 dB lower at 400 ms
//   than at 100 ms. That fade is the effect's tail.
// So the measure is "how much it keeps fading between 100 and 400 ms after a stop".

import { median, mean } from './stats';

export interface StopTail {
  /** Frame where the level first fell 6 dB below the note (the stop). */
  frame: number;
  /** The note's level before the stop (median hop RMS, dBFS). */
  noteDb: number;
  /** How far below the note the level is 75-175 ms after the stop. */
  dropAt100Db: number;
  /** How far below the note the level is 350-450 ms after the stop. */
  dropAt400Db: number;
  /** dropAt400Db - dropAt100Db: how much the tail keeps fading. */
  fadeDb: number;
}

/** Above this median fade the preset counts as reverb-heavy. */
export const REVERB_FADE_DB = 4.5;
/** Stops needed before saying anything. */
export const MIN_STOPS = 2;

export type ReverbVerdict = 'heavy' | 'ok' | 'unknown';

export function reverbVerdict(tails: readonly StopTail[]): ReverbVerdict {
  if (tails.length < MIN_STOPS) return 'unknown';
  return median(tails.map((t) => t.fadeDb)) >= REVERB_FADE_DB ? 'heavy' : 'ok';
}

interface Pending {
  /** Hop index of the stop. */
  n: number;
  noteDb: number;
  sharp: boolean;
}

const HISTORY = 256; // hops kept (about 2.7 s at 48 kHz)

/**
 * Feed it one hop level at a time (hop RMS in dBFS, with the hop's first frame).
 * A stop is a sharp fall from a steady note: 6 dB below the note, then 10 dB below
 * within 80 ms. The tail is measured if no new note starts in the next 450 ms.
 */
export class StopTailDetector {
  private readonly levels = new Float64Array(HISTORY);
  private readonly frames = new Float64Array(HISTORY);
  private count = 0;
  private pending: Pending | null = null;
  private quietUntil = -1;
  private readonly hops: (ms: number) => number;

  constructor(hopMs: number) {
    this.hops = (ms) => Math.round(ms / hopMs);
  }

  private at(i: number): number {
    return this.levels[i % HISTORY]!;
  }

  private range(fromMs: number, toMs: number, base: number): number[] {
    const out: number[] = [];
    for (let i = base + this.hops(fromMs); i <= base + this.hops(toMs); i++) out.push(this.at(i));
    return out;
  }

  /** Returns a tail when one has just been measured. */
  push(rmsDb: number, frame: number, floorDb: number): StopTail | null {
    const m = this.count++;
    this.levels[m % HISTORY] = rmsDb;
    this.frames[m % HISTORY] = frame;

    const p = this.pending;
    if (p) {
      if (!p.sharp) {
        if (rmsDb < p.noteDb - 10) p.sharp = true;
        else if (m - p.n > this.hops(80)) {
          // A slow fade, not a stop.
          this.pending = null;
          this.quietUntil = m;
        }
      }
      if (this.pending && rmsDb > p.noteDb - 3) this.pending = null; // a new note
      if (this.pending && m >= p.n + this.hops(450)) {
        this.pending = null;
        const dropAt100Db = p.noteDb - mean(this.range(75, 175, p.n));
        const dropAt400Db = p.noteDb - mean(this.range(350, 450, p.n));
        return {
          frame: this.frames[p.n % HISTORY]!,
          noteDb: p.noteDb,
          dropAt100Db,
          dropAt400Db,
          fadeDb: dropAt400Db - dropAt100Db,
        };
      }
      return null;
    }

    if (m < this.quietUntil || m < this.hops(150)) return null;
    // The note before: 150 to 30 ms ago, steady, and well above the floor.
    const before = this.range(-150, -30, m);
    const noteDb = median(before);
    if (!(noteDb >= floorDb + 15)) return null;
    if (Math.max(...before) - Math.min(...before) > 8) return null;
    if (rmsDb < noteDb - 6 && this.at(m - 1) >= noteDb - 6) {
      this.pending = { n: m, noteDb, sharp: rmsDb < noteDb - 10 };
      this.quietUntil = m + this.hops(500);
    }
    return null;
  }
}
