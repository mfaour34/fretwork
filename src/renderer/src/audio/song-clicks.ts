// Metronome and count-in for play along, on the capture clock (plan 2's clock rule). The
// clicks follow the song's own bars (time signature and tempo changes), at the chosen speed.
// They are our M3 clicks (1.5 and 2 kHz), not alphaTab's: the detection ignores that band,
// and they sit on the same clock as the scoring.

import type { SongBar } from '../songs/types';
import { captureContext, scheduleClick } from './engine';

const LOOKAHEAD_S = 0.25;
const TIMER_MS = 25;

export interface Click {
  /** Capture-clock seconds. */
  time: number;
  accent: boolean;
}

/**
 * The beats of `bars` from capture time `start` (the first bar's start) at `speed`, and a
 * count-in of `countInBeats` before it at the first bar's beat length.
 */
export function songClicks(
  bars: readonly SongBar[],
  start: number,
  speed: number,
  countInBeats: number,
  metronome: boolean,
): Click[] {
  const out: Click[] = [];
  const first = bars[0];
  if (!first) return out;
  // One beat: a quarter note in x/4, an eighth in x/8 (6/8 clicks six times a bar).
  const beatMs = (bar: SongBar) => (60000 / Math.max(1, bar.tempoBpm)) * (4 / (bar.den || 4));
  const beat = beatMs(first) / 1000 / speed;
  for (let k = countInBeats; k >= 1; k--)
    out.push({ time: start - k * beat, accent: k === countInBeats });
  if (!metronome) return out;
  const t0 = first.startMs;
  for (const bar of bars) {
    // A pickup bar is short: its beats are counted back from its end.
    const n = Math.max(1, Math.round(bar.durationMs / beatMs(bar)));
    const len = bar.durationMs / n;
    for (let k = 0; k < n; k++) {
      out.push({
        time: start + (bar.startMs - t0 + k * len) / 1000 / speed,
        accent: k === 0 && !bar.pickup,
      });
    }
  }
  return out;
}

/** Plays a list of clicks a little ahead of time; stop() cancels the rest. */
export class ClickPlayer {
  private timer: number | null = null;
  private i = 0;

  async play(clicks: readonly Click[]): Promise<void> {
    this.stop();
    const ctx = await captureContext();
    this.i = 0;
    const tick = () => {
      while (this.i < clicks.length && clicks[this.i]!.time < ctx.currentTime + LOOKAHEAD_S) {
        const c = clicks[this.i++]!;
        if (c.time >= ctx.currentTime)
          void scheduleClick(c.time, { accent: c.accent, quiet: !c.accent });
      }
      if (this.i >= clicks.length) this.stop();
    };
    this.timer = window.setInterval(tick, TIMER_MS);
    tick();
  }

  stop(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }
}
