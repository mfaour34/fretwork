// The detection pipeline for one input. The detection worker runs it on the frames the
// capture worklet sends; the tests run the same code on the spike recordings.
// Pure: no DOM, no Web Audio.

import { FLOOR_HOLD_S, measureHop, RunningFloor } from './level';
import { type Onset, OnsetDetector } from './onsets';
import { FRAME_SIZE, type PitchReading, PitchTracker } from './pitch';
import { type StopTail, StopTailDetector } from './stop-tail';

/** Analysis hop: 512 samples (plan 2: 2048-sample frames, hop 512). */
export const HOP = 512;

export interface LevelEvent {
  type: 'level';
  /** Frame just after the last sample covered. */
  frame: number;
  /** Highest sample since the last level event, dBFS. */
  peakDb: number;
  /** RMS since the last level event, dBFS. */
  rmsDb: number;
  /** Running noise floor (hop RMS), dBFS. */
  floorDb: number;
  /** Samples at full scale since the last level event. */
  clipped: number;
  /** The latest clear pitch since the last level event, if any. */
  pitch: PitchReading | null;
}

export interface OnsetEvent extends Onset {
  type: 'onset';
}

export interface TailEvent {
  type: 'tail';
  tail: StopTail;
}

export type DetectorEvent = LevelEvent | OnsetEvent | TailEvent;

export interface DetectorOptions {
  sampleRate: number;
  /** pitchy clarity needed for a pitch (InputProfile.clarityGate). */
  clarityGate?: number;
  /** A level event every this many hops (4 hops is about 43 ms at 48 kHz). */
  levelEveryHops?: number;
}

/** Gaps longer than this restart the detector rather than filling them with silence. */
const MAX_GAP_S = 1;

export class Detector {
  private readonly sampleRate: number;
  private readonly clarityGate: number | undefined;
  private readonly levelEveryHops: number;
  private onsets!: OnsetDetector;
  private pitch!: PitchTracker;
  private tails!: StopTailDetector;
  private floor!: RunningFloor;
  private readonly hop = new Float32Array(HOP);
  private hopFill = 0;
  private readonly frameRing = new Float32Array(FRAME_SIZE);
  private readonly frame = new Float32Array(FRAME_SIZE);
  private ringFill = 0;
  private nextFrame: number | null = null;
  /** The noise floor learns only from hops after this frame (nobody playing). */
  private holdFloorUntil = -Infinity;
  // Level event accumulators
  private hopsInEvent = 0;
  private eventPeak = -Infinity;
  private eventEnergy = 0;
  private eventSamples = 0;
  private eventClipped = 0;
  private eventPitch: PitchReading | null = null;

  constructor({ sampleRate, clarityGate, levelEveryHops = 4 }: DetectorOptions) {
    this.sampleRate = sampleRate;
    this.clarityGate = clarityGate;
    this.levelEveryHops = levelEveryHops;
    this.reset();
  }

  private reset(): void {
    const hopsPerSecond = this.sampleRate / HOP;
    this.onsets = new OnsetDetector(this.sampleRate);
    this.pitch = new PitchTracker(this.sampleRate, this.clarityGate);
    this.tails = new StopTailDetector((HOP / this.sampleRate) * 1000);
    this.floor = new RunningFloor(10 * hopsPerSecond, 0.05, 8);
    this.hopFill = 0;
    this.ringFill = 0;
    this.nextFrame = null;
    this.holdFloorUntil = -Infinity;
  }

  /** The running noise floor (hop RMS, dBFS); NaN before the first hop. */
  get floorDb(): number {
    return this.floor.db;
  }

  /**
   * Feed consecutive samples; `startFrame` is the capture-clock frame of x[0].
   * Short gaps (dropped blocks) are filled with silence so frame numbers stay exact.
   */
  push(x: Float32Array, startFrame: number): DetectorEvent[] {
    const events: DetectorEvent[] = [];
    if (this.nextFrame !== null && startFrame !== this.nextFrame) {
      const gap = startFrame - this.nextFrame;
      if (gap < 0) {
        // Overlap: skip what was already seen.
        if (-gap >= x.length) return events;
        x = x.subarray(-gap);
        startFrame = this.nextFrame;
      } else if (gap > MAX_GAP_S * this.sampleRate) {
        this.reset();
      } else {
        this.feed(new Float32Array(gap), this.nextFrame, events);
      }
    }
    this.feed(x, startFrame, events);
    return events;
  }

  private feed(x: Float32Array, startFrame: number, events: DetectorEvent[]): void {
    if (this.nextFrame === null) this.nextFrame = startFrame;
    for (const onset of this.onsets.push(x, startFrame)) {
      events.push({ type: 'onset', ...onset });
      this.holdFloorUntil = onset.frame + FLOOR_HOLD_S * this.sampleRate;
    }
    let i = 0;
    while (i < x.length) {
      const n = Math.min(HOP - this.hopFill, x.length - i);
      this.hop.set(x.subarray(i, i + n), this.hopFill);
      this.hopFill += n;
      i += n;
      if (this.hopFill === HOP) {
        this.hopFill = 0;
        this.onHop(startFrame + i - HOP, events);
      }
    }
    this.nextFrame = startFrame + x.length;
  }

  private onHop(hopFrame: number, events: DetectorEvent[]): void {
    const level = measureHop(this.hop);
    if (hopFrame > this.holdFloorUntil || Number.isNaN(this.floor.db)) this.floor.push(level.rmsDb);
    const floorDb = this.floor.db;

    // Keep the last 2048 samples for pitch.
    this.frameRing.copyWithin(0, HOP);
    this.frameRing.set(this.hop, FRAME_SIZE - HOP);
    this.ringFill = Math.min(FRAME_SIZE, this.ringFill + HOP);
    if (this.ringFill === FRAME_SIZE) {
      this.frame.set(this.frameRing);
      let sum = 0;
      for (let k = 0; k < FRAME_SIZE; k++) sum += this.frame[k]! * this.frame[k]!;
      const frameRmsDb = 10 * Math.log10(sum / FRAME_SIZE + 1e-24);
      const reading = this.pitch.read(this.frame, frameRmsDb, floorDb);
      if (reading) this.eventPitch = reading;
    }

    const tail = this.tails.push(level.rmsDb, hopFrame, floorDb);
    if (tail) events.push({ type: 'tail', tail });

    this.eventPeak = Math.max(this.eventPeak, level.peakDb);
    this.eventEnergy += 10 ** (level.rmsDb / 10) * HOP;
    this.eventSamples += HOP;
    this.eventClipped += level.clipped;
    if (++this.hopsInEvent >= this.levelEveryHops) {
      events.push({
        type: 'level',
        frame: hopFrame + HOP,
        peakDb: this.eventPeak,
        rmsDb: 10 * Math.log10(this.eventEnergy / this.eventSamples + 1e-24),
        floorDb,
        clipped: this.eventClipped,
        pitch: this.eventPitch,
      });
      this.hopsInEvent = 0;
      this.eventPeak = -Infinity;
      this.eventEnergy = 0;
      this.eventSamples = 0;
      this.eventClipped = 0;
      this.eventPitch = null;
    }
  }
}
