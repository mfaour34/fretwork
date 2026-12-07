// The room's own sound, per frequency, for one input (validation rounds 1 and 2): hum, a
// fan, room noise. The chord analysis compares each partial with the noise at its own
// frequency. It belongs to the input (the Detector), not to a chord target, so it survives
// screen and chord changes.
//
// It learns only from frames that are certainly not the guitar: no onset in the frame or
// the 1.5 s before it, a level within 6 dB of the input's noise floor (ringing strings are
// well above it), and a steady level, within the frame and against the half second before
// it (strings dying away are not steady). Round 2 found that an earlier rule (no onset for 4 s,
// ignoring the stream's first half second) learned a chord that was already ringing, or
// strummed right as the drill opened, as "room noise". Pure.

import type { Background } from './chord-analysis';
import { Fft } from './fft';

export const BACKGROUND_SIZE = 16384;
/** No onset this long before a frame (s)... */
const QUIET_AFTER_ONSET_S = 1.5;
/** ...a frame level at most this far over the noise floor (dB)... */
const NEAR_FLOOR_DB = 6;
/** ...and steady within this (dB) from its first half to its second... */
const STEADY_DB = 1.5;
/** ...and from the half second before it (strings dying away fall more; round 2). */
const BEFORE_S = 0.5;
const STEADY_BEFORE_DB = 2;
/** A frame ends this long before the latest sample, so any onset in it has been reported. */
const REPORT_LAG_S = 0.25;
/** Samples kept (a little over 2^15 is enough for one frame and the lag). */
const RING = 1 << 16;
const SMOOTH_BINS = 2;

export class BackgroundModel {
  private readonly sampleRate: number;
  private readonly ring = new Float32Array(RING);
  private written = 0;
  /** Capture frame of the first sample written. */
  private origin: number | null = null;
  private sinceFrame = 0;
  private readonly fft = new Fft(BACKGROUND_SIZE);
  private readonly window = new Float64Array(BACKGROUND_SIZE);
  private sumW2 = 0;
  private onsets: number[] = [];
  private floorDb = -100;
  private model: Background | null = null;
  /** Frames learned so far (for tests). */
  learned = 0;

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    for (let i = 0; i < BACKGROUND_SIZE; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (BACKGROUND_SIZE - 1));
      this.window[i] = w;
      this.sumW2 += w * w;
    }
  }

  /** The learned background, or null before the first quiet frame. */
  get current(): Background | null {
    return this.model;
  }

  setFloor(db: number): void {
    this.floorDb = db;
  }

  onset(frame: number): void {
    this.onsets.push(frame);
    if (this.onsets.length > 32) this.onsets.shift();
  }

  /** Consecutive samples; `frame` is the capture frame of x[0]. */
  push(x: ArrayLike<number>, frame: number): void {
    if (this.origin === null) this.origin = frame;
    for (let i = 0; i < x.length; i++) {
      this.ring[this.written & (RING - 1)] = x[i]!;
      this.written++;
      if (++this.sinceFrame === BACKGROUND_SIZE / 2) {
        this.sinceFrame = 0;
        this.learn();
      }
    }
  }

  private levelDb(from: number, to: number): number {
    let sum = 0;
    for (let i = from; i < to; i++) {
      const v = this.ring[i & (RING - 1)]!;
      sum += v * v;
    }
    return 10 * Math.log10(sum / Math.max(1, to - from) + 1e-24);
  }

  private learn(): void {
    const to = this.written - Math.round(REPORT_LAG_S * this.sampleRate);
    const from = to - BACKGROUND_SIZE;
    if (from < 0 || this.origin === null) return;
    // (Right after the input opens there is less than half a second before the frame.)
    const before = Math.max(0, from - Math.round(BEFORE_S * this.sampleRate));
    // Onsets are on the capture clock; the ring counts samples from origin.
    const quietFrom = this.origin + from - Math.round(QUIET_AFTER_ONSET_S * this.sampleRate);
    const quietTo = this.origin + to;
    if (this.onsets.some((o) => o >= quietFrom && o <= quietTo)) return;
    const half = from + BACKGROUND_SIZE / 2;
    const first = this.levelDb(from, half);
    const second = this.levelDb(half, to);
    if (Math.abs(first - second) > STEADY_DB) return;
    if (
      from - before >= this.sampleRate * 0.1 &&
      Math.abs(this.levelDb(before, from) - this.levelDb(from, to)) > STEADY_BEFORE_DB
    )
      return;
    if (this.levelDb(from, to) > Math.max(-100, this.floorDb) + NEAR_FLOOR_DB) return;
    const fft = this.fft;
    for (let i = 0; i < BACKGROUND_SIZE; i++) {
      fft.re[i] = this.ring[(from + i) & (RING - 1)]! * this.window[i]!;
      fft.im[i] = 0;
    }
    fft.run();
    const bins = BACKGROUND_SIZE / 2;
    const fresh = !this.model;
    const power = this.model?.power ?? new Float64Array(bins);
    const raw = new Float64Array(bins);
    for (let k = 0; k < bins; k++)
      raw[k] = (fft.re[k]! * fft.re[k]! + fft.im[k]! * fft.im[k]!) / this.sumW2;
    // One frame's spectrum of noise scatters by several dB from bin to bin: the first frames
    // are averaged over ±SMOOTH_BINS bins (about ±6 Hz; round 2: one frame of a mic's room
    // noise had a dip at 82 Hz, and the low E "rang").
    const reach = this.learned < 4 ? SMOOTH_BINS : 0;
    for (let k = 0; k < bins; k++) {
      let p = raw[k]!;
      if (reach) {
        let sum = 0;
        let n = 0;
        for (let j = Math.max(0, k - reach); j <= Math.min(bins - 1, k + reach); j++, n++)
          sum += raw[j]!;
        p = Math.max(p, sum / n);
      }
      power[k] = fresh ? p : 0.5 * power[k]! + 0.5 * p;
    }
    this.model = { binHz: this.sampleRate / BACKGROUND_SIZE, power };
    this.learned++;
  }
}
