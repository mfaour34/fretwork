// The practice clock (M5): counts active practice time on the practice screens (chord drill,
// one-minute changes, song practice) and saves it per day in the progress file. Time counts
// while the player is doing something: each sound the input hears (an onset, a strum, a
// note), each key or click, and the one-minute timer running, keep the clock going for
// IDLE_GRACE_MS. A screen left open with nobody playing adds nothing.

import type { PracticeKind } from '../../../shared/store-types';
import type { ScreenId } from '../app/routes';

/** After the last sign of practice, time keeps counting this long (ms). */
export const IDLE_GRACE_MS = 45_000;

/** Which kind of practice a screen is; null for the others. */
export function practiceKindOf(screen: ScreenId): PracticeKind | null {
  switch (screen) {
    case 'chord-drill':
      return 'drill';
    case 'one-minute':
      return 'oneMinute';
    case 'play':
      return 'song';
    default:
      return null;
  }
}

/** Saves whole seconds of one kind of practice, counted up to `at` (ms since 1970). */
export type SavePractice = (kind: PracticeKind, seconds: number, at: number) => void;

export class PracticeClock {
  private kind: PracticeKind | null = null;
  /** The last sign of practice (ms), or null. */
  private lastAt: number | null = null;
  /** Time is counted up to here (ms). */
  private countedTo = 0;
  /** Counted but not saved yet (ms). */
  private pendingMs = 0;

  constructor(
    private readonly save: SavePractice,
    private readonly graceMs = IDLE_GRACE_MS,
  ) {}

  /** The practice screen now open (null: none). Saves the previous screen's time first. */
  setKind(kind: PracticeKind | null, now: number): void {
    if (kind === this.kind) return;
    this.flush(now, true);
    this.kind = kind;
    this.lastAt = null;
    this.pendingMs = 0;
  }

  get currentKind(): PracticeKind | null {
    return this.kind;
  }

  /** A sign of practice: a sound, a key, a click, the timer running. */
  activity(now: number): void {
    if (!this.kind) return;
    this.advance(now);
    this.lastAt = now;
    this.countedTo = Math.max(this.countedTo, now);
  }

  /** Counted time not yet saved (ms), up to `now`. */
  unsavedMs(now: number): number {
    this.advance(now);
    return this.pendingMs;
  }

  /**
   * Saves the whole seconds counted so far. `final` (leaving the screen) drops the last part
   * second, so many quick screen changes can never add time that wasn't practised.
   */
  flush(now: number, final = false): void {
    if (!this.kind) return;
    this.advance(now);
    const seconds = Math.floor(this.pendingMs / 1000);
    if (seconds > 0) this.save(this.kind, seconds, now);
    this.pendingMs = final ? 0 : this.pendingMs - seconds * 1000;
  }

  private advance(now: number): void {
    if (this.lastAt === null) return;
    const end = Math.min(now, this.lastAt + this.graceMs);
    if (end > this.countedTo) {
      this.pendingMs += end - this.countedTo;
      this.countedTo = end;
    }
  }
}
