// The metronome for the chord drill, scheduled on the capture clock (M2 pattern: the
// capture AudioContext's currentTime is the master clock), so beat times and strum times
// share one clock. A short look-ahead timer schedules the clicks a little early.

import { captureContext, scheduleClick } from './engine';

/** How far ahead clicks are scheduled (s). */
const LOOKAHEAD_S = 0.2;
const TIMER_MS = 25;

export type BeatListener = (beat: { time: number; index: number }) => void;

export class Metronome {
  private timer: number | null = null;
  private nextTime = 0;
  private index = 0;
  private bpm = 60;
  private beatsPerBar = 4;
  private readonly listeners = new Set<BeatListener>();
  private readonly pending = new Set<number>();
  /** Beat times scheduled so far (capture clock, s), newest last; for timing strums. */
  readonly beats: number[] = [];

  onBeat(fn: BeatListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get running(): boolean {
    return this.timer !== null;
  }

  async start(bpm: number, beatsPerBar = 4): Promise<void> {
    this.stop();
    const ctx = await captureContext();
    this.bpm = bpm;
    this.beatsPerBar = beatsPerBar;
    this.index = 0;
    this.nextTime = ctx.currentTime + 0.5;
    this.timer = window.setInterval(() => this.schedule(ctx), TIMER_MS);
    this.schedule(ctx);
  }

  /** A new tempo from the next beat on. */
  setBpm(bpm: number): void {
    this.bpm = bpm;
  }

  stop(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    for (const t of this.pending) window.clearTimeout(t);
    this.pending.clear();
  }

  /** The nearest beat to `time` (capture clock, s), if any was scheduled. */
  nearestBeat(time: number): number | null {
    let best: number | null = null;
    for (const b of this.beats)
      if (best === null || Math.abs(b - time) < Math.abs(best - time)) best = b;
    return best;
  }

  private schedule(ctx: AudioContext): void {
    while (this.nextTime < ctx.currentTime + LOOKAHEAD_S) {
      const time = this.nextTime;
      const index = this.index;
      void scheduleClick(time, {
        accent: index % this.beatsPerBar === 0,
        quiet: index % this.beatsPerBar !== 0,
      });
      this.beats.push(time);
      if (this.beats.length > 64) this.beats.shift();
      // Tell the screen when the beat sounds.
      const delay = Math.max(0, (time - ctx.currentTime) * 1000);
      const t = window.setTimeout(() => {
        this.pending.delete(t);
        for (const fn of this.listeners) fn({ time, index });
      }, delay);
      this.pending.add(t);
      this.nextTime += 60 / this.bpm;
      this.index++;
    }
  }
}

/** On the beat, early or late, against the nearest click (plan 5.1 timing windows). */
export function timingOf(
  strumTime: number,
  beat: number | null,
  latencyMs: number,
  windowMs: number,
): 'on' | 'early' | 'late' | null {
  if (beat === null) return null;
  const offMs = (strumTime - beat) * 1000 - latencyMs;
  if (Math.abs(offMs) <= windowMs) return 'on';
  return offMs < 0 ? 'early' : 'late';
}
